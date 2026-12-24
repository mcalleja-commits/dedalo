import { getRepo } from "@/lib/repo";
import type { Repo } from "@/lib/repo/types";
import { applyContinuity } from "@/lib/continuity";
import { getActor } from "@/lib/auth/session";
import { runWithActor } from "@/lib/auth/actor-context";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Endpoint único de edición manual del estudio (sin pasar por el Director).
 * Body: { entity, op, id?, data?, seriesId? }
 *   entity: series | season | node | choice | character | location | variable | shot
 *   op:     create | update | delete
 * No genera imágenes ni vídeo: solo texto/estructura. Cero gasto.
 */

type Entity = "series" | "season" | "node" | "choice" | "character" | "location" | "variable" | "shot" | "line" | "job";
type Op = "create" | "update" | "delete";

interface Body {
  entity: Entity;
  op: Op;
  id?: string;
  seriesId?: string;
  data?: Record<string, unknown>;
}

export async function POST(req: Request) {
  let body: Body;
  try {
    body = (await req.json()) as Body;
  } catch {
    return Response.json({ error: "JSON inválido" }, { status: 400 });
  }

  const repo = getRepo();
  const { entity, op, id, seriesId } = body;
  const data = body.data ?? {};

  try {
    const actor = await getActor();
    const row = await runWithActor(actor, async () => {
      return dispatch(repo, entity, op, { id, seriesId, data });
    });
    return Response.json({ ok: true, row: row ?? null });
  } catch (e) {
    return Response.json({ ok: false, error: (e as Error).message }, { status: 400 });
  }
}

async function dispatch(
  repo: Repo,
  entity: Entity,
  op: Op,
  { id, seriesId, data }: { id?: string; seriesId?: string; data: Record<string, unknown> },
): Promise<unknown> {
  const sid = seriesId ?? (data.series_id as string | undefined);

  switch (entity) {
    case "series":
      if (op === "update" && id) return repo.updateSeries(id, data);
      break;
    case "season":
      if (op === "update" && id) return repo.updateSeason(id, data);
      break;
    case "node":
      if (op === "create" && sid) return repo.createNode({ ...data, series_id: sid, code: (data.code as string) || `N${Date.now().toString().slice(-5)}` });
      if (op === "update" && id) return repo.updateNode(id, data);
      if (op === "delete" && id) return repo.deleteNode(id);
      break;
    case "choice":
      if (op === "create" && sid)
        return repo.createChoice({
          ...data,
          series_id: sid,
          from_node_id: data.from_node_id as string,
          to_node_id: data.to_node_id as string,
          label: (data.label as string) || "Continuar",
        });
      if (op === "update" && id) return repo.updateChoice(id, data);
      if (op === "delete" && id) return repo.deleteChoice(id);
      break;
    case "character":
      if (op === "create" && sid) return repo.createCharacter({ ...data, series_id: sid, name: (data.name as string) || "Nuevo personaje" });
      if (op === "update" && id) return repo.updateCharacter(id, data);
      if (op === "delete" && id) return repo.deleteCharacter(id);
      break;
    case "location":
      if (op === "create" && sid) return repo.createLocation({ ...data, series_id: sid, name: (data.name as string) || "Nueva localización" });
      if (op === "update" && id) return repo.updateLocation(id, data);
      if (op === "delete" && id) return repo.deleteLocation(id);
      break;
    case "variable":
      if (op === "create" && sid) return repo.createVariable({ ...data, series_id: sid, name: (data.name as string) || "nueva_variable" });
      if (op === "update" && id) return repo.updateVariable(id, data);
      if (op === "delete" && id) return repo.deleteVariable(id);
      break;
    case "shot":
      if (op === "create" && sid) return repo.createShot({ ...data, series_id: sid, node_id: data.node_id as string });
      if (op === "update" && id) {
        // Estado previo, para saber si una frontera cambia DE VERDAD: el editor del clip reenvía todos sus
        // ajustes (transición incluida) en cada guardado, y antes eso marcaba el clip a regenerar sin motivo.
        const before = sid ? (await repo.listShots(sid)).find((s) => s.id === id) : undefined;
        let updated = await repo.updateShot(id, data);
        // Editar una frontera (fotograma inicial/final) o la transición rompe la continuidad.
        // Fronteras: el inicio (`start_frame_url`), el último fotograma, la transición y la imagen final.
        const BOUNDARY = ["start_frame_url", "last_frame_url", "transition", "end_frame_url"] as const;
        const norm = (k: (typeof BOUNDARY)[number], v: unknown) => (k === "transition" ? (v ?? "continue") : (v ?? null));
        const touchesBoundary = BOUNDARY.some(
          (k) => k in data && (!before || norm(k, before[k]) !== norm(k, data[k])),
        );
        if (touchesBoundary) {
          // Si el plano ya tenía clip, su frontera cambió → a regenerar.
          if (updated.clip_video_url && !updated.clip_stale && !("clip_stale" in data)) {
            updated = await repo.updateShot(id, { clip_stale: true });
          }
          await applyContinuity(repo, updated.series_id, updated.node_id);
        } else if ("generation_mode" in data) {
          // Cambio de modo: al volver a Omni Reference, un encadenado recupera el último fotograma del
          // anterior como inicio. Sin marcar a regenerar aquí (el editor envía el modo en cada guardado):
          // `applyContinuity` solo lo marca si el inicio cambia de verdad.
          await applyContinuity(repo, updated.series_id, updated.node_id);
        }
        return updated;
      }
      if (op === "delete" && id) return repo.deleteShot(id);
      break;
    case "line":
      if (op === "create" && sid) return repo.createLine({ ...data, series_id: sid, node_id: data.node_id as string, text: (data.text as string) ?? "" });
      if (op === "update" && id) return repo.updateLine(id, data);
      if (op === "delete" && id) return repo.deleteLine(id);
      break;
    case "job":
      if (op === "create" && sid) {
        return repo.createJob({
          ...data,
          series_id: sid,
          kind: data.kind as "image" | "video" | "audio" | "merge",
          node_id: data.node_id as string | undefined,
          shot_id: data.shot_id as string | undefined,
        });
      }
      break;
  }
  throw new Error(`operación no soportada: ${entity}.${op}`);
}
