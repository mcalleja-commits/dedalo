/**
 * Catálogo de skills de contenido por tipo de proyecto.
 * Cada skill define qué produce una escena, placeholder del chat y regla de decisiones.
 */

import type { SeriesType, Series } from "@/lib/types";
import { SERIE_SKILL, type ContentSkill } from "./serie";
import { CUENTO_SKILL } from "./cuento";
import { AUDIOLIBRO_SKILL } from "./audiolibro";

export type { ContentSkill };

const SKILLS_MAP: Record<SeriesType, ContentSkill> = {
  serie: SERIE_SKILL,
  cuento: CUENTO_SKILL,
  audiolibro: AUDIOLIBRO_SKILL,
};

/** Devuelve la skill de contenido para un tipo de proyecto. Fallback a "serie" si falta o es desconocido. */
export function getSkill(type: SeriesType | null | undefined): ContentSkill {
  return SKILLS_MAP[type as SeriesType] ?? SERIE_SKILL;
}

/**
 * Bloque con los datos de la serie activa para anclar al Director: así conoce título,
 * logline, sinopsis, GÉNERO y TONO aunque retome la serie en una sesión nueva (si no se
 * inyectaran, arrancaría a ciegas respecto a estos campos). Devuelve "" si no hay serie.
 */
export function seriesFactsBlock(series: Series | null | undefined): string {
  if (!series) return "";
  const lines: string[] = [];
  if (series.title) lines.push(`- Título: ${series.title}`);
  if (series.logline) lines.push(`- Logline: ${series.logline}`);
  if (series.synopsis) lines.push(`- Sinopsis: ${series.synopsis}`);
  if (series.genre) lines.push(`- Género: ${series.genre}`);
  if (series.tone) lines.push(`- Tono: ${series.tone}`);
  lines.push(`- Formato: ${series.format === "linear" ? "lineal" : "interactivo (con decisiones)"}`);
  if (series.language) lines.push(`- Idioma: ${series.language}`);
  if (series.age_rating) lines.push(`- Clasificación por edad: ${series.age_rating}`);
  if (lines.length === 0) return "";
  return (
    `\n\n## Serie activa\n${lines.join("\n")}\n` +
    `Mantén TODO lo que escribas (guiones, diálogos, planos, imágenes) fiel a este género y tono. ` +
    `Si el usuario cambia el rumbo, actualiza la serie con update_series en vez de ignorar estos campos.`
  );
}

/** Construye el system prompt componible: base + skill del tipo activo + datos de la serie activa. */
export function buildSystemPrompt(
  basePrompt: string,
  type: SeriesType | null | undefined,
  series?: Series | null,
): string {
  const skill = getSkill(type);
  return `${basePrompt}\n\n${skill.systemPromptFragment}${seriesFactsBlock(series)}`;
}
