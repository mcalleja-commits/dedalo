// Voz en off del guion → líneas de narración de los planos (ver plan_shots / update_shot).
import type { EpisodeScript, ScriptDialogue } from "@/lib/types";

/** Normaliza un texto hablado para comparar líneas (sin puntuación, espacios ni mayúsculas). */
export const speechKey = (t: string) => t.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9ñ]+/g, " ").trim();

/**
 * Narraciones (on_screen:false) del guion en los beats indicados que aún no están entre `taken`
 * (claves de speechKey). La voz en off vive en `lines` (kind narration): el compilador la deja fuera del
 * clip con narration_mode "montage" y el montador la pone en su pista. Si el Director no la pasa, el
 * episodio se queda mudo de narrador: por eso se completa desde el guion.
 */
export function scriptNarrationsFor(script: EpisodeScript | null | undefined, beatIds: string[] | null | undefined, taken: Set<string>): ScriptDialogue[] {
  if (!script || !beatIds?.length) return [];
  const out: ScriptDialogue[] = [];
  for (const sc of script.scenes ?? []) {
    for (const b of sc.beats ?? []) {
      if (!beatIds.includes(b.id)) continue;
      for (const d of b.dialogue ?? []) {
        if (d.on_screen || !d.text?.trim()) continue;
        const k = speechKey(d.text);
        if (taken.has(k)) continue;
        taken.add(k);
        out.push(d);
      }
    }
  }
  return out;
}
