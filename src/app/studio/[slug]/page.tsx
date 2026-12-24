import { cache } from "react";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { StudioClient } from "@/components/studio/StudioClient";
import { getRepo } from "@/lib/repo";
import { loadSkill, skillIdForSeries } from "@/lib/skills/loader";

interface PageProps {
  params: Promise<{ slug: string }>;
}

// Una sola lectura del proyecto por petición, la compartan los metadatos y la página (React `cache`).
const getGraph = cache((id: string) => getRepo().getGraph(id));

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { slug } = await params;
  const graph = await getGraph(slug);
  return { title: graph ? `${graph.series.title} · Dedalo` : "Estudio · Dedalo" };
}

// `/studio/[slug]` = un proyecto existente (slug = id del proyecto). La creación de uno nuevo
// vive en `/studio/[slug]/new`.
export default async function StudioProjectPage({ params }: PageProps) {
  const { slug } = await params;

  // Verificar que el proyecto existe
  const graph = await getGraph(slug);
  if (!graph) {
    notFound();
  }

  const { manifest } = await loadSkill(skillIdForSeries(graph.series));

  return <StudioClient initialProjectId={slug} skillUi={manifest.ui} />;
}
