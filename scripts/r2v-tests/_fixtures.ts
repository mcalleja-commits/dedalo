// Fixtures literales (sin I/O, sin repo/BD real) para los tests de scripts/r2v-tests/*.test.ts.
// Un personaje, un narrador, una localización y un objeto — bastan para cubrir los casos pedidos
// (alias repetido, orden invertido, alias desconocido, exceso de referencias, voz con/sin ids...).
import type { Character, SeriesLocation, Prop, Series, StoryNode, Shot, DialogueLine, SeriesGraph } from "@/lib/types";

export const series: Series = {
  id: "series_1",
  title: "La colmena",
  format: "interactive",
  type: "serie",
  language: "es-ES",
  aspect_ratio: "9:16",
  status: "producing",
  // Los tests de voz/narración en el clip se escribieron para el modo antiguo: la serie de prueba lo fija
  // explícito. El comportamiento por defecto (narration_mode sin definir = "montage", la narración fuera del
  // clip) se prueba en narration-montage.test.ts sobrescribiendo production_settings.
  // Formato del prompt: los tests del compilador se escribieron para el de SECCIONES; el corto (por defecto
  // desde v5) se prueba en compact-prompt.test.ts.
  production_settings: { narration_mode: "clip", prompt_style: "sections" } as Series["production_settings"],
  created_at: "2026-01-01T00:00:00Z",
  updated_at: "2026-01-01T00:00:00Z",
};

export const maria: Character = {
  id: "char_maria",
  series_id: series.id,
  name: "Maria",
  alias: "maria",
  kind: "character",
  sheet_url: "https://cdn.example.com/maria-sheet.png",
  voice: {
    description: "Warm, calm female voice",
    sample_url: "https://cdn.example.com/maria-voice.mp3",
    voice_ids: { xai: "eve", wiro: "wiro_eve" },
  },
  created_at: "2026-01-01T00:00:00Z",
};

export const beekeeper: Character = {
  id: "char_beekeeper",
  series_id: series.id,
  name: "Beekeeper",
  alias: "beekeeper",
  kind: "character",
  sheet_url: "https://cdn.example.com/beekeeper-sheet.png",
  voice: { voice_ids: { xai: "rex" } }, // sin sample_url: solo sirve para modelos de voice_id.
  created_at: "2026-01-01T00:00:00Z",
};

export const narrador: Character = {
  id: "char_narrador",
  series_id: series.id,
  name: "Narrador",
  alias: "narrador",
  kind: "narrator", // sin retrato/hoja a propósito.
  voice: { description: "Deep, measured narration voice" },
  created_at: "2026-01-01T00:00:00Z",
};

export const sinVoz: Character = {
  id: "char_sinvoz",
  series_id: series.id,
  name: "Extra",
  alias: "extra",
  kind: "character",
  sheet_url: "https://cdn.example.com/extra-sheet.png",
  created_at: "2026-01-01T00:00:00Z",
  // Sin `voice`: para probar que el validador avisa en vez de lanzar.
};

export const apiary: SeriesLocation = {
  id: "loc_apiary",
  series_id: series.id,
  name: "Apiary",
  alias: "apiary",
  image_url: "https://cdn.example.com/apiary.png",
  created_at: "2026-01-01T00:00:00Z",
};

export const smoker: Prop = {
  id: "prop_smoker",
  series_id: series.id,
  name: "Smoker",
  alias: "smoker",
  sheet_url: "https://cdn.example.com/smoker.png",
  created_at: "2026-01-01T00:00:00Z",
};

export const node: StoryNode = {
  id: "node_1",
  series_id: series.id,
  code: "E1N1",
  is_start: true,
  is_ending: false,
  decision_cue: "end",
  pos_x: 0,
  pos_y: 0,
  created_at: "2026-01-01T00:00:00Z",
  updated_at: "2026-01-01T00:00:00Z",
};

/** Plano base: dos personajes mencionados, en el orden en que aparecen en `description`. */
export function makeShot(overrides: Partial<Shot> = {}): Shot {
  return {
    id: "shot_1",
    series_id: series.id,
    node_id: node.id,
    order_index: 0,
    duration_seconds: 8,
    description: "@beekeeper gently lifts the honeycomb frame while @maria watches him in @apiary.",
    requires_lip_sync: false,
    // Los tests antiguos se escribieron con la voz del modelo por defecto; desde el 27-12-2026 un plano sin
    // modo va con la voz de referencia (ver scene-prompt.test.ts): aquí se deja explícito "model".
    audio_mode: "model",
    playback_speed: 1,
    status: "planned",
    cost_usd: 0,
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
    ...overrides,
  };
}

export function makeLine(overrides: Partial<DialogueLine> = {}): DialogueLine {
  return {
    id: "line_1",
    series_id: series.id,
    node_id: node.id,
    order_index: 0,
    kind: "dialogue",
    text: "Mira cuánta miel han producido.",
    status: "pending",
    cost_usd: 0,
    created_at: "2026-01-01T00:00:00Z",
    ...overrides,
  };
}

export function makeGraph(overrides: Partial<SeriesGraph> = {}): SeriesGraph {
  return {
    series,
    characters: [maria, beekeeper, narrador, sinVoz],
    locations: [apiary],
    props: [smoker],
    variables: [],
    seasons: [],
    nodes: [node],
    choices: [],
    shots: [makeShot()],
    lines: [],
    character_refs: {},
    ...overrides,
  };
}
