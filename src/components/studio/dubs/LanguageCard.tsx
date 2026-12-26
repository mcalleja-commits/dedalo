"use client";
/** Tarjeta de un idioma de doblaje: nombre, estado y progreso (traducidas, con voz, por revisar, episodios montados). */
import { useAdvanced } from "@/lib/ui-mode";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/primitives";
import type { SeriesDub } from "@/lib/types";
import { DUB_STATUS, languageName, languageShort, type DubCounts } from "./dub-utils";

export function LanguageChip({ code, size = "md", active }: { code: string; size?: "sm" | "md" | "lg"; active?: boolean }) {
  return (
    <span
      className={cn(
        "flex shrink-0 items-center justify-center font-semibold tabular-nums leading-none",
        size === "lg" ? "size-10 rounded-lg text-sm" : size === "md" ? "size-9 rounded-lg text-xs" : "h-5 w-7 rounded text-[11px]",
        active ? "bg-primary/15 text-primary" : "bg-surface-2 text-muted-foreground",
      )}
    >
      {languageShort(code)}
    </span>
  );
}

function Progress({ label, value, total, tone }: { label: string; value: number; total: number; tone: "primary" | "success" }) {
  const pct = total ? Math.min(100, (value / total) * 100) : 0;
  return (
    <div>
      <div className="mb-1 flex items-baseline justify-between gap-2 text-xs">
        <span className="text-muted-foreground">{label}</span>
        <span className="tabular-nums text-foreground/90">
          {value}
          <span className="text-muted-foreground"> / {total}</span>
        </span>
      </div>
      <div className="h-1.5 overflow-hidden rounded-full bg-muted" role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={total} aria-valuenow={value}>
        <div className={cn("h-full rounded-full transition-all", value >= total && total > 0 ? "bg-success" : tone === "success" ? "bg-success/80" : "bg-primary")} style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

export function LanguageCard({
  dub,
  counts,
  montaged,
  montageable,
  selected,
  onSelect,
}: {
  dub: SeriesDub;
  counts: DubCounts;
  montaged: number;
  montageable: number;
  selected: boolean;
  onSelect: () => void;
}) {
  const advanced = useAdvanced();
  const st = counts.voicing > 0 && dub.status !== "translating" ? DUB_STATUS.voicing : (dub.status ? DUB_STATUS[dub.status] : null) ?? DUB_STATUS.text;
  return (
    <button
      type="button"
      onClick={onSelect}
      aria-pressed={selected}
      className={cn(
        "flex w-full min-w-0 flex-col rounded-xl border p-4 text-left transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        selected ? "border-primary/50 bg-card ring-1 ring-primary/30" : "border-border bg-card/60 hover:border-primary/30 hover:bg-card",
      )}
    >
      <div className="flex items-center gap-3">
        <LanguageChip code={dub.lang} active={selected} />
        <div className="min-w-0 flex-1">
          <div className="truncate text-sm font-semibold text-foreground">{languageName(dub.lang)}</div>
          <div className="truncate text-xs text-muted-foreground">{advanced ? dub.lang : `${counts.lines} ${counts.lines === 1 ? "frase" : "frases"}`}</div>
        </div>
        <Badge tone={st.tone}>
          {st.pulse && <span className="size-1.5 animate-pulse rounded-full bg-current" />}
          {st.label}
        </Badge>
      </div>
      <div className="mt-4 space-y-2.5">
        <Progress label="Traducidas" value={counts.translated} total={counts.lines} tone="primary" />
        <Progress label="Con voz" value={counts.voiced} total={counts.lines} tone="success" />
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-border pt-3 text-xs text-muted-foreground">
        <span className="tabular-nums">
          {montageable ? (
            <>
              <span className="text-foreground/90">{montaged}</span> de {montageable} {montageable === 1 ? "episodio montado" : "episodios montados"}
            </>
          ) : (
            "Ningún episodio montado aún"
          )}
        </span>
        {counts.failed > 0 && <span className="tabular-nums text-warning">{counts.failed} por revisar</span>}
        {dub.published && <span className="ml-auto text-success">En el portal</span>}
      </div>
    </button>
  );
}

/** Tarjeta provisional mientras se crea un idioma (antes de que aparezca en la serie). */
export function PendingLanguageCard({ code }: { code: string }) {
  return (
    <div className="flex w-full min-w-0 flex-col rounded-xl border border-dashed border-primary/40 bg-card/60 p-4" aria-busy="true">
      <div className="flex items-center gap-3">
        <LanguageChip code={code} active />
        <div className="min-w-0 flex-1">
          <div className="truncate text-sm font-semibold text-foreground">{languageName(code)}</div>
          <div className="truncate text-xs text-muted-foreground">Preparando el doblaje…</div>
        </div>
        <Badge tone="info">
          <span className="size-1.5 animate-pulse rounded-full bg-current" />
          Traduciendo
        </Badge>
      </div>
      <div className="mt-4 space-y-2.5">
        {[0, 1].map((i) => (
          <div key={i}>
            <div className="mb-1 h-3 w-1/3 animate-pulse rounded bg-muted/50" />
            <div className="h-1.5 animate-pulse rounded-full bg-muted" />
          </div>
        ))}
      </div>
      <div className="mt-3 border-t border-border pt-3 text-xs text-muted-foreground">Puede tardar un par de minutos.</div>
    </div>
  );
}
