/**
 * Barra de etapas del estudio («Historia · Reparto · Mundo · Música · Episodios · Ver») y el chip
 * «Siguiente paso». Funciones puras: leen el `SeriesGraph` (y `series.wizard`) y dicen, en castellano
 * llano, en qué punto está la serie y cuál es la acción más útil ahora. Sin I/O ni React: las usa
 * `JourneyBar` y se prueban en `scripts/r2v-tests/journey.test.ts`.
 *
 * También viven aquí los textos humanos de los trabajos de producción (`humanJobLabel`): el panel de
 * la cabecera los enseña en modo Sencillo sin códigos de nodo ni ids.
 */
import type { Job, Season, SeriesGraph, Shot, StoryNode, WizardStepStatus } from "./types";
import { readingOrder } from "./seasons";

/** Mismos ids que `StudioView` (src/lib/store.ts). Repetido aquí para no importar el store (cliente). */
export type JourneyStepId = "story" | "cast" | "world" | "music" | "episodes" | "watch";
export type JourneyState = "done" | "in_progress" | "pending";

export const JOURNEY_STEPS: { id: JourneyStepId; label: string }[] = [
  { id: "story", label: "Historia" },
  { id: "cast", label: "Reparto" },
  { id: "world", label: "Mundo" },
  { id: "music", label: "Música" },
  { id: "episodes", label: "Episodios" },
  { id: "watch", label: "Ver" },
];

export interface JourneyStep {
  id: JourneyStepId;
  label: string;
  state: JourneyState;
  /** Recuento corto junto a la etiqueta («2/8»), solo cuando aporta. */
  detail?: string;
  /** Explicación para el tooltip («Faltan 2 imágenes del reparto»). */
  hint: string;
}

export interface NextStep {
  /** Sección donde ocurre (el chip la abre). */
  view: JourneyStepId;
  /** Acción en infinitivo, sin jerga («Crear las imágenes del reparto»). */
  label: string;
  /** Texto sugerido para el chat del Director (no se envía solo). null = no hay nada que pedir. */
  message: string | null;
  /** Hay trabajo en marcha: el chip lo dice sin proponer nada nuevo. */
  busy?: boolean;
}

export interface Journey {
  steps: JourneyStep[];
  next: NextStep;
  /** Primera etapa sin terminar (o «Ver» si está todo): la sección con la que abrir el estudio. */
  current: JourneyStepId;
}

const has = (v: string | null | undefined): boolean => !!v && v.trim().length > 0;
const started = (s: WizardStepStatus | undefined): boolean => s === "in_progress" || s === "completed";

/** Sin serie todavía (`/studio/[tipo]/new`): todo pendiente, el primer paso es contar la idea. */
export const EMPTY_JOURNEY: Journey = {
  steps: JOURNEY_STEPS.map((s) => ({ ...s, state: "pending", hint: "Pendiente" })),
  next: { view: "story", label: "Contarle tu idea al Director", message: "Quiero crear una serie sobre " },
  current: "story",
};

/**
 * Nombre de un episodio para frases en minúscula: «episodio 3», «final A», «episodio 2 de la
 * temporada 2», o «episodio «Título»» si el código no dice nada. Nunca el código crudo (E1, T2E3).
 */
export function episodeName(node: Pick<StoryNode, "code" | "title" | "season_id" | "episode_number">, seasons: Pick<Season, "id" | "kind" | "number">[] = []): string {
  const season = node.season_id ? seasons.find((s) => s.id === node.season_id) : undefined;
  if (season?.kind === "season" && node.episode_number) {
    const many = seasons.filter((s) => s.kind === "season").length > 1;
    return many ? `episodio ${node.episode_number} de la temporada ${season.number}` : `episodio ${node.episode_number}`;
  }
  const code = (node.code ?? "").trim();
  const ep = /^(?:T\d+)?E(\d+[A-Z]?)$/i.exec(code);
  if (ep) return `episodio ${ep[1].toUpperCase()}`;
  const fin = /^FINAL[_\s-]?([A-Z0-9]+)$/i.exec(code);
  if (fin) return `final ${fin[1].toUpperCase()}`;
  if (has(node.title)) return `episodio «${node.title!.trim()}»`;
  return code ? `episodio ${code}` : "episodio";
}

/** Primera letra en mayúscula (para usar `episodeName` al principio de una frase). */
export function capitalize(s: string): string {
  return s ? s[0].toUpperCase() + s.slice(1) : s;
}

const characterHasImage = (c: SeriesGraph["characters"][number]) => has(c.portrait_url) || has(c.sheet_url) || has(c.base_image_url);
const locationHasImage = (l: SeriesGraph["locations"][number]) => has(l.image_url) || has(l.sheet_url);
const propHasImage = (p: SeriesGraph["props"][number]) => has(p.image_url) || has(p.sheet_url);

interface EpisodeProgress {
  node: StoryNode;
  shots: Shot[];
  /** Tiene clips y todos están listos. */
  complete: boolean;
  /** Algún clip se está preparando o rodando ahora. */
  busy: boolean;
  failed: number;
  montaged: boolean;
}

function episodeProgress(graph: SeriesGraph): EpisodeProgress[] {
  return readingOrder(graph.nodes, graph.choices).map((node) => {
    const shots = graph.shots.filter((s) => s.node_id === node.id);
    return {
      node,
      shots,
      complete: shots.length > 0 && shots.every((s) => s.status === "done"),
      busy: shots.some((s) => s.status === "framing" || s.status === "animating"),
      failed: shots.filter((s) => s.status === "failed").length,
      montaged: has(node.montage?.output?.url),
    };
  });
}

/** Estado de las seis etapas y el siguiente paso, a partir del grafo de la serie. */
export function computeJourney(graph: SeriesGraph | null | undefined): Journey {
  if (!graph) return EMPTY_JOURNEY;
  const s = graph.series;
  const wiz = s.wizard?.steps ?? {};

  // ── Historia ──
  const storyDone = has(s.logline) && has(s.synopsis);
  const storyStarted = has(s.logline) || has(s.synopsis) || has(s.protagonist) || has(s.era) || started(wiz.idea);
  const story: JourneyStep = {
    id: "story",
    label: "Historia",
    state: storyDone ? "done" : storyStarted ? "in_progress" : "pending",
    hint: storyDone
      ? "Resumen y sinopsis listos"
      : has(s.logline)
        ? "Falta la sinopsis"
        : has(s.synopsis)
          ? "Falta el resumen en una frase"
          : "Cuéntale tu idea al Director",
  };

  // ── Reparto (el narrador no tiene imagen) ──
  const cast = graph.characters.filter((c) => c.kind !== "narrator");
  const castWithImage = cast.filter(characterHasImage).length;
  const castDone = cast.length > 0 && castWithImage === cast.length;
  const castStep: JourneyStep = {
    id: "cast",
    label: "Reparto",
    state: castDone ? "done" : cast.length > 0 || started(wiz.characters) ? "in_progress" : "pending",
    detail: cast.length > 0 && !castDone ? `${castWithImage}/${cast.length}` : undefined,
    hint: castDone
      ? `${cast.length} ${cast.length === 1 ? "personaje" : "personajes"} con imagen`
      : cast.length > 0
        ? `Faltan ${cast.length - castWithImage} ${cast.length - castWithImage === 1 ? "imagen" : "imágenes"} del reparto`
        : "Aún no hay personajes",
  };

  // ── Mundo (lugares + objetos) ──
  const worldItems = [...graph.locations.map(locationHasImage), ...graph.props.map(propHasImage)];
  const worldMissing = worldItems.filter((ok) => !ok).length;
  const worldSkipped = graph.locations.length === 0 && wiz.locations === "skipped";
  const worldDone = worldSkipped || (graph.locations.length > 0 && worldMissing === 0);
  const worldStep: JourneyStep = {
    id: "world",
    label: "Mundo",
    state: worldDone ? "done" : graph.locations.length > 0 || graph.props.length > 0 || started(wiz.locations) ? "in_progress" : "pending",
    detail: worldItems.length > 0 && !worldDone ? `${worldItems.length - worldMissing}/${worldItems.length}` : undefined,
    hint: worldDone
      ? worldSkipped
        ? "Sin lugares propios"
        : `${graph.locations.length} ${graph.locations.length === 1 ? "lugar" : "lugares"}${graph.props.length ? ` y ${graph.props.length} ${graph.props.length === 1 ? "objeto" : "objetos"}` : ""}`
      : graph.locations.length === 0
        ? "Aún no hay lugares"
        : `Faltan ${worldMissing} ${worldMissing === 1 ? "imagen" : "imágenes"} de lugares u objetos`,
  };

  // ── Música ──
  const musicDone = !!s.music_spec;
  const musicStep: JourneyStep = {
    id: "music",
    label: "Música",
    state: musicDone ? "done" : "pending",
    hint: musicDone ? "Música de la serie lista" : "Aún no hay música",
  };

  // ── Episodios ──
  const eps = episodeProgress(graph);
  const epsComplete = eps.filter((e) => e.complete).length;
  const epsDone = eps.length > 0 && epsComplete === eps.length;
  const episodesStep: JourneyStep = {
    id: "episodes",
    label: "Episodios",
    state: epsDone ? "done" : eps.length > 0 ? "in_progress" : "pending",
    detail: eps.length > 0 ? `${epsComplete}/${eps.length}` : undefined,
    hint:
      eps.length === 0
        ? "Aún no hay episodios"
        : `${epsComplete} de ${eps.length} ${eps.length === 1 ? "episodio" : "episodios"} con todos sus clips`,
  };

  // ── Ver ──
  const montaged = eps.filter((e) => e.montaged).length;
  const watchStep: JourneyStep = {
    id: "watch",
    label: "Ver",
    state: montaged > 0 ? "done" : "pending",
    hint: montaged > 0 ? `${montaged} ${montaged === 1 ? "episodio montado" : "episodios montados"}` : "Aún no hay ningún episodio montado",
  };

  const steps = [story, castStep, worldStep, musicStep, episodesStep, watchStep];
  const next = nextStep(graph, { storyDone, cast, castDone, worldDone, eps });
  const firstOpen = steps.find((st) => st.state !== "done" && st.id !== "watch");
  return { steps, next, current: firstOpen?.id ?? "watch" };
}

function nextStep(
  graph: SeriesGraph,
  st: { storyDone: boolean; cast: SeriesGraph["characters"]; castDone: boolean; worldDone: boolean; eps: EpisodeProgress[] },
): NextStep {
  const s = graph.series;

  if (!st.storyDone) {
    if (!has(s.logline) && !has(s.synopsis)) {
      return { view: "story", label: "Contarle tu idea al Director", message: "Quiero crear una serie sobre " };
    }
    return has(s.logline)
      ? { view: "story", label: "Escribir la sinopsis", message: "Escribe la sinopsis de la serie a partir del resumen." }
      : { view: "story", label: "Resumir la serie en una frase", message: "Resume la serie en una frase." };
  }

  if (!st.castDone) {
    return st.cast.length === 0
      ? { view: "cast", label: "Crear el reparto", message: "Crea los personajes principales de la serie." }
      : { view: "cast", label: "Crear las imágenes del reparto", message: "Crea las imágenes de los personajes que aún no la tienen." };
  }

  if (!st.worldDone) {
    return graph.locations.length === 0
      ? { view: "world", label: "Crear los lugares de la serie", message: "Crea los lugares principales donde ocurre la serie." }
      : { view: "world", label: "Crear las imágenes del mundo", message: "Crea las imágenes de los lugares y objetos que aún no la tienen." };
  }

  if (!s.music_spec) {
    return {
      view: "music",
      label: "Preparar la música",
      message: "Propón la música de la serie: el tema principal y la música para cada tipo de escena.",
    };
  }

  if (st.eps.length === 0) {
    return { view: "episodes", label: "Escribir los episodios", message: "Escribe el plan de episodios de la serie." };
  }

  for (const e of st.eps) {
    const name = episodeName(e.node, graph.seasons);
    if (e.busy) return { view: "episodes", label: `Rodando los clips del ${name}`, message: null, busy: true };
    if (!e.complete) {
      if (e.shots.length === 0) {
        const script = e.node.script_doc;
        if (!script) return { view: "episodes", label: `Escribir el guion del ${name}`, message: `Escribe el guion del ${name}.` };
        if (script.status !== "approved") {
          return { view: "episodes", label: `Revisar el guion del ${name}`, message: `Revisa conmigo el guion del ${name} para aprobarlo.` };
        }
        return { view: "episodes", label: `Preparar los clips del ${name}`, message: `Prepara los clips del ${name}.` };
      }
      if (e.failed > 0) {
        return {
          view: "episodes",
          label: `Repetir ${e.failed === 1 ? "un clip" : `${e.failed} clips`} del ${name}`,
          message: `Vuelve a generar ${e.failed === 1 ? "el clip que ha fallado" : "los clips que han fallado"} del ${name}.`,
        };
      }
      return { view: "episodes", label: `Rodar los clips del ${name}`, message: `Genera los clips que faltan del ${name}.` };
    }
    if (!e.montaged) {
      return { view: "episodes", label: `Montar el ${name}`, message: `Monta el ${name} con su sonido y su música.` };
    }
  }

  return { view: "watch", label: "Ver tu serie", message: null };
}

// ───────────────────────── Trabajos de producción ─────────────────────────

/** Ids técnicos (nanoid) que se cuelan en algunas etiquetas («Música iVG9zWmHJ_cns8O3bAOU1»). */
const ID_TOKEN = /\s*\b(?=[A-Za-z0-9_-]{12,}\b)(?=[^\s]*\d)[A-Za-z0-9_-]{12,}\b/g;

/**
 * Etiqueta de un trabajo (o lote) para el usuario, en modo Sencillo: sin códigos de nodo («E2» →
 * «episodio 2»), sin «plano» (→ clip), sin «render» (→ montaje) y sin ids.
 * «Clip · E1 · plano 8» → «Episodio 1 · clip 8»; «Render final E1» → «Montaje del episodio 1».
 */
export function humanJobLabel(label: string | null | undefined, kind?: Job["kind"]): string {
  const fallback: Record<Job["kind"], string> = {
    image: "Imagen",
    video: "Clip",
    audio: "Voz",
    merge: "Montaje",
    music: "Música",
    sfx: "Sonido ambiente",
    narration: "Voz del narrador",
  };
  let t = (label ?? "").replace(ID_TOKEN, "").trim();
  if (!t) return kind ? fallback[kind] : "Trabajo";
  t = t
    .replace(/\bRender\s+final\s*·?\s*/i, "Montaje final del ")
    .replace(/\bRender\s*·?\s*/i, "Montaje del ")
    .replace(/^Primer corte\s*·\s*/i, "Primer corte del ")
    .replace(/^Montaje\s*·\s*/i, "Montaje del ")
    .replace(/\bT(\d+)\s*·?\s*E(\d+)\b/g, "episodio $2 de la temporada $1")
    .replace(/\bFINAL[_-]?([A-Z0-9]+)\b/g, "final $1")
    .replace(/\bE(\d+[A-Z]?)\b/g, "episodio $1")
    .replace(/\bplanos?\b/gi, (m) => (m.toLowerCase() === "planos" ? "clips" : "clip"))
    .replace(/^Clip\s*·\s*/i, "")
    .replace(/\s{2,}/g, " ")
    .trim();
  if (kind === "sfx" && /^ambiente$/i.test(t)) t = "Sonido ambiente";
  return capitalize(t);
}
