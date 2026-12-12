import { StudioClient } from "@/components/studio/StudioClient";
import { notFound } from "next/navigation";
import { getRepo } from "@/lib/repo";

export const metadata = { title: "Estudio · Dedalo" };

interface PageProps {
  params: Promise<{ slug: string }>;
}

// `/studio/[slug]` = un proyecto existente (slug = id del proyecto). La creación de uno nuevo
// vive en `/studio/[slug]/new` (donde slug = tipo: serie | cuento | audiolibro).
export default async function StudioProjectPage({ params }: PageProps) {
  const { slug } = await params;

  // Verificar que el proyecto existe
  const repo = getRepo();
  const graph = await repo.getGraph(slug);

  if (!graph) {
    notFound();
  }

  return <StudioClient initialProjectId={slug} />;
}
