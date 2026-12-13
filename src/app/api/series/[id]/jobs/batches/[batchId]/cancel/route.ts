import { getEngine } from "@/lib/jobs/engine";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/series/[id]/jobs/batches/[batchId]/cancel
 *
 * Cancela un lote desde el panel de producción (botón "Cancelar lote"). Lo que no ha empezado
 * (`queued`) se marca `canceled`; lo que ya está en el proveedor (`submitting`/`running`/
 * `persisting`) termina y se guarda igual (ver `JobsEngine.cancelBatch`). Devuelve el lote
 * actualizado para que la UI no tenga que esperar al siguiente sondeo de `/jobs/changes`.
 */
export async function POST(_req: Request, { params }: { params: Promise<{ id: string; batchId: string }> }) {
  const { batchId } = await params;

  const batch = await getEngine().cancelBatch(batchId);
  if (!batch) {
    return Response.json({ error: `Lote "${batchId}" no encontrado.` }, { status: 404 });
  }
  return Response.json({ batch });
}
