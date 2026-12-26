/**
 * Catálogo de function-calling del Director de DEDALO.
 * Punto de entrada: agrega los grupos de tools de `./tool-groups/*.ts` (cada uno por fase de la skill
 * `micro-series`). El Director es "no-code": el usuario habla en lenguaje natural y el Director llama
 * a estas tools.
 */
import type { ToolDef } from "./tool-groups/shared";
import { CORE_TOOLS } from "./tool-groups/core";
import { VISUAL_STYLE_TOOLS } from "./tool-groups/visual-style";
import { CHARACTER_TOOLS, LOCATION_TOOLS, PROP_TOOLS, RELIGHT_TOOLS } from "./tool-groups/elements";
import { VOICE_TOOLS } from "./tool-groups/voice";
import { EPISODE_TOOLS } from "./tool-groups/episodes";
import { SEASON_TOOLS } from "./tool-groups/seasons";
import { SCRIPT_TOOLS } from "./tool-groups/script";
import { PRODUCTION_TOOLS } from "./tool-groups/production";
import { COVER_TOOLS } from "./tool-groups/cover";
import { SHOT_TOOLS } from "./tool-groups/shots";
import { TAKE_TOOLS } from "./tool-groups/takes";
import { MUSIC_TOOLS } from "./tool-groups/music";
import { MONTAGE_TOOLS } from "./tool-groups/montage";
import { DUB_TOOLS } from "./tool-groups/dub";
import { LOCALIZATION_TOOLS } from "./tool-groups/localization";
import { SHARE_TOOLS } from "./tool-groups/share";
import { JOBS_TOOLS } from "./tool-groups/jobs";
import { SCENE_CONTINUITY_TOOLS, STORYBOARD_IMAGE_TOOLS } from "./tool-groups/storyboard";

export type { ToolContext, ToolDef } from "./tool-groups/shared";
import { RETIRED_TOOLS } from "./retired-tools";

/** Tools canónicas: las que expone el manifest de la skill (`skills/micro-series/manifest.json`) al modelo. */
export const TOOLS: ToolDef[] = [
  ...CORE_TOOLS,
  ...VISUAL_STYLE_TOOLS,
  ...CHARACTER_TOOLS,
  ...LOCATION_TOOLS,
  ...PROP_TOOLS,
  ...RELIGHT_TOOLS,
  ...VOICE_TOOLS,
  ...EPISODE_TOOLS,
  ...SEASON_TOOLS,
  ...SCRIPT_TOOLS,
  ...PRODUCTION_TOOLS,
  ...COVER_TOOLS,
  ...SHOT_TOOLS,
  ...SCENE_CONTINUITY_TOOLS,
  ...STORYBOARD_IMAGE_TOOLS,
  ...TAKE_TOOLS,
  ...MUSIC_TOOLS,
  ...MONTAGE_TOOLS,
  ...DUB_TOOLS,
  ...LOCALIZATION_TOOLS,
  ...SHARE_TOOLS,
  ...JOBS_TOOLS,
];

/** Dispatch de ejecución: lo que usa el runner para resolver cada `tool_use` por nombre. */
export const TOOLS_BY_NAME: Record<string, ToolDef> = Object.fromEntries(TOOLS.map((t) => [t.name, t]));


/** Mensaje de error para una tool que no está en el catálogo (retirada o inventada). */
export function unknownToolMessage(name: string): string {
  const retired = RETIRED_TOOLS[name];
  if (retired) return `la herramienta ${name} ${retired}`;
  const stem = name.split("_").filter((w) => w.length > 3);
  const similar = TOOLS.map((t) => t.name).filter((n) => stem.some((w) => n.includes(w))).slice(0, 6);
  return `herramienta desconocida: ${name}.` + (similar.length ? ` Quizá quieres: ${similar.join(", ")}.` : "");
}
