/**
 * Arranque del servidor Next (ver node_modules/next/dist/docs/01-app/03-api-reference/03-file-conventions/instrumentation.md):
 * `register()` se llama UNA vez al iniciar una instancia del servidor, antes de aceptar peticiones.
 *
 * Aquí despertamos el motor de jobs (`src/lib/jobs/engine.ts`) para retomar lo que quedara activo de
 * un reinicio anterior, sin esperar a que alguien abra el estudio (sondeo de `/jobs/changes`) o
 * encole un job nuevo. Solo en runtime nodejs (el motor usa el repo/proveedores, que no corren en
 * edge); import dinámico para no arrastrar esos módulos al bundle edge.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { getEngine } = await import("@/lib/jobs/engine");
    getEngine().kick();
  }
}
