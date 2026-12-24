"use client";
import { useEffect, useRef } from "react";
import { BookOpen, Clapperboard, FileUp, Film, MapPin, MessageSquare, Music, PenLine, Play, Users } from "lucide-react";
import { CHAT_COLLAPSED_KEY, useStudio, type StudioView } from "@/lib/store";
import { computeJourney, JOURNEY_STEPS } from "@/lib/journey";
import { useJobsPolling } from "@/lib/useJobsPolling";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { StatusDot } from "@/components/ui/primitives";
import { ChatPanel } from "./ChatPanel";
import { ATTACH_SCRIPT_EVENT } from "./chat/Composer";
import { SeriesGraph } from "./SeriesGraph";
import { WorldView } from "./WorldView";
import { ScriptView } from "./ScriptView";
import { CharactersView } from "./CharactersView";
import { MusicKitView } from "./MusicKitView";
import { PlayerView } from "./PlayerView";
import { Lightbox } from "./Lightbox";
import { NodeModal } from "./NodeModal";
import { ConfirmDialog } from "./ConfirmDialog";
import { ToolConfirmDialog } from "./ToolConfirmDialog";
import { StudioHeader } from "./StudioHeader";
import { JourneyBar } from "./JourneyBar";
import type { SkillUi } from "@/lib/skills/loader";

interface StudioClientProps {
  initialProjectId?: string | null;
  /** Chip, placeholder e ideas de arranque del chat: datos de la skill, leídos server-side (`skills/micro-series/manifest.json`). */
  skillUi?: SkillUi;
}

/**
 * Estudio de una serie (`/studio/[id]`, y `/studio/[tipo]/new` para crear una):
 *
 *   Cabecera (56 px)
 *   Chat del Director (360 px, plegable) │ Barra de etapas (52 px) + «Siguiente paso»
 *                                        │ Sección (ancho completo; sin panel derecho)
 *
 * Ver docs/ui/design-system.md → «Estructura del estudio».
 */
export function StudioClient({ initialProjectId, skillUi }: StudioClientProps) {
  const seriesId = useStudio((s) => s.seriesId);
  const graph = useStudio((s) => s.graph);
  const view = useStudio((s) => s.view);
  const setView = useStudio((s) => s.setView);
  const chatCollapsed = useStudio((s) => s.chatCollapsed);
  const setChatCollapsed = useStudio((s) => s.setChatCollapsed);
  const { setSeries, loadGraph, resetStudio, resumeIfActive, loadChat } = useStudio.getState();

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

  // Preferencia «chat plegado» (localStorage). Se lee tras montar para no romper la hidratación.
  useEffect(() => {
    try {
      if (window.localStorage.getItem(CHAT_COLLAPSED_KEY) === "1") useStudio.setState({ chatCollapsed: true });
    } catch {
      /* sin localStorage */
    }
  }, []);

  // Al abrir una serie, empieza en la etapa en la que está (la primera sin terminar), una sola vez.
  const openedOn = useRef<string | null>(null);
  useEffect(() => {
    if (!graph || openedOn.current === graph.series.id) return;
    openedOn.current = graph.series.id;
    setView(computeJourney(graph).current);
  }, [graph, setView]);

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

  // Título de la pestaña del navegador con el de la serie (también tras crearla desde /new).
  const title = graph?.series.title;
  useEffect(() => {
    if (title) document.title = `${title} · Dedalo`;
  }, [title]);

  const loading = !graph && !!(initialProjectId || seriesId);

  return (
    <div className="flex h-dvh flex-col bg-background">
      <StudioHeader loading={loading} />

      <div className="flex min-h-0 flex-1">
        {/* El chat sigue montado al plegarlo: no se pierde lo escrito ni la posición del hilo. */}
        <aside aria-label="Chat del Director" className={cn("w-[360px] shrink-0 border-r border-border bg-sidebar", chatCollapsed && "hidden")}>
          <ChatPanel skillUi={skillUi} />
        </aside>
        {chatCollapsed && <ChatRail onOpen={() => setChatCollapsed(false)} />}

        <main className="flex min-w-0 flex-1 flex-col">
          <JourneyBar />
          <div className="relative min-h-0 flex-1">
            {graph ? <SectionContent key={view} view={view} /> : loading ? <StudioSkeleton /> : <StudioEmpty />}
          </div>
        </main>
      </div>

      <Lightbox />
      <NodeModal />
      <ConfirmDialog />
      <ToolConfirmDialog />
    </div>
  );
}

/**
 * Contenido de la sección activa. Las de lectura (Historia, Reparto, Mundo, Música) van en un
 * contenedor con scroll propio que vuelve arriba al cambiar de sección; el mapa de episodios y el
 * reproductor ocupan todo el alto y gestionan su propio scroll.
 */
function SectionContent({ view }: { view: StudioView }) {
  if (view === "episodes") return <div className="absolute inset-0"><SeriesGraph /></div>;
  if (view === "watch") return <div className="absolute inset-0"><PlayerView /></div>;
  return (
    <div className="absolute inset-0 overflow-y-auto">
      {view === "story" ? <ScriptView /> : view === "cast" ? <CharactersView /> : view === "world" ? <WorldView /> : <MusicKitView />}
    </div>
  );
}

/** Carril del chat plegado: vuelve a abrirlo y avisa (punto) si el Director está trabajando. */
function ChatRail({ onOpen }: { onOpen: () => void }) {
  const streaming = useStudio((s) => s.streaming);
  return (
    <aside aria-label="Chat del Director (plegado)" className="flex w-12 shrink-0 flex-col items-center border-r border-border bg-sidebar py-2">
      <button
        type="button"
        onClick={onOpen}
        title="Abrir el chat del Director"
        aria-label="Abrir el chat del Director"
        className="flex flex-col items-center gap-2.5 rounded-lg px-2 py-3 text-muted-foreground transition hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <MessageSquare className="size-4" />
        <span className="rotate-180 text-xs font-medium tracking-wide [writing-mode:vertical-rl]">Director</span>
        {streaming && <StatusDot tone="primary" pulse />}
      </button>
    </aside>
  );
}

/** Esqueleto con la forma de una sección mientras llega la serie. */
function StudioSkeleton() {
  return (
    <div className="absolute inset-0 overflow-hidden" aria-busy="true" aria-label="Cargando la serie">
      <div className="mx-auto max-w-[1120px] px-8 py-8">
        <div className="h-7 w-64 animate-pulse rounded-md bg-muted/50" />
        <div className="mt-3 h-4 w-96 max-w-full animate-pulse rounded bg-muted/40" />
        <div className="mt-8 grid grid-cols-[repeat(auto-fill,minmax(200px,1fr))] gap-4">
          {Array.from({ length: 8 }).map((_, i) => (
            <div key={i} className="overflow-hidden rounded-xl border border-border bg-card/60">
              <div className="aspect-[4/5] animate-pulse bg-muted/40" />
              <div className="space-y-2 p-3">
                <div className="h-4 w-2/3 animate-pulse rounded bg-muted/50" />
                <div className="h-3 w-1/2 animate-pulse rounded bg-muted/40" />
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

const STEP_ICONS: Record<StudioView, React.ReactNode> = {
  story: <BookOpen />,
  cast: <Users />,
  world: <MapPin />,
  music: <Music />,
  episodes: <Film />,
  watch: <Play />,
};

const STEP_BLURB: Record<StudioView, string> = {
  story: "La idea, el resumen y la sinopsis",
  cast: "Los personajes, con su cara y su voz",
  world: "Los lugares y objetos de la serie",
  music: "El tema principal y la música de cada escena",
  episodes: "El guion y los clips de cada episodio",
  watch: "Tu serie montada, lista para ver",
};

/** Estudio sin serie todavía (`/studio/[tipo]/new`): explica cómo se trabaja y lleva al chat. */
function StudioEmpty() {
  const setComposerDraft = useStudio((s) => s.setComposerDraft);
  const setChatCollapsed = useStudio((s) => s.setChatCollapsed);

  const startWithIdea = () => {
    setChatCollapsed(false);
    setComposerDraft("Quiero crear una serie sobre ");
  };
  const attachScript = () => {
    setChatCollapsed(false);
    // El Composer abre el selector de archivo al oír este evento (ver chat/Composer).
    requestAnimationFrame(() => window.dispatchEvent(new Event(ATTACH_SCRIPT_EVENT)));
  };

  return (
    <div className="absolute inset-0 overflow-y-auto">
      <div className="mx-auto flex min-h-full max-w-[880px] flex-col justify-center px-8 py-12">
        <div className="flex flex-col items-center text-center">
          <div className="mb-5 flex size-14 items-center justify-center rounded-2xl border border-primary/30 bg-primary/10 text-primary">
            <Clapperboard className="size-6" />
          </div>
          <h1 className="text-2xl font-semibold tracking-tight text-foreground">Tu serie empieza con una idea</h1>
          <p className="mt-2 max-w-[520px] text-[15px] leading-relaxed text-muted-foreground">
            Cuéntasela al Director en el chat, aunque sea en una frase: de qué va, quién la protagoniza y dónde ocurre. Él
            escribe la historia contigo y te guía paso a paso hasta verla montada.
          </p>
          <div className="mt-6 flex flex-wrap items-center justify-center gap-2">
            <Button className="h-9" onClick={startWithIdea}>
              <PenLine /> Escribir mi idea
            </Button>
            <Button variant="outline" className="h-9" onClick={attachScript}>
              <FileUp /> Tengo un guion
            </Button>
          </div>
        </div>

        <div className="mt-12">
          <div className="mb-3 text-center text-[11px] font-medium uppercase tracking-[0.14em] text-muted-foreground">Así se hace una serie en Dedalo</div>
          <ol className="grid grid-cols-2 gap-3 md:grid-cols-3">
            {JOURNEY_STEPS.map((step, i) => (
              <li key={step.id} className="flex items-start gap-3 rounded-xl border border-border bg-card/60 p-4">
                <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-surface-2 text-muted-foreground [&_svg]:size-4">
                  {STEP_ICONS[step.id]}
                </span>
                <div className="min-w-0">
                  <div className="text-sm font-semibold text-foreground">
                    <span className="mr-1.5 tabular-nums text-muted-foreground">{i + 1}.</span>
                    {step.label}
                  </div>
                  <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">{STEP_BLURB[step.id]}</p>
                </div>
              </li>
            ))}
          </ol>
        </div>
      </div>
    </div>
  );
}
