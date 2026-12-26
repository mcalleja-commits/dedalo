/**
 * Fase C · Difusión. Publica la serie interactiva en un enlace público (misma lógica que
 * `POST /api/series/[id]/export`, extraída a `src/lib/share/publish.ts`). Un HTML por idioma de la serie
 * y una raíz que elige el idioma del navegador.
 */
import { z } from "zod";
import { publishSeries, type PublishSeriesResult } from "@/lib/share/publish";
import { def, needSeries, type ToolDef } from "./shared";

/** Resultado de `export_share` para el Director: la raíz, el enlace de cada idioma y lo que falta en cada uno. */
export function describeShareResult(r: PublishSeriesResult): string {
  const publicNote = r.public ? "" : " (URL local: solo sirve en este entorno, sin S3 configurado)";
  const out = [`✅ Serie publicada: ${r.url}${publicNote}. Abre el idioma del navegador del espectador (o el original).`];
  if (r.urls.length > 1) {
    out.push("Enlace de cada idioma:");
    r.urls.forEach((u, i) => out.push(`- ${u.lang}${i === 0 ? " (original)" : ""}: ${u.url}`));
  }
  for (const g of r.missing) {
    const parts: string[] = [];
    if (g.videos.length) parts.push(`sin doblaje montado en ${g.videos.join(", ")} (se ve el original con subtítulos en ${g.lang})`);
    if (g.subtitles.length) parts.push(`frases sin traducir en los subtítulos de ${g.subtitles.join(", ")} (salen en el idioma del vídeo)`);
    if (g.texts) parts.push(`${g.texts} texto(s) sin traducir (título, sinopsis, episodios u opciones; se ven en el original)`);
    if (g.cover) parts.push("sin portada propia (se usa la original)");
    out.push(`Aviso ${g.lang}: ${parts.join("; ")}.`);
  }
  const noClips = r.nodesWithoutClips.length;
  if (noClips) out.push(`Aviso: ${noClips} episodio(s) alcanzable(s) sin ningún clip se verán como huecos (${r.nodesWithoutClips.join(", ")}).`);
  return out.join("\n");
}

export const SHARE_TOOLS: ToolDef[] = [
  def({
    name: "export_share",
    description:
      "Publica la serie activa como un enlace público interactivo (HTML autocontenido con los clips ya " +
      "generados), con una página por idioma de la serie (doblaje o, si falta, el original con subtítulos en " +
      "ese idioma) y una raíz que abre el idioma del navegador. Devuelve la raíz, el enlace de cada idioma y " +
      "lo que le falta a cada uno. No genera vídeo ni gasta en proveedores: solo empaqueta lo que ya existe. " +
      "Úsala cuando el usuario quiera compartir o probar la serie fuera del estudio.",
    schema: z.object({}),
    async run(_i, ctx) {
      const sid = needSeries(ctx);
      const result = await publishSeries(ctx.repo, sid);
      if (!result.ok) return `⚠️ No se pudo publicar: ${result.error}`;
      return describeShareResult(result);
    },
  }),
];
