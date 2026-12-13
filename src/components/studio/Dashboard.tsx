"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { Plus, Clapperboard } from "lucide-react";
import { Button } from "@/components/ui/button";
import { LogoMark } from "@/components/brand/Logo";
import { ProjectCard } from "./ProjectCard";
import type { Series } from "@/lib/types";

export function Dashboard() {
  const [projects, setProjects] = useState<Series[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    void (async () => {
      const res = await fetch("/api/series", { cache: "no-store" });
      if (res.ok) setProjects(((await res.json()) as { series: Series[] }).series);
      setLoading(false);
    })();
  }, []);

  if (loading) {
    return (
      <div className="flex h-screen items-center justify-center">
        <div className="text-muted-foreground">Cargando proyectos…</div>
      </div>
    );
  }

  return (
    <div className="flex min-h-screen flex-col">
      {/* Header */}
      <header className="flex h-14 shrink-0 items-center gap-3 border-b border-border px-6">
        <Link href="/" className="flex items-center gap-2">
          <LogoMark className="size-5 text-[#a78bfa]" />
          <span className="font-semibold tracking-[0.2em]">DEDALO</span>
        </Link>
        <span className="text-muted-foreground">/</span>
        <span className="text-sm text-muted-foreground">Mis creaciones</span>
      </header>

      {/* Content */}
      <main className="flex-1 px-6 py-8">
        <div className="mx-auto max-w-7xl">
          <div className="mb-8 flex items-center justify-between">
            <div>
              <h1 className="text-2xl font-bold">Mis creaciones</h1>
              <p className="mt-1 text-sm text-muted-foreground">
                {projects.length === 0
                  ? "Aún no has creado ningún proyecto"
                  : `${projects.length} proyecto${projects.length === 1 ? "" : "s"}`}
              </p>
            </div>
            <Link href="/studio/serie/new">
              <Button className="gap-2">
                <Plus className="size-4" /> Nueva creación
              </Button>
            </Link>
          </div>

          {/* Grid */}
          {projects.length === 0 ? (
            <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-border py-16 text-center">
              <Clapperboard className="mb-4 size-12 text-muted-foreground/40" />
              <p className="mb-2 font-medium">Aún no has creado ningún proyecto</p>
              <p className="mb-6 max-w-sm text-sm text-muted-foreground">
                Haz clic en "Nueva creación" para empezar tu primera micro-serie.
              </p>
            </div>
          ) : (
            <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
              {projects.map((p) => (
                <ProjectCard key={p.id} series={p} />
              ))}
            </div>
          )}
        </div>
      </main>
    </div>
  );
}
