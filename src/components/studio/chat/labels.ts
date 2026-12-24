/**
 * Textos del chat en modo Sencillo: las etiquetas de pasos y trabajos llegan del servidor con códigos
 * (E1, T2·E3, S4), ids, nombres de proveedor o jerga («encolado», «plano», «render»). Aquí se pasan
 * a castellano llano. En Avanzado se muestran tal cual. Ver docs/ui/design-system.md → «Lenguaje».
 */

/** Ids de nanoid (16 caracteres, mayúsculas y minúsculas mezcladas) que a veces se cuelan en una etiqueta. */
const ID_RE = /\s*(?:de\s+)?\b(?=[A-Za-z0-9_-]{16}\b)(?=[A-Za-z0-9_-]*[a-z])(?=[A-Za-z0-9_-]*[A-Z][A-Za-z0-9_-]*[A-Z])[A-Za-z0-9_-]{16}\b/g;

const capitalize = (s: string) => (s ? s.charAt(0).toLocaleUpperCase("es") + s.slice(1) : s);

export function humanizeLabel(label: string | null | undefined): string {
  if (!label) return "";
  let t = label;
  t = t.replace(ID_RE, "");
  t = t.replace(/\s+de\s+(?:Grok|ElevenLabs|Vulcano|Wiro|OpenRouter|xAI)\b/g, "");
  t = t.replace(/^Clip · (E\d+[A-Z]?|T\d+\s*·\s*E\d+) · plano (\d+)/, "$1 · clip $2");
  t = t.replace(/\bRender final (?=E\d|T\d)/g, "Montaje final de ");
  t = t.replace(/^(Montaje|Producción) · (?=E\d|T\d)/, "$1 de ");
  t = t.replace(/\bEpisodio E(\d+)/g, "Episodio $1");
  t = t.replace(/\b(?:de|del)\s+T(\d+)\s*·\s*E(\d+)\b/g, "del episodio $2 de la temporada $1");
  t = t.replace(/\bT(\d+)\s*·\s*E(\d+)\b/g, "temporada $1 · episodio $2");
  t = t.replace(/\b(?:de|del)\s+E(\d+)([A-Z]?)\b/g, "del episodio $1$2");
  t = t.replace(/\bE(\d+)([A-Z]?)\b/g, "episodio $1$2");
  t = t.replace(/\bEscena S(\d+)\b/g, "Escena $1");
  t = t.replace(/\bRender final\b/g, "Montaje final").replace(/\brender\b/gi, "montaje");
  t = t.replace(/\bPlanos\b/g, "Clips").replace(/\bplanos\b/g, "clips").replace(/\bPlano\b/g, "Clip").replace(/\bplano\b/g, "clip");
  t = t.replace(/\bencolad[oa]s?\b/g, "en marcha");
  t = t.replace(/\bChecklist revisado\b/g, "Lista de tareas revisada");
  t = t.replace(/\s{2,}/g, " ").replace(/\s+·\s*$/, "").trim();
  return capitalize(t) || "Paso";
}

/** «⚠️ texto» → «texto» (el icono ya lo pone la interfaz). */
export function stripWarningEmoji(text: string | null | undefined): string {
  return (text ?? "").replace(/^\s*⚠️?\s*/u, "").trim();
}
