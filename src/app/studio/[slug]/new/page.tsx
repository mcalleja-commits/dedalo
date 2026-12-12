import { StudioClient } from "@/components/studio/StudioClient";

export const metadata = { title: "Nuevo proyecto · Dedalo" };

interface PageProps {
  params: Promise<{ slug: string }>;
}

// `/studio/[slug]/new` = crear un proyecto nuevo, donde slug es el TIPO (serie | cuento | audiolibro).
// En cuanto el Director IA conoce el id del proyecto, StudioClient cambia la URL a `/studio/[id]`
// (window.history.replaceState, sin recargar) para que el enlace sea permanente.
export default async function NewStudioPage({ params }: PageProps) {
  const { slug } = await params;
  const projectType = slug === "cuento" || slug === "audiolibro" ? slug : "serie";

  return <StudioClient initialType={projectType} />;
}
