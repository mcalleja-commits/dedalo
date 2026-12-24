"use client";
import { useState } from "react";
import Link from "next/link";
import type { Series } from "@/lib/types";
import { formatLabel } from "@/lib/seasons";
import { SERIES_STATUS } from "@/lib/ui-copy";
import { Badge } from "@/components/ui/primitives";
import { LogoMark } from "@/components/brand/Logo";
import { cn } from "@/lib/utils";

/** Resumen que añade GET /api/series a cada serie (opcional: una API antigua no lo trae). */
export interface ProjectSummary {
  episodes: number;
  montaged: number;
  seasons: number;
  endings: number;
  poster_url: string | null;
  last_activity_at: string;
}

export type ProjectItem = Series & { summary?: ProjectSummary };

const RTF = new Intl.RelativeTimeFormat("es-ES", { numeric: "auto" });
const DATE = new Intl.DateTimeFormat("es-ES", { day: "numeric", month: "short", year: "numeric" });

/** «hace 5 minutos», «ayer», «hace 2 días»…; más de un mes: la fecha («10 dic 2026»). */
export function formatRelative(iso: string | null | undefined, now = Date.now()): string {
  if (!iso) return "";
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return "";
  const sec = Math.round((t - now) / 1000);
  const abs = Math.abs(sec);
  if (abs < 60) return "ahora mismo";
  if (abs < 3600) return RTF.format(Math.round(sec / 60), "minute");
  if (abs < 86400) return RTF.format(Math.round(sec / 3600), "hour");
  if (abs < 86400 * 30) return RTF.format(Math.round(sec / 86400), "day");
  return DATE.format(new Date(t));
}

function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

/** Progreso en palabras: «3 de 8 episodios montados», «2 temporadas · 16 episodios»… */
export function progressLabel(p: ProjectItem): string {
  const s = p.summary;
  if (!s) return p.episode_count ? plural(p.episode_count, "episodio previsto", "episodios previstos") : "";
  if (s.episodes === 0) return "Aún sin episodios";
  const montaged = s.montaged > 0 ? `${s.montaged} de ${plural(s.episodes, "episodio montado", "episodios montados")}` : null;
  if (p.format === "linear" && s.seasons > 1) return `${plural(s.seasons, "temporada", "temporadas")} · ${montaged ?? plural(s.episodes, "episodio", "episodios")}`;
  if (montaged) return montaged;
  if (p.format !== "linear" && s.endings > 1) return `${plural(s.episodes, "episodio", "episodios")} · ${s.endings} finales`;
  return plural(s.episodes, "episodio", "episodios");
}

/**
 * Fondos de reserva para las creaciones sin portada: degradados suaves con los colores de estado
 * del sistema (nada de colores sueltos). Se elige uno fijo por serie a partir de su id.
 */
const FALLBACKS = [
  "from-primary/35 via-primary/10 to-surface-2",
  "from-info/35 via-info/10 to-surface-2",
  "from-success/30 via-success/10 to-surface-2",
  "from-danger/30 via-danger/10 to-surface-2",
  "from-warning/30 via-warning/10 to-surface-2",
];

function hashIndex(id: string, n: number): number {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) | 0;
  return Math.abs(h) % n;
}

function CoverFallback({ series }: { series: ProjectItem }) {
  return (
    <div className={cn("absolute inset-0 flex flex-col justify-end bg-linear-to-b p-4", FALLBACKS[hashIndex(series.id, FALLBACKS.length)])}>
      <LogoMark className="absolute right-[-18%] top-[14%] size-[78%] text-foreground/[0.06]" />
      <div className="relative">
        <div className="line-clamp-4 text-balance text-base font-semibold leading-snug tracking-tight text-foreground/90">{series.title}</div>
        {series.genre && <div className="mt-1.5 line-clamp-2 text-[11px] leading-snug text-muted-foreground first-letter:uppercase">{series.genre}</div>}
      </div>
    </div>
  );
}

/**
 * Miniatura optimizada por Next (`/_next/image`, 384 px de ancho): las portadas originales pesan
 * varios MB. Si el host no está permitido en `next.config.ts` (responde 400), se cae a la URL original.
 */
function optimizedSrc(src: string): string {
  return `/_next/image?url=${encodeURIComponent(src)}&w=384&q=75`;
}

function Cover({ series }: { series: ProjectItem }) {
  const src = series.cover_url || series.summary?.poster_url || null;
  // opt → raw → broken: primero la miniatura, luego el original y, si tampoco carga, el degradado.
  const [stage, setStage] = useState<"opt" | "raw" | "broken">("opt");
  const [loaded, setLoaded] = useState(false);
  const showImg = !!src && stage !== "broken";
  return (
    <>
      {/* El degradado está siempre debajo: se ve mientras carga la imagen y si no hay portada. */}
      {(!showImg || !loaded) && <CoverFallback series={series} />}
      {showImg && (
        // eslint-disable-next-line @next/next/no-img-element -- miniatura de /_next/image o URL remota del CDN
        <img
          key={stage}
          src={stage === "opt" ? optimizedSrc(src) : src}
          alt=""
          loading="lazy"
          decoding="async"
          onLoad={() => setLoaded(true)}
          onError={() => {
            setLoaded(false);
            setStage((s) => (s === "opt" ? "raw" : "broken"));
          }}
          className={cn(
            "absolute inset-0 size-full object-cover transition duration-300 group-hover:scale-[1.03]",
            loaded ? "opacity-100" : "opacity-0",
          )}
        />
      )}
    </>
  );
}

/** Tarjeta de una creación en «Mis creaciones»: portada 9:16, título, formato, estado y progreso. */
export function ProjectCard({ series }: { series: ProjectItem }) {
  const status = SERIES_STATUS[series.status] ?? SERIES_STATUS.draft;
  const progress = progressLabel(series);
  const s = series.summary;
  const ratio = s && s.episodes > 0 ? s.montaged / s.episodes : 0;
  const lastIso = s?.last_activity_at ?? series.updated_at;
  const updated = formatRelative(lastIso);

  return (
    <Link
      href={`/studio/${series.id}`}
      className="group block rounded-xl outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-4 focus-visible:ring-offset-background"
    >
      <div className="relative aspect-[9/16] w-full overflow-hidden rounded-xl border border-border bg-surface-2 transition duration-200 group-hover:border-primary/40 group-hover:shadow-lg group-hover:shadow-black/30">
        <Cover series={series} />
        <span className="absolute left-2 top-2 inline-flex h-5 items-center rounded-full bg-background/75 px-2 text-[11px] font-medium text-foreground/90 backdrop-blur-sm">
          {formatLabel(series.format)}
        </span>
        {ratio > 0 && (
          <div className="absolute inset-x-0 bottom-0 h-1 bg-background/60" aria-hidden="true">
            <div className="h-full bg-primary" style={{ width: `${Math.round(ratio * 100)}%` }} />
          </div>
        )}
      </div>

      <div className="px-0.5 pt-3">
        <h3 className="line-clamp-2 text-sm font-semibold leading-snug text-foreground transition-colors group-hover:text-primary" title={series.title}>
          {series.title}
        </h3>
        {progress && <p className="mt-1 truncate text-xs tabular-nums text-muted-foreground">{progress}</p>}
        <div className="mt-2 flex items-center gap-2">
          <Badge tone={status.tone}>{status.label}</Badge>
          {updated && (
            <span className="min-w-0 truncate text-[11px] text-muted-foreground" title={new Date(lastIso).toLocaleString("es-ES")}>
              {updated}
            </span>
          )}
        </div>
      </div>
    </Link>
  );
}

/** Esqueleto con la forma de la tarjeta (mientras carga la biblioteca). */
export function ProjectCardSkeleton() {
  return (
    <div aria-hidden="true">
      <div className="aspect-[9/16] w-full animate-pulse rounded-xl border border-border bg-surface-2" />
      <div className="px-0.5 pt-3">
        <div className="h-4 w-4/5 animate-pulse rounded bg-muted" />
        <div className="mt-2 h-3 w-3/5 animate-pulse rounded bg-muted/70" />
        <div className="mt-3 h-5 w-20 animate-pulse rounded-full bg-muted/70" />
      </div>
    </div>
  );
}
