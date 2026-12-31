import type { Series } from "@/lib/types";

/**
 * Texto que se DICE (voz en off del montaje, diálogo del prompt del clip) a partir del escrito: cada palabra
 * del diccionario de la serie (`Series.pronunciations`) se sustituye por cómo se pronuncia. Palabra entera,
 * sin distinguir mayúsculas; si la escrita empieza en mayúscula, la dicha también. Subtítulos y guion NO.
 */
export function spokenText(text: string, pronunciations: Series["pronunciations"]): string {
  if (!text || !pronunciations?.length) return text;
  let out = text;
  for (const { word, say } of pronunciations) {
    const w = word?.trim();
    if (!w || !say?.trim()) continue;
    const esc = w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    out = out.replace(new RegExp(`(?<![\\p{L}\\p{N}])${esc}(?![\\p{L}\\p{N}])`, "giu"), (m) =>
      m[0] === m[0].toUpperCase() ? say.trim()[0].toUpperCase() + say.trim().slice(1) : say.trim(),
    );
  }
  return out;
}
