/**
 * POST /api/assets/maintenance — mantenimiento de assets persistidos.
 *
 * Los assets se guardaban como URLs temporales del CDN de Vulcano (caducan). Este endpoint:
 *   action "report"     → cuenta cuántos assets son efímeros vivos / muertos / permanentes (gratis).
 *   action "rescue"     → descarga los efímeros AÚN VIVOS y los re-guarda (local o S3), reescribiendo
 *                         la URL en la BD. Gratis (solo mueve bytes ya generados).
 *   action "regenerate" → encola la regeneración de los assets MUERTOS (personajes base, localizaciones,
 *                         portadas). Tiene COSTE real; el tick los procesa. Requiere confirm:true.
 *
 * Idempotente: lo que ya es permanente no se vuelve a tocar.
 */
import { getRepo } from "@/lib/repo";
import { getActor } from "@/lib/auth/session";
import { runWithActor } from "@/lib/auth/actor-context";
import { persistAsset, isEphemeral, isAlive, type AssetFolder } from "@/lib/storage";
import { enqueueCover } from "@/lib/cover";
import { getEngine } from "@/lib/jobs/engine";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Action = "report" | "rescue" | "regenerate";

interface Body {
  action: Action;
  confirm?: boolean;
  targets?: ("characters" | "locations" | "covers")[];
}

export async function POST(req: Request) {
  let body: Body;
  try {
    body = (await req.json()) as Body;
  } catch {
    return Response.json({ ok: false, error: "JSON inválido" }, { status: 400 });
  }

  const repo = getRepo();
  try {
    const actor = await getActor();
    const result = await runWithActor(actor, async () => {
      if (body.action === "report") return report(repo);
      if (body.action === "rescue") return rescue(repo);
      if (body.action === "regenerate") return regenerate(repo, body);
      throw new Error(`Acción desconocida: ${body.action}`);
    });
    return Response.json({ ok: true, ...result });
  } catch (e) {
    return Response.json({ ok: false, error: (e as Error).message }, { status: 400 });
  }
}

type Repo = ReturnType<typeof getRepo>;

/** Estado de una URL: permanente / efímera viva / efímera muerta / sin url. */
function classify(url?: string | null): "permanent" | "alive" | "dead" | "none" {
  if (!url) return "none";
  if (!isEphemeral(url)) return "permanent";
  return isAlive(url) ? "alive" : "dead";
}

async function collectAll(repo: Repo) {
  const series = await repo.listSeries();
  const out: { series: typeof series } & {
    characters: Awaited<ReturnType<Repo["listCharacters"]>>;
    locations: Awaited<ReturnType<Repo["listLocations"]>>;
    refs: Awaited<ReturnType<Repo["listCharacterRefs"]>>;
  } = { series, characters: [], locations: [], refs: [] };
  for (const s of series) {
    out.characters.push(...(await repo.listCharacters(s.id)));
    out.locations.push(...(await repo.listLocations(s.id)));
  }
  for (const c of out.characters) out.refs.push(...(await repo.listCharacterRefs(c.id)));
  return out;
}

async function report(repo: Repo) {
  const { series, characters, locations, refs } = await collectAll(repo);
  const tally = (urls: (string | null | undefined)[]) => {
    const t = { permanent: 0, alive: 0, dead: 0, none: 0 };
    for (const u of urls) t[classify(u)]++;
    return t;
  };
  return {
    report: {
      series_cover: tally(series.map((s) => s.cover_url)),
      character_base: tally(characters.map((c) => c.base_image_url)),
      location_image: tally(locations.map((l) => l.image_url)),
      character_refs: tally(refs.map((r) => r.url)),
    },
  };
}

async function rescue(repo: Repo) {
  const { series, characters, locations, refs } = await collectAll(repo);
  let rescued = 0;
  const errors: string[] = [];

  const folderFor = (kind: string): AssetFolder => (kind === "cover" ? "cover" : kind === "location" ? "localizations" : "character");
  const charSeriesId = new Map(characters.map((c) => [c.id, c.series_id]));

  const tryMove = async (url: string | null | undefined, kind: string, projectId: string | undefined, save: (newUrl: string) => Promise<unknown>) => {
    if (classify(url) !== "alive" || !projectId) return;
    const permanent = await persistAsset(url as string, { projectId, folder: folderFor(kind) });
    if (permanent !== url) {
      await save(permanent);
      rescued++;
    } else {
      errors.push(`no se pudo persistir (${kind}): ${(url as string).slice(0, 50)}…`);
    }
  };

  for (const s of series) await tryMove(s.cover_url, "cover", s.id, (u) => repo.updateSeries(s.id, { cover_url: u }));
  for (const c of characters) await tryMove(c.base_image_url, "character", c.series_id, (u) => repo.updateCharacter(c.id, { base_image_url: u }));
  for (const l of locations) await tryMove(l.image_url, "location", l.series_id, (u) => repo.updateLocation(l.id, { image_url: u }));
  for (const r of refs) await tryMove(r.url, "ref", charSeriesId.get(r.character_id), (u) => repo.updateCharacterRef(r.id, { url: u }));

  return { rescued, errors };
}

async function regenerate(repo: Repo, body: Body) {
  const targets = body.targets ?? ["characters", "locations", "covers"];
  const { series, characters, locations } = await collectAll(repo);

  // Qué hay que regenerar (solo lo MUERTO).
  const deadChars = targets.includes("characters") ? characters.filter((c) => classify(c.base_image_url) === "dead") : [];
  const deadLocs = targets.includes("locations") ? locations.filter((l) => classify(l.image_url) === "dead") : [];
  const deadCovers = targets.includes("covers") ? series.filter((s) => classify(s.cover_url) === "dead") : [];

  const perImage = 0.075;
  const estimated = (deadChars.length + deadLocs.length + deadCovers.length) * perImage;

  if (!body.confirm) {
    return {
      dry_run: true,
      would_enqueue: { characters: deadChars.length, locations: deadLocs.length, covers: deadCovers.length },
      estimated_cost_usd: Number(estimated.toFixed(2)),
      note: "Repite con confirm:true para encolar. El coste es real (Vulcano, auditado).",
    };
  }

  let enqueued = 0;
  // Personaje: 1 imagen base (actualiza base_image_url).
  for (const c of deadChars) {
    await repo.createJob({
      series_id: c.series_id,
      kind: "image",
      provider: null,
      model: null,
      payload: {
        prompt: c.image_prompt ?? `Character portrait, photorealistic film still of ${c.name}: ${c.description ?? ""}. Neutral studio background, 35mm`,
        generation_mode: "t2v",
        aspect_ratio: "9:16",
        character_id: c.id,
      },
    });
    enqueued++;
  }
  // Localización: 1 imagen.
  for (const l of deadLocs) {
    await repo.createJob({
      series_id: l.series_id,
      kind: "image",
      provider: null,
      model: null,
      payload: {
        prompt: l.image_prompt ?? `Cinematic wide establishing shot, photorealistic film still of ${l.name}: ${l.description ?? ""}`,
        generation_mode: "t2v",
        aspect_ratio: "16:9",
        location_id: l.id,
      },
    });
    enqueued++;
  }
  // Portada: ImageToImage desde el protagonista. OJO: si el base del líder está muerto, saldrá mal;
  // enqueueCover usa el base actual. Por eso conviene lanzar covers en una 2ª pasada tras regenerar bases.
  let coversQueued = 0;
  for (const s of deadCovers) {
    const ok = await enqueueCover(repo, s.id, { force: true });
    if (ok) coversQueued++;
  }

  if (enqueued > 0 || coversQueued > 0) getEngine().kick(); // acciones directas: el motor las procesa de inmediato

  return {
    enqueued_images: enqueued,
    covers_queued: coversQueued,
    estimated_cost_usd: Number(estimated.toFixed(2)),
    note: "El motor de jobs los procesará de inmediato y persistirá los assets permanentemente. Si una portada depende de un base recién regenerado, relánzala tras completarse ese base.",
  };
}
