import { StudioClient } from "@/components/studio/StudioClient";
import { notFound } from "next/navigation";
import { getRepo } from "@/lib/repo";
import { loadSkill, skillIdForSeries } from "@/lib/skills/loader";

export const metadata = { title: "Estudio · Dedalo" };

interface PageProps {
  params: Promise<{ slug: string }>;
}

// `/studio/[slug]` = un proyecto existente (slug = id del proyecto). La creación de uno nuevo
// vive en `/studio/[slug]/new`.
export default async function StudioProjectPage({ params }: PageProps) {
  const { slug } = await params;

  // Verificar que el proyecto existe
  const repo = getRepo();
  const graph = await repo.getGraph(slug);

  if (!graph) {
    notFound();
  }

  const { manifest } = await loadSkill(skillIdForSeries(graph.series));

  return <StudioClient initialProjectId={slug} skillUi={manifest.ui} />;
}
