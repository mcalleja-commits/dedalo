import type { Character, CharacterRef } from "@/lib/types";
import type { Tone } from "@/components/ui/primitives";

/**
 * El rol suele venir como «Protagonista. Teniente piloto de caza…»: separa la etiqueta corta (para la
 * insignia) del resto (para la línea de la tarjeta).
 */
export function splitRole(role?: string | null): { label: string | null; detail: string | null } {
  const r = role?.trim();
  if (!r) return { label: null, detail: null };
  // Separadores: «. », «: », «; », «, », «— » o « – »/« - » (con espacios, para no partir «E2-E3»).
  const m = /^([^.:;,—–]{1,40}?)\s*(?:[.:;,—]\s+|\s[–-]\s+)([\s\S]+)$/.exec(r);
  // «Secundaria clave (1943-1945)» / «Secundario (E2)» → «Secundaria clave» / «Secundario».
  const short = m?.[1].replace(/\s*\([^)]*\)\s*/g, " ").trim();
  if (m && short && short.length <= 28 && short.split(/\s+/).length <= 4) return { label: capitalize(short), detail: capitalize(m[2].trim()) };
  if (r.length <= 28) return { label: capitalize(r.replace(/[.\s]+$/, "")), detail: null };
  return { label: null, detail: r };
}

function capitalize(s: string): string {
  return s.charAt(0).toLocaleUpperCase("es-ES") + s.slice(1);
}

export function roleTone(label: string | null): Tone {
  return label && /protagonista/i.test(label) ? "primary" : "neutral";
}

/** Mejor imagen para la tarjeta: retrato → imagen base → hoja → referencia de cara → cualquier referencia. */
export function characterCover(c: Character, refs: CharacterRef[] = []): string | null {
  return (
    c.portrait_url ??
    c.base_image_url ??
    c.sheet_url ??
    refs.find((r) => r.kind === "face")?.url ??
    refs[0]?.url ??
    null
  );
}

/** Nº total de vestuarios (el principal + los alternativos). */
export function lookCount(c: Character): number {
  return 1 + (c.wardrobe_variants?.length ?? 0);
}

export const REF_KIND_LABEL: Record<CharacterRef["kind"], string> = {
  face: "Cara",
  body: "Cuerpo",
  wardrobe: "Vestuario",
  emotion: "Emoción",
};
