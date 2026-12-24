"use client";
import { useSyncExternalStore } from "react";
import Link from "next/link";
import { ChevronRight, PanelLeftClose, PanelLeftOpen } from "lucide-react";
import { Wordmark } from "@/components/brand/Logo";
import { Badge, IconButton, Segmented } from "@/components/ui/primitives";
import { useStudio } from "@/lib/store";
import { useUiMode, useUiModeHydration, type UiMode } from "@/lib/ui-mode";
import { formatUsd, SERIES_STATUS } from "@/lib/ui-copy";
import { totalProductionSecs, fmtSecs } from "@/lib/jobTime";
import { ProductionQueuePanel } from "./ProductionQueuePanel";
import { UserInfo } from "./UserInfo";

const MODE_ITEMS: { id: UiMode; label: string }[] = [
  { id: "simple", label: "Sencillo" },
  { id: "advanced", label: "Avanzado" },
];

const noopSubscribe = () => () => {};
/** false en el servidor y durante la hidratación; true después. El modo guardado en localStorage
 * solo se pinta tras hidratar, para que el HTML del servidor y el primer render del cliente coincidan. */
function useHydrated(): boolean {
  return useSyncExternalStore(
    noopSubscribe,
    () => true,
    () => false,
  );
}

/**
 * Cabecera del estudio (56 px): plegar el chat · marca · Mis creaciones / Serie · Sencillo|Avanzado · gasto · trabajos ·
 * usuario. Todos los controles miden 32 px de alto para que queden alineados.
 */
export function StudioHeader({ loading }: { loading: boolean }) {
  const graph = useStudio((s) => s.graph);
  const cost = useStudio((s) => s.cost);
  const jobs = useStudio((s) => s.jobs);
  const chatCollapsed = useStudio((s) => s.chatCollapsed);
  const setChatCollapsed = useStudio((s) => s.setChatCollapsed);
  useUiModeHydration();
  const storedMode = useUiMode((s) => s.mode);
  const setMode = useUiMode((s) => s.setMode);
  const hydrated = useHydrated();
  const mode: UiMode = hydrated ? storedMode : "simple";
  const advanced = mode === "advanced";

  // Tiempo real acumulado de toda la producción (generaciones + regeneraciones terminadas). Solo Avanzado.
  const prodSecs = totalProductionSecs(jobs);
  const series = graph?.series;
  const status = series ? SERIES_STATUS[series.status] : null;

  return (
    <header className="flex h-14 shrink-0 items-center gap-4 border-b border-border bg-background px-4">
      <div className="flex min-w-0 flex-1 items-center gap-3">
        <IconButton
          label={chatCollapsed ? "Mostrar el chat del Director" : "Ocultar el chat del Director"}
          aria-pressed={!chatCollapsed}
          onClick={() => setChatCollapsed(!chatCollapsed)}
          className="-ml-1"
        >
          {chatCollapsed ? <PanelLeftOpen /> : <PanelLeftClose />}
        </IconButton>
        <Link
          href="/"
          aria-label="Dedalo, ir al inicio"
          className="flex h-8 shrink-0 items-center rounded-md px-1 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <Wordmark />
        </Link>
        <span className="h-5 w-px shrink-0 bg-border" aria-hidden />
        <nav aria-label="Ruta" className="flex min-w-0 items-center gap-1.5 text-sm">
          <Link
            href="/studio"
            className="shrink-0 rounded-md px-1 py-0.5 text-muted-foreground transition hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            Mis creaciones
          </Link>
          <ChevronRight className="size-4 shrink-0 text-muted-foreground/50" aria-hidden />
          {series ? (
            <span className="truncate font-medium text-foreground" title={series.title} aria-current="page">
              {series.title}
            </span>
          ) : loading ? (
            <span className="h-4 w-40 animate-pulse rounded bg-muted/60" aria-label="Cargando" />
          ) : (
            <span className="truncate font-medium text-foreground" aria-current="page">
              Nueva serie
            </span>
          )}
          {status && (
            <Badge tone={status.tone} className="ml-1">
              {status.label}
            </Badge>
          )}
        </nav>
      </div>

      <div className="flex shrink-0 items-center gap-3">
        <div title="Sencillo: lo esencial. Avanzado: todos los detalles técnicos.">
          <Segmented<UiMode>
            size="sm"
            value={mode}
            onChange={setMode}
            items={MODE_ITEMS}
            className="p-0.5 [&_[role=tab]]:h-[26px]"
          />
        </div>

        <span className="h-5 w-px shrink-0 bg-border" aria-hidden />

        <div className="flex items-center gap-3 whitespace-nowrap text-xs text-muted-foreground">
          <span title="Lo que has gastado con el Director desde que abriste esta serie">
            Gasto de la sesión <b className="font-semibold tabular-nums text-foreground">{formatUsd(cost)}</b>
          </span>
          {advanced && prodSecs > 0 && (
            <span title="Tiempo real de generación acumulado (primera generación + regeneraciones)">
              Producción <b className="font-semibold tabular-nums text-foreground">{fmtSecs(prodSecs)}</b>
            </span>
          )}
        </div>

        <ProductionQueuePanel />
        <UserInfo />
      </div>
    </header>
  );
}
