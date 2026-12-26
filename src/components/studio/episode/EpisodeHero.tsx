"use client";
/**
 * Cabecera visual de la página del episodio: el vídeo final grande (9:16) y, a su lado, el resumen,
 * la temporada, la localización y el progreso. Sin vídeo final, un hueco que explica qué falta.
 */
import { useCallback, useMemo, useRef } from "react";
import { Film, MapPin, Scissors } from "lucide-react";
import { subtitleCues } from "@/lib/i18n/subtitles";
import { useStudio } from "@/lib/store";
import { useAdvanced } from "@/lib/ui-mode";
import { seasonLabel, seasonNoun } from "@/lib/seasons";
import { formatSeconds } from "@/lib/ui-copy";
import { Badge } from "@/components/ui/primitives";
import { Button } from "@/components/ui/button";
import type { Shot, StoryNode } from "@/lib/types";
import { clipReady, finalVideo, montageOutdated } from "./episode-utils";
import { EpisodeSettings } from "./EpisodeSettings";
import { originalLanguage } from "../dubs/dub-utils";
import { SubtitleOverlay } from "../player/SubtitleOverlay";

const overline = "text-[11px] font-medium uppercase tracking-[0.14em] text-muted-foreground";

export function EpisodeHero({ node, shots, onGoMontage }: { node: StoryNode; shots: Shot[]; onGoMontage: () => void }) {
  const graph = useStudio((s) => s.graph)!;
  const advanced = useAdvanced();
  const video = finalVideo(node);
  const ready = shots.filter(clipReady).length;
  const total = shots.length;
  const season = node.season_id ? graph.seasons.find((s) => s.id === node.season_id) : undefined;
  const location = node.location_id ? graph.locations.find((l) => l.id === node.location_id) : undefined;
  const clipsSeconds = shots.reduce((a, s) => a + (s.duration_seconds || 0), 0);
  const outdated = montageOutdated(node, shots);
  const outgoing = graph.choices.filter((c) => c.from_node_id === node.id).length;
  // Portada mientras carga el vídeo: un fotograma del primer clip.
  const poster = shots[0]?.start_frame_url ?? shots[0]?.last_frame_url ?? null;
  // Subtítulos superpuestos al montaje (el vídeo va limpio salvo `burn_subtitles`); no con un clip suelto.
  const videoRef = useRef<HTMLVideoElement>(null);
  const getVideo = useCallback(() => videoRef.current, []);
  const originalLang = originalLanguage(graph).lang;
  const montaged = !!video && video.url === node.montage?.output?.url;
  const cues = useMemo(() => {
    if (!montaged || node.montage?.mix?.burn_subtitles === true) return [];
    const lines = graph.lines.filter((l) => l.node_id === node.id);
    return subtitleCues(node, lines, { videoLang: originalLang, subLang: originalLang, originalLang }).cues;
  }, [montaged, node, graph.lines, originalLang]);

  return (
    <section className="grid grid-cols-[288px_minmax(0,1fr)] gap-8">
      {/* Vídeo final */}
      <div>
        <div className="relative aspect-[9/16] w-full overflow-hidden rounded-xl border border-border bg-black">
          {video ? (
            <video ref={videoRef} key={video.url} src={video.url} poster={poster ?? undefined} controls playsInline preload="metadata" className="absolute inset-0 size-full object-contain" />
          ) : (
            <div className="absolute inset-0 flex flex-col items-center justify-center bg-surface-2 px-6 text-center">
              <div className="mb-3 flex size-11 items-center justify-center rounded-full bg-muted/60 text-muted-foreground">
                <Film className="size-5" />
              </div>
              <div className="text-sm font-semibold text-foreground">Aún no hay vídeo del episodio</div>
              <p className="mt-1 text-sm text-muted-foreground">
                {total === 0
                  ? "Primero hay que preparar los clips a partir del guion."
                  : ready < total
                    ? `Faltan ${total - ready} de ${total} clips. Cuando estén todos, podrás montarlo.`
                    : "Los clips están listos: solo falta montarlo."}
              </p>
              {total > 0 && ready === total && (
                <Button variant="outline" size="sm" className="mt-4" onClick={onGoMontage}>
                  <Scissors /> Ir al montaje
                </Button>
              )}
            </div>
          )}
          {cues.length > 0 && <SubtitleOverlay cues={cues} getVideo={getVideo} className="bottom-[4.5rem]" />}
        </div>
        {video && (video.animatic || outdated) && (
          <div className="mt-2 flex flex-wrap gap-2">
            {video.animatic && <Badge tone="info">Versión provisional</Badge>}
            {outdated && <Badge tone="warning">Hay clips nuevos: vuelve a montarlo</Badge>}
          </div>
        )}
      </div>

      {/* Resumen y datos */}
      <div className="min-w-0 space-y-6">
        <div>
          <div className={overline}>Resumen</div>
          {node.summary ? (
            <p className="mt-2 whitespace-pre-wrap text-[15px] leading-relaxed text-foreground/90">{node.summary}</p>
          ) : (
            <p className="mt-2 text-sm text-muted-foreground">Aún no hay resumen. El Director lo escribe a partir del guion del episodio.</p>
          )}
          {node.is_ending && node.ending_label && (
            <div className="mt-3">
              <Badge tone="primary">Final · {node.ending_label}</Badge>
            </div>
          )}
        </div>

        <dl className="grid grid-cols-2 gap-x-6 gap-y-5 border-t border-border pt-6 xl:grid-cols-4">
          {graph.seasons.length > 0 || graph.series.format === "linear" ? (
            <div className="min-w-0">
              <dt className={overline}>{season ? seasonNoun(season.kind) : graph.series.format === "linear" ? "Temporada" : "Acto"}</dt>
              <dd className="mt-1.5 truncate text-sm text-foreground">{season ? seasonLabel(season) : <span className="text-muted-foreground">Sin asignar</span>}</dd>
            </div>
          ) : (
            // Film interactivo sin actos: en su lugar, qué pasa al terminar el episodio.
            <div className="min-w-0">
              <dt className={overline}>Al terminar</dt>
              <dd className="mt-1.5 truncate text-sm text-foreground">
                {node.is_ending ? "Es un final" : outgoing >= 2 ? `El espectador elige (${outgoing})` : outgoing === 1 ? "Sigue la historia" : <span className="text-muted-foreground">Sin conectar</span>}
              </dd>
            </div>
          )}
          <div className="min-w-0">
            <dt className={overline}>Localización</dt>
            <dd className="mt-1.5 flex min-w-0 items-center gap-2 text-sm text-foreground">
              {location?.image_url ? (
                // eslint-disable-next-line @next/next/no-img-element -- URLs externas del CDN
                <img src={location.image_url} alt="" className="size-6 shrink-0 rounded-md border border-border object-cover" />
              ) : (
                <MapPin className="size-4 shrink-0 text-muted-foreground" />
              )}
              <span className="truncate" title={location?.name}>
                {location ? location.name : <span className="text-muted-foreground">Sin localización</span>}
              </span>
            </dd>
          </div>
          <div className="min-w-0">
            <dt className={overline}>Duración</dt>
            <dd className="mt-1.5 text-sm tabular-nums text-foreground">
              {video?.duration ? formatSeconds(video.duration) : total ? formatSeconds(clipsSeconds) : "—"}
              {!video?.duration && total > 0 && <span className="ml-1 text-xs text-muted-foreground">(clips)</span>}
            </dd>
          </div>
          <div className="min-w-0">
            <dt className={overline}>Clips listos</dt>
            <dd className="mt-1.5">
              <div className="text-sm tabular-nums text-foreground">
                {ready}
                <span className="text-muted-foreground"> / {total}</span>
              </div>
              <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-muted" role="progressbar" aria-valuemin={0} aria-valuemax={total} aria-valuenow={ready}>
                <div className={`h-full rounded-full transition-all ${ready === total && total > 0 ? "bg-success" : "bg-primary"}`} style={{ width: `${total ? (ready / total) * 100 : 0}%` }} />
              </div>
            </dd>
          </div>
        </dl>

        {advanced && <EpisodeSettings node={node} />}
      </div>
    </section>
  );
}
