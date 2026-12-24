"use client";
import { ChevronDown, ExternalLink, ImagePlus, Maximize2 } from "lucide-react";
import { useStudio } from "@/lib/store";
import { cn } from "@/lib/utils";
import { Advanced, Badge, MediaThumb, type Tone } from "@/components/ui/primitives";
import { Button } from "@/components/ui/button";
import { SERIES_STATUS, formatSeconds } from "@/lib/ui-copy";
import { formatLabel } from "@/lib/seasons";
import type { Series, SeriesStatus } from "@/lib/types";
import { InlineArea, InlineText, Overline } from "./InlineEdit";

const SELECT_TONE: Record<Tone, string> = {
  neutral: "border-border bg-muted/40 text-muted-foreground",
  primary: "!border-primary/30 bg-primary/10 text-primary",
  success: "!border-success/30 bg-success/10 text-success",
  warning: "!border-warning/30 bg-warning/10 text-warning",
  danger: "!border-danger/30 bg-danger/10 text-danger",
  info: "!border-info/30 bg-info/10 text-info",
};

/** Estado de la serie como etiqueta que se puede cambiar (desplegable nativo, accesible). */
function StatusSelect({ value, onChange }: { value: SeriesStatus; onChange: (v: SeriesStatus) => void }) {
  const st = SERIES_STATUS[value] ?? SERIES_STATUS.draft;
  return (
    <label className={cn("relative inline-flex h-6 items-center rounded-full border pl-2.5 pr-6 text-xs font-medium transition hover:brightness-125 focus-within:ring-2 focus-within:ring-ring", SELECT_TONE[st.tone])}>
      <span className="sr-only">Estado de la serie</span>
      <select
        value={value}
        onChange={(e) => onChange(e.target.value as SeriesStatus)}
        className="cursor-pointer appearance-none bg-transparent pr-1 outline-none [&>option]:bg-popover [&>option]:text-foreground"
      >
        {(Object.keys(SERIES_STATUS) as SeriesStatus[]).map((k) => (
          <option key={k} value={k}>
            {SERIES_STATUS[k].label}
          </option>
        ))}
      </select>
      <ChevronDown className="pointer-events-none absolute right-2 size-3.5 opacity-80" />
    </label>
  );
}

/** Portada 9:16 (clic: verla en grande) o, sin portada, un hueco con el título y cómo conseguirla. */
function Cover({ series }: { series: Series }) {
  const setLightbox = useStudio((s) => s.setLightbox);
  const setComposerDraft = useStudio((s) => s.setComposerDraft);
  const has = !!series.cover_url;
  return (
    <div className="w-full max-w-[240px] shrink-0">
      <MediaThumb
        src={series.cover_url}
        alt={`Portada de «${series.title}»`}
        onClick={has ? () => setLightbox({ src: series.cover_url!, caption: series.title }) : undefined}
        className="group rounded-xl shadow-[0_24px_48px_-24px_rgba(0,0,0,0.9)]"
        fallback={
          <div className="absolute inset-0 flex flex-col justify-between bg-gradient-to-b from-surface-2 via-card to-background p-5 text-left">
            <Overline className="text-primary/80">{formatLabel(series.format)}</Overline>
            <div>
              <div className="text-xl font-semibold leading-tight tracking-tight text-foreground/90">{series.title}</div>
              <p className="mt-2 text-xs text-muted-foreground">Aún no tiene portada.</p>
            </div>
          </div>
        }
        overlay={
          has ? (
            <div className="pointer-events-none absolute inset-0 flex items-end justify-end bg-gradient-to-t from-black/50 to-transparent p-3 opacity-0 transition group-hover:opacity-100">
              <span className="flex size-8 items-center justify-center rounded-full bg-black/60 text-white ring-1 ring-white/15 backdrop-blur-sm">
                <Maximize2 className="size-4" />
              </span>
            </div>
          ) : null
        }
      />
      <div className="mt-3 flex items-center gap-1">
        <Button
          variant="ghost"
          size="sm"
          className="text-muted-foreground"
          onClick={() => setComposerDraft(has ? "Quiero una portada nueva para la serie" : "Crea la portada de la serie")}
        >
          <ImagePlus /> {has ? "Pedir otra portada" : "Pídesela al Director"}
        </Button>
        {has && (
          <Advanced>
            <a
              href={series.cover_url!}
              target="_blank"
              rel="noreferrer"
              title="Abrir el original en una pestaña nueva"
              aria-label="Abrir el original en una pestaña nueva"
              className="inline-flex size-8 items-center justify-center rounded-md text-muted-foreground transition hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <ExternalLink className="size-4" />
            </a>
          </Advanced>
        )}
      </div>
    </div>
  );
}

/** Ficha corta: etiqueta a la izquierda y valor editable (género, tono, época, edad). */
function FactRow({ label, value, placeholder, onSave }: { label: string; value: string; placeholder: string; onSave: (v: string) => unknown }) {
  return (
    <>
      <dt className="pt-2 text-[11px] font-medium uppercase tracking-[0.14em] text-muted-foreground">{label}</dt>
      <dd className="min-w-0">
        <InlineArea value={value} onSave={onSave} label={label} placeholder={placeholder} className="text-sm leading-relaxed text-foreground/90" />
      </dd>
    </>
  );
}

/** Cabecera de la sección Historia: portada, título, resumen en una frase, etiquetas y ficha. */
export function StoryHero({ series, episodes }: { series: Series; episodes: number }) {
  const mutate = useStudio((s) => s.mutate);
  const save = (data: Partial<Series>) => mutate("series", "update", { data });
  const planned = series.episode_count ? Number(series.episode_count) : null;
  const perEpisode = series.episode_duration_seconds ? Number(series.episode_duration_seconds) : null;
  const count = planned || episodes;

  return (
    <section className="@container">
      <div className="flex flex-col gap-8 @[40rem]:flex-row @[40rem]:items-start">
        <Cover series={series} />
        <div className="min-w-0 flex-1">
          <Overline className="text-primary">{formatLabel(series.format)}</Overline>
          <InlineText
            value={series.title}
            onSave={(v) => v && save({ title: v })}
            label="Título de la serie"
            placeholder="Título de la serie"
            className="mt-2 h-11 text-2xl font-semibold tracking-tight"
          />
          <InlineArea
            value={series.logline ?? ""}
            onSave={(v) => save({ logline: v })}
            label="Resumen en una frase"
            placeholder="Resumen en una frase: de qué va tu serie y por qué engancha."
            className="mt-1 text-[15px] leading-relaxed text-muted-foreground"
          />
          <div className="mt-4 flex flex-wrap items-center gap-2">
            <StatusSelect value={series.status} onChange={(status) => save({ status })} />
            {series.age_rating && <Badge className="h-6 px-2.5 text-xs">{series.age_rating}</Badge>}
            {count > 0 && (
              <Badge className="h-6 px-2.5 text-xs tabular-nums">
                {count} {count === 1 ? "episodio" : "episodios"}
                {perEpisode ? ` · ${formatSeconds(perEpisode)} cada uno` : ""}
              </Badge>
            )}
            <Advanced>
              <Badge className="h-6 px-2.5 text-xs">
                {series.language?.toUpperCase()} · {series.aspect_ratio}
              </Badge>
            </Advanced>
          </div>

          <dl className="mt-6 grid grid-cols-[96px_minmax(0,1fr)] gap-x-4 gap-y-1 border-t border-border pt-5">
            <FactRow label="Género" value={series.genre ?? ""} placeholder="Terror, comedia romántica, thriller…" onSave={(v) => save({ genre: v })} />
            <FactRow label="Tono" value={series.tone ?? ""} placeholder="Cómo se siente: opresivo, luminoso, trepidante…" onSave={(v) => save({ tone: v })} />
            <FactRow label="Época" value={series.era ?? ""} placeholder="Cuándo y dónde transcurre" onSave={(v) => save({ era: v })} />
            <FactRow label="Edad" value={series.age_rating ?? ""} placeholder="Para todos, 12+, 16+…" onSave={(v) => save({ age_rating: v })} />
          </dl>
        </div>
      </div>
    </section>
  );
}
