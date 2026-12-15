/** Enlaces de audio en el markdown del chat (ver `components/studio/chat/Markdown.tsx`). */

/** ¿`href` es una URL http(s) a un archivo de audio (por extensión, ignorando la query)? Lo usa el
 * Director para enseñar las previews de voz como `[Muestra 1 de Lucía](url)` (ver `design_character_voice`
 * en `director/tool-groups/voice.ts`); las URLs de Vulcano acaban en `.wav` por firma pero el contenido
 * real es mp3, y las ya elegidas (nuestro S3) acaban en `.mp3` — ambas casan con esta regex. */
export function isAudioUrl(href: unknown): href is string {
  if (typeof href !== "string" || !/^https?:\/\//i.test(href)) return false;
  return /\.(mp3|wav|m4a|ogg)$/i.test(href.split("?")[0]);
}

/**
 * Quita del texto las URLs de audio SUELTAS que ya aparecen como destino de un enlace markdown
 * (`[Muestra 1](url)` + `url` en la línea siguiente): si no, cada muestra se pintaría con dos
 * reproductores (remark-gfm autoenlaza la URL suelta).
 */
export function dedupeAudioUrls(text: string): string {
  const linked = new Set([...text.matchAll(/\]\((https?:\/\/[^)\s]+)\)/g)].map((m) => m[1]));
  if (linked.size === 0) return text;
  return text
    .replace(/(^|[^(\w])(https?:\/\/[^\s)<>]+)/g, (all, pre: string, url: string) =>
      linked.has(url) && isAudioUrl(url) ? pre : all,
    )
    .replace(/\n{3,}/g, "\n\n");
}
