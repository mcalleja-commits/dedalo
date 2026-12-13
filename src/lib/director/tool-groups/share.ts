/**
 * Fase C · Difusión. Publica la serie interactiva en un enlace público (misma lógica que
 * `POST /api/series/[id]/export`, extraída a `src/lib/share/publish.ts`).
 */
import { z } from "zod";
import { publishSeries } from "@/lib/share/publish";
import { def, needSeries, type ToolDef } from "./shared";

export const SHARE_TOOLS: ToolDef[] = [
  def({
    name: "export_share",
    description:
      "Publica la serie activa como un enlace público interactivo (HTML autocontenido con los clips ya " +
      "generados). No genera vídeo ni gasta en proveedores: solo empaqueta lo que ya existe. Úsala cuando " +
      "el usuario quiera compartir o probar la serie fuera del estudio.",
    schema: z.object({}),
    async run(_i, ctx) {
      const sid = needSeries(ctx);
      const result = await publishSeries(ctx.repo, sid);
      if (!result.ok) return `⚠️ No se pudo publicar: ${result.error}`;
      const missing = Array.isArray(result.nodesWithoutClips) ? result.nodesWithoutClips.length : 0;
      const missingNote = missing ? ` Aviso: ${missing} episodio(s) alcanzable(s) sin ningún clip se verán como huecos.` : "";
      const publicNote = result.public ? "" : " (URL local: solo sirve en este entorno, sin S3 configurado)";
      return `✅ Serie publicada: ${result.url}${publicNote}.${missingNote}`;
    },
  }),
];
