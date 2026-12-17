import { randomUUID } from "crypto";
import { getRepo } from "@/lib/repo";
import { buildAssetKey, putPublicObject } from "@/lib/storage";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_BYTES = 15 * 1024 * 1024;
const EXT_BY_TYPE: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
};

/**
 * Sube la imagen de INICIO o de FINAL de un clip en modo Start & end frame (multipart: `file` y
 * `which` = "start" | "end") a nuestro almacenamiento público (`projects/<serie>/clips/…`) y devuelve
 * su URL. No toca el plano: el editor guarda la URL después con `/api/edit` (así pasa por el mismo
 * camino que cualquier edición: marca el clip a regenerar y recalcula la continuidad). No gasta nada.
 */
export async function POST(req: Request, ctx: { params: Promise<{ id: string; shotId: string }> }): Promise<Response> {
  const { id: seriesId, shotId } = await ctx.params;

  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return Response.json({ error: "Se esperaba un formulario multipart con la imagen." }, { status: 400 });
  }
  const which = form.get("which");
  const file = form.get("file");
  if (which !== "start" && which !== "end") return Response.json({ error: 'Falta `which` ("start" o "end").' }, { status: 400 });
  if (!(file instanceof File)) return Response.json({ error: "Falta la imagen (`file`)." }, { status: 400 });
  const ext = EXT_BY_TYPE[file.type];
  if (!ext) return Response.json({ error: "Formato no admitido: usa PNG, JPG o WEBP." }, { status: 400 });
  if (file.size > MAX_BYTES) return Response.json({ error: "La imagen supera los 15 MB." }, { status: 400 });

  const graph = await getRepo().getGraph(seriesId);
  if (!graph) return Response.json({ error: "Serie no encontrada." }, { status: 404 });
  if (!graph.shots.some((s) => s.id === shotId)) return Response.json({ error: "Plano no encontrado." }, { status: 404 });

  const buf = Buffer.from(await file.arrayBuffer());
  const key = buildAssetKey(seriesId, "clips", `${shotId}-${which}-${randomUUID()}.${ext}`);
  const url = await putPublicObject(key, buf, file.type);
  // Sin S3 la URL es relativa (public/): sirve para verla, pero el proveedor de vídeo necesita https.
  const warning = url.startsWith("https://") ? null : "La imagen se guardó en local (sin S3): el proveedor de vídeo no podrá leerla.";
  return Response.json({ url, warning });
}
