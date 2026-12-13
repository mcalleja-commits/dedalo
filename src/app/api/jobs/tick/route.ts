/**
 * POST /api/jobs/tick
 *
 * "Kick" idempotente del motor de jobs del servidor (`src/lib/jobs/engine.ts`): el motor procesa en
 * su propio bucle, en el proceso Node del servidor, NO en el navegador. Esta ruta ya no es el motor
 * (lo era en el MVP anterior): solo lo despierta, por si hiciera falta un disparador externo
 * (cron/serverless) o por si el proceso se reinició y aún no ha recibido ningún `kick()`.
 *
 * Llamarla de más no hace nada raro: `kick()` es idempotente (no arranca un segundo bucle).
 */
import { getEngine } from "@/lib/jobs/engine";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  let seriesId: string | null = null;
  try {
    const body = await request.json();
    seriesId = body?.seriesId ?? null;
  } catch {
    const url = new URL(request.url);
    seriesId = url.searchParams.get("seriesId");
  }

  getEngine().kick();
  return Response.json({ ok: true, kicked: true, seriesId });
}
