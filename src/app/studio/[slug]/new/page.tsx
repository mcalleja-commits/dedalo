import { StudioClient } from "@/components/studio/StudioClient";
import { loadSkill } from "@/lib/skills/loader";

export const metadata = { title: "Nuevo proyecto · Dedalo" };

// `/studio/[slug]/new` = crear un proyecto nuevo. Dedalo solo crea micro-series, así que el tipo es
// siempre "serie" (el slug histórico ya no distingue nada). En cuanto el Director IA conoce el id del
// proyecto, StudioClient cambia la URL a `/studio/[id]` (window.history.replaceState, sin recargar)
// para que el enlace sea permanente.
export default async function NewStudioPage() {
  const { manifest } = await loadSkill("micro-series");
  return <StudioClient skillUi={manifest.ui} />;
}
