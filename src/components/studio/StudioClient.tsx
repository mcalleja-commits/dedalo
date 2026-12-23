"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { Plus, Network, FileText, Users, MapPin, Package, Play, ArrowLeft, Music } from "lucide-react";
import { LogoMark } from "@/components/brand/Logo";
import { useStudio, type StudioView } from "@/lib/store";
import { useJobsPolling } from "@/lib/useJobsPolling";
import { totalProductionSecs, fmtSecs } from "@/lib/jobTime";
import { ChatPanel } from "./ChatPanel";
import { SeriesGraph } from "./SeriesGraph";
import { Inspector } from "./Inspector";
import { ScriptView } from "./ScriptView";
import { CharactersView } from "./CharactersView";
import { LocationsView } from "./LocationsView";
import { PropsView } from "./PropsView";
import { MusicKitView } from "./MusicKitView";
import { PlayerView } from "./PlayerView";
import { Lightbox } from "./Lightbox";
import { NodeModal } from "./NodeModal";
import { ConfirmDialog } from "./ConfirmDialog";
import { ToolConfirmDialog } from "./ToolConfirmDialog";
import { ProductionQueuePanel } from "./ProductionQueuePanel";
import { UserInfo } from "./UserInfo";
import { Button } from "@/components/ui/button";
import { usd } from "@/lib/utils";
import type { Series } from "@/lib/types";
import type { SkillUi } from "@/lib/skills/loader";

const TABS: { id: StudioView; label: string; icon: React.ReactNode }[] = [
  { id: "script", label: "Guion", icon: <FileText className="size-4" /> },
  { id: "characters", label: "Personajes", icon: <Users className="size-4" /> },
  { id: "locations", label: "Localizaciones", icon: <MapPin className="size-4" /> },
  { id: "props", label: "Objetos", icon: <Package className="size-4" /> },
  { id: "music", label: "Música", icon: <Music className="size-4" /> },
  { id: "graph", label: "Grafo", icon: <Network className="size-4" /> },
  { id: "player", label: "Reproducir", icon: <Play className="size-4" /> },
];

interface StudioClientProps {
  initialProjectId?: string | null;
  /** Chip, placeholder e ideas de arranque del chat: datos de la skill, leídos server-side (`skills/micro-series/manifest.json`). */
  skillUi?: SkillUi;
}

export function StudioClient({ initialProjectId, skillUi }: StudioClientProps) {
  const { seriesId, setSeries, loadGraph, cost, graph, view, setView, resetStudio, jobs, resumeIfActive, loadChat } = useStudio();

  // Tiempo real acumulado de toda la producción (generaciones + regeneraciones terminadas).
  const prodSecs = totalProductionSecs(jobs);

  // Polling de la cola de jobs (arranca cuando hay jobs activos)
  useJobsPolling();

  // Al montar: limpia el estado heredado del proyecto anterior (el store es un singleton de
  // módulo que persiste al navegar). Luego carga el proyecto pedido, o prepara uno nuevo.
  useEffect(() => {
    resetStudio();
    if (initialProjectId) {
      setSeries(initialProjectId);
      void loadGraph(initialProjectId);
      // Restaura el hilo del chat y, si el Director quedó trabajando (el usuario salió y volvió),
      // reengancha el stream para mostrar "Trabajando" y recuperar los deltas/tools en vivo.
      void loadChat(initialProjectId).then(() => resumeIfActive());
    }
  }, [initialProjectId, resetStudio, setSeries, loadGraph, resumeIfActive, loadChat]);

  // En la creación (`/studio/[tipo]/new`): en cuanto el Director IA conoce el id del proyecto,
  // cambia la URL a `/studio/[id]` SIN recargar (window.history.replaceState, patrón de Next para
  // shallow routing). No usamos router.replace porque remontaría StudioClient (resetStudio) y
  // cortaría el chat/stream en curso.
  useEffect(() => {
    if (initialProjectId || !seriesId) return;
    const target = `/studio/${seriesId}`;
    if (typeof window !== "undefined" && window.location.pathname !== target) {
      window.history.replaceState(null, "", target);
    }
  }, [initialProjectId, seriesId]);

  const hasSeries = !!graph;

  return (
    <div className="flex h-screen flex-col">
      {/* Top bar */}
      <header className="flex h-14 shrink-0 items-center gap-3 border-b border-border px-4">
        <Link href="/" className="flex items-center gap-2">
          <LogoMark className="size-5 text-[#a78bfa]" />
          <span className="font-semibold tracking-[0.2em]">DEDALO</span>
        </Link>
        <span className="text-muted-foreground">/</span>

        {/* Breadcrumb */}
        <div className="flex items-center gap-2">
          <Link href="/studio" className="text-sm text-muted-foreground hover:text-foreground">
            Mis creaciones
          </Link>
          {graph && (
            <>
              <span className="text-muted-foreground">/</span>
              <span className="text-sm font-medium">{graph.series.title}</span>
            </>
          )}
        </div>

        <div className="ml-auto flex items-center gap-4 text-xs text-muted-foreground">
          <span>Sesión: <b className="text-foreground">{usd(cost)}</b></span>
          {prodSecs > 0 && (
            <span title="Tiempo real de generación acumulado (primera generación + regeneraciones)">
              Producción: <b className="text-foreground">{fmtSecs(prodSecs)}</b>
            </span>
          )}
          <ProductionQueuePanel />
          <UserInfo />
        </div>
      </header>

      {/* Workspace */}
      <div className="flex min-h-0 flex-1">
        <aside className="w-[380px] shrink-0 border-r border-border">
          <ChatPanel skillUi={skillUi} />
        </aside>

        <main className="flex min-w-0 flex-1 flex-col">
          {/* Conmutador de vistas */}
          <div className="@container flex shrink-0 items-center gap-1 overflow-x-auto border-b border-border px-3 py-1.5 [scrollbar-width:none]">
            {TABS.map((t) => (
              <button
                key={t.id}
                onClick={() => setView(t.id)}
                disabled={!hasSeries}
                title={t.label}
                className={`flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md px-3 py-1.5 text-sm transition disabled:opacity-40 ${
                  view === t.id ? "bg-primary/15 text-primary" : "text-muted-foreground hover:bg-card hover:text-foreground"
                }`}
              >
                {t.icon}
                {/* Columna estrecha: las pestañas inactivas se quedan en icono (el nombre va en el title). */}
                <span className={view === t.id ? "" : "hidden @[46rem]:inline"}>{t.label}</span>
              </button>
            ))}
          </div>

          <div className="min-h-0 flex-1">
            {!hasSeries ? (
              <div className="flex h-full items-center justify-center p-8 text-center text-sm text-muted-foreground">
                Elige una serie arriba o háblale al Director para crear una nueva.
              </div>
            ) : view === "graph" ? <SeriesGraph />
              : view === "script" ? <div className="h-full overflow-y-auto"><ScriptView /></div>
              : view === "characters" ? <div className="h-full overflow-y-auto"><CharactersView /></div>
              : view === "locations" ? <div className="h-full overflow-y-auto"><LocationsView /></div>
              : view === "props" ? <div className="h-full overflow-y-auto"><PropsView /></div>
              : view === "music" ? <MusicKitView />
              : <PlayerView />}
          </div>
        </main>

        <aside className="w-[340px] shrink-0 border-l border-border">
          <Inspector />
        </aside>
      </div>
      <Lightbox />
      <NodeModal />
      <ConfirmDialog />
      <ToolConfirmDialog />
    </div>
  );
}
