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
import { PRODUCTION_TOOLS } from "./tool-groups/production";
import { SHOT_TOOLS } from "./tool-groups/shots";
import { SHARE_TOOLS } from "./tool-groups/share";
import { JOBS_TOOLS } from "./tool-groups/jobs";

export type { ToolContext, ToolDef } from "./tool-groups/shared";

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
  ...PRODUCTION_TOOLS,
  ...SHOT_TOOLS,
  ...SHARE_TOOLS,
  ...JOBS_TOOLS,
];

/** Dispatch de ejecución: lo que usa el runner para resolver cada `tool_use` por nombre. */
export const TOOLS_BY_NAME: Record<string, ToolDef> = Object.fromEntries(TOOLS.map((t) => [t.name, t]));
