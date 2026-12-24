"use client";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import Link from "next/link";
import { CircleAlert, Clapperboard, MessageSquareText, Plus, Search, Settings, Sparkles, Wand2, X } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import { Wordmark } from "@/components/brand/Logo";
import { EmptyState, Segmented } from "@/components/ui/primitives";
import { cn } from "@/lib/utils";
import { UserInfo } from "./UserInfo";
import { ProjectCard, ProjectCardSkeleton, type ProjectItem } from "./ProjectCard";

/** Ruta de creación de un proyecto nuevo (el Director arranca con el chat vacío). */
export const NEW_CREATION_HREF = "/studio/serie/new";

type FormatFilter = "all" | "linear" | "interactive";
type SortKey = "recent" | "title";

const lastActivity = (p: ProjectItem) => p.summary?.last_activity_at ?? p.updated_at;

/** Cabecera de 56 px de las páginas fuera del estudio (biblioteca, ajustes). */
export function AppHeader({ current }: { current: string }) {
  return (
    <header className="sticky top-0 z-30 flex h-14 shrink-0 items-center gap-3 border-b border-border bg-background/80 px-6 backdrop-blur-md">
      <Link href="/" className="rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring" aria-label="Dedalo · inicio">
        <Wordmark className="text-sm" />
      </Link>
      {current !== "Mis creaciones" && (
        <>
          <span className="text-muted-foreground/50" aria-hidden="true">/</span>
          <Link href="/studio" className="truncate rounded-md text-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring">
            Mis creaciones
          </Link>
        </>
      )}
      <span className="text-muted-foreground/50" aria-hidden="true">/</span>
      <span className="truncate text-sm font-medium text-foreground" aria-current="page">{current}</span>
      <div className="ml-auto flex items-center gap-2">
        {current !== "Ajustes" && (
          <Link
            href="/settings"
            className={cn(buttonVariants({ variant: "ghost", size: "sm" }), "text-muted-foreground hover:text-foreground")}
          >
            <Settings /> Ajustes
          </Link>
        )}
        <UserInfo />
      </div>
    </header>
  );
}

async function fetchProjects(): Promise<ProjectItem[]> {
  const res = await fetch("/api/series", { cache: "no-store" });
  if (!res.ok) throw new Error(String(res.status));
  return ((await res.json()) as { series: ProjectItem[] }).series;
}

/** «Mis creaciones»: la biblioteca de series del usuario. */
export function Dashboard() {
  const [projects, setProjects] = useState<ProjectItem[] | null>(null);
  const [error, setError] = useState(false);
  const [query, setQuery] = useState("");
  const [format, setFormat] = useState<FormatFilter>("all");
  const [sort, setSort] = useState<SortKey>("recent");

  // Se sube para volver a pedir la lista (botón «Reintentar»).
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let alive = true;
    fetchProjects()
      .then((list) => {
        if (!alive) return;
        setError(false);
        setProjects(list);
      })
      .catch(() => alive && setError(true));
    return () => {
      alive = false;
    };
  }, [attempt]);

  const retry = () => {
    setError(false);
    setProjects(null);
    setAttempt((n) => n + 1);
  };

  const counts = useMemo(() => {
    const list = projects ?? [];
    return {
      all: list.length,
      linear: list.filter((p) => p.format === "linear").length,
      interactive: list.filter((p) => p.format !== "linear").length,
    };
  }, [projects]);

  const visible = useMemo(() => {
    const q = query.trim().toLocaleLowerCase("es");
    const list = (projects ?? []).filter((p) => {
      if (format === "linear" && p.format !== "linear") return false;
      if (format === "interactive" && p.format === "linear") return false;
      if (!q) return true;
      return [p.title, p.genre, p.logline].some((t) => t?.toLocaleLowerCase("es").includes(q));
    });
    return list.sort((a, b) =>
      sort === "title" ? a.title.localeCompare(b.title, "es", { sensitivity: "base" }) : lastActivity(a) < lastActivity(b) ? 1 : -1,
    );
  }, [projects, query, format, sort]);

  const loading = projects === null && !error;
  const total = projects?.length ?? 0;
  const filtering = query.trim() !== "" || format !== "all";

  return (
    <div className="flex min-h-screen flex-col">
      <AppHeader current="Mis creaciones" />

      <main className="mx-auto w-full max-w-[1280px] flex-1 px-8 py-8">
        {/* Cabecera de la página */}
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="min-w-0">
            <h1 className="text-2xl font-semibold tracking-tight">Mis creaciones</h1>
            <p className="mt-1 text-sm text-muted-foreground">
              {loading ? (
                <span className="inline-block h-4 w-32 animate-pulse rounded bg-muted align-middle" />
              ) : total === 0 ? (
                "Aquí aparecerán tus series y films interactivos."
              ) : (
                <span className="tabular-nums">{total === 1 ? "1 creación" : `${total} creaciones`}</span>
              )}
            </p>
          </div>
          <Link href={NEW_CREATION_HREF} className={buttonVariants()}>
            <Plus /> Nueva creación
          </Link>
        </div>

        {/* Herramientas: buscar, filtrar por formato y ordenar */}
        {(loading || total > 0) && (
          <div className="mt-6 flex flex-wrap items-center gap-3">
            <div className="relative w-full max-w-xs">
              <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Buscar por título o género"
                aria-label="Buscar en mis creaciones"
                disabled={loading}
                className="h-9 w-full rounded-lg border border-input bg-card/60 pl-9 pr-8 text-sm outline-none transition placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/40 disabled:opacity-50 [&::-webkit-search-cancel-button]:hidden"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => setQuery("")}
                  aria-label="Borrar la búsqueda"
                  className="absolute right-2 top-1/2 inline-flex size-6 -translate-y-1/2 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <X className="size-3.5" />
                </button>
              )}
            </div>
            <Segmented<FormatFilter>
              value={format}
              onChange={setFormat}
              items={[
                { id: "all", label: "Todas", count: loading ? undefined : counts.all },
                { id: "linear", label: "Series lineales", count: loading ? undefined : counts.linear },
                { id: "interactive", label: "Films interactivos", count: loading ? undefined : counts.interactive },
              ]}
            />
            <div className="ml-auto flex items-center gap-2">
              <span className="text-xs text-muted-foreground">Ordenar</span>
              <Segmented<SortKey>
                size="sm"
                value={sort}
                onChange={setSort}
                items={[
                  { id: "recent", label: "Recientes" },
                  { id: "title", label: "A–Z" },
                ]}
              />
            </div>
          </div>
        )}

        {/* Contenido */}
        <div className="mt-6">
          {error ? (
            <div className="flex flex-col items-center justify-center rounded-xl border border-danger/30 bg-danger/5 px-6 py-12 text-center">
              <CircleAlert className="mb-3 size-5 text-danger" />
              <div className="text-sm font-semibold">No hemos podido cargar tus creaciones</div>
              <p className="mt-1 text-sm text-muted-foreground">Revisa tu conexión y vuelve a intentarlo.</p>
              <Button variant="outline" size="sm" className="mt-4" onClick={retry}>
                Reintentar
              </Button>
            </div>
          ) : loading ? (
            <Grid>
              {Array.from({ length: 12 }, (_, i) => (
                <ProjectCardSkeleton key={i} />
              ))}
            </Grid>
          ) : total === 0 ? (
            <FirstTime />
          ) : visible.length === 0 ? (
            <EmptyState
              icon={<Search />}
              title="No hay creaciones que coincidan"
              description={query.trim() ? `Nada coincide con «${query.trim()}».` : "No tienes creaciones de este formato todavía."}
              action={
                filtering && (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      setQuery("");
                      setFormat("all");
                    }}
                  >
                    Quitar filtros
                  </Button>
                )
              }
              className="py-16"
            />
          ) : (
            <Grid>
              {visible.map((p) => (
                <ProjectCard key={p.id} series={p} />
              ))}
            </Grid>
          )}
        </div>
      </main>
    </div>
  );
}

function Grid({ children }: { children: ReactNode }) {
  return <div className="grid grid-cols-[repeat(auto-fill,minmax(176px,1fr))] gap-x-5 gap-y-8">{children}</div>;
}

/** Primera vez: qué es esto y cómo se empieza, con la acción principal. */
function FirstTime() {
  const steps = [
    { icon: <MessageSquareText />, title: "Cuéntale tu idea", body: "Escribe de qué va tu historia o pega un guion, aunque esté a medias." },
    { icon: <Wand2 />, title: "El Director la desarrolla", body: "Escribe los episodios, crea a los personajes y te propone el estilo." },
    { icon: <Clapperboard />, title: "Tú eliges y se rueda", body: "Apruebas cada paso y el Director genera los clips y monta los episodios." },
  ];
  return (
    <div className="overflow-hidden rounded-xl border border-border bg-card/60">
      <div className="flex flex-col items-center px-6 pb-8 pt-12 text-center">
        <div className="mb-4 flex size-12 items-center justify-center rounded-full bg-primary/10 text-primary">
          <Sparkles className="size-5" />
        </div>
        <h2 className="text-base font-semibold">Crea tu primera serie</h2>
        <p className="mt-1 max-w-md text-sm text-muted-foreground">
          Habla con el Director como lo harías con un guionista: él se encarga del guion, los personajes, los clips y el montaje.
        </p>
        <Link href={NEW_CREATION_HREF} className={cn(buttonVariants(), "mt-6")}>
          <Plus /> Nueva creación
        </Link>
      </div>
      <ol className="grid gap-px border-t border-border bg-border sm:grid-cols-3">
        {steps.map((s, i) => (
          <li key={s.title} className="flex gap-3 bg-card px-5 py-5">
            <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-surface-2 text-primary [&_svg]:size-4">{s.icon}</span>
            <div className="min-w-0">
              <div className="text-sm font-semibold">
                <span className="mr-1.5 tabular-nums text-muted-foreground">{i + 1}.</span>
                {s.title}
              </div>
              <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">{s.body}</p>
            </div>
          </li>
        ))}
      </ol>
    </div>
  );
}
