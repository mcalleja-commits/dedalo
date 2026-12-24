"use client";
/**
 * Montaje del episodio. Arriba, el resultado: el último vídeo montado, grande, con su duración y fecha,
 * y la acción principal «Montar episodio» / «Volver a montar» (assemble_episode: montaje → sonido
 * pendiente → vídeo final; el coste se confirma en el diálogo de la tool). Debajo, la línea de tiempo
 * (solo lectura, con cabezal sincronizado con el vídeo) y los avisos del último montaje en castellano.
 *
 * Sencillo: clips, voces y música con nombres humanos; avisos técnicos ocultos.
 * Avanzado: las seis pistas, edición de rótulos y subtítulos, pistas de audio con su descripción exacta,
 * ajustes de mezcla, avisos crudos del render y acciones sueltas (animático, render, audio, reconstruir).
 */
import { useEffect, useRef, useState } from "react";
import { Clapperboard, Film, MessageSquarePlus, TriangleAlert } from "lucide-react";
import { isActiveJobStatus, type EpisodeMontage, type StoryNode } from "@/lib/types";
import { useStudio } from "@/lib/store";
import { useAdvanced } from "@/lib/ui-mode";
import { formatSeconds } from "@/lib/ui-copy";
import { Button } from "@/components/ui/button";
import { Badge, Card, StatusDot } from "@/components/ui/primitives";
import { AssemblePanel } from "./montage/AssemblePanel";
import { AdvancedPanels, type AdvancedTab } from "./montage/AdvancedPanels";
import { Timeline, type TimelineBlock, type TimelineLane } from "./montage/Timeline";
import { clock, clockRange, describeAmbience, describeMusic, describeNarration, episodeLabel, humanDate, humanWarnings, speakerName } from "./montage/labels";

interface MontageViewProps {
  node: StoryNode;
  /**
   * Enseña el vídeo del último montaje junto a la acción (por defecto, sí). Ponlo a false si la página ya
   * lo muestra arriba: la línea de tiempo se queda sin cabezal y la acción ocupa todo el ancho.
   */
  showPlayer?: boolean;
}

/** Sincroniza el cabezal con el vídeo (fluido mientras reproduce). */
function usePlayhead(video: React.RefObject<HTMLVideoElement | null>, src: string | undefined) {
  const [time, setTime] = useState(0);
  const [playing, setPlaying] = useState(false);
  useEffect(() => {
    const v = video.current;
    if (!v) return;
    let raf = 0;
    const tick = () => {
      setTime(v.currentTime);
      if (!v.paused) raf = requestAnimationFrame(tick);
    };
    const onPlay = () => {
      setPlaying(true);
      raf = requestAnimationFrame(tick);
    };
    const onPause = () => {
      setPlaying(false);
      cancelAnimationFrame(raf);
      setTime(v.currentTime);
    };
    const onSeek = () => setTime(v.currentTime);
    v.addEventListener("play", onPlay);
    v.addEventListener("pause", onPause);
    v.addEventListener("seeking", onSeek);
    v.addEventListener("seeked", onSeek);
    v.addEventListener("timeupdate", onSeek);
    return () => {
      cancelAnimationFrame(raf);
      v.removeEventListener("play", onPlay);
      v.removeEventListener("pause", onPause);
      v.removeEventListener("seeking", onSeek);
      v.removeEventListener("seeked", onSeek);
      v.removeEventListener("timeupdate", onSeek);
    };
  }, [video, src]);
  return { time, playing };
}

function montageDuration(m: EpisodeMontage): number {
  const clips = m.clips.reduce((sum, c) => sum + (c.out - c.in) / (c.speed || 1), 0);
  const items = [...m.titles, ...m.subtitles, ...m.narration, ...m.ambience, ...m.music].reduce((mx, x) => Math.max(mx, x.to), 0);
  return Math.max(clips, items, m.output?.duration_seconds ?? 0);
}

export function MontageView({ node, showPlayer = true }: MontageViewProps) {
  const advanced = useAdvanced();
  const graph = useStudio((s) => s.graph)!;
  const jobs = useStudio((s) => s.jobs);
  const setComposerDraft = useStudio((s) => s.setComposerDraft);
  const videoRef = useRef<HTMLVideoElement>(null);
  const [focusClip, setFocusClip] = useState<number | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [tab, setTab] = useState<AdvancedTab>("audio");

  const montage = node.montage ?? null;
  const output = montage?.output ?? null;
  const kit = graph.series.music_spec;
  const { time } = usePlayhead(videoRef, output?.url);
  const episode = episodeLabel(node.code);

  const shots = graph.shots.filter((s) => s.node_id === node.id).sort((a, b) => a.order_index - b.order_index);
  const shotById = new Map(shots.map((s) => [s.id, s]));
  // Numeración de los clips = orden en el montaje (la de los avisos del render).
  const clipNo = new Map<string, number>((montage?.clips ?? shots.map((s) => ({ shot_id: s.id }))).map((c, i) => [c.shot_id, i + 1]));

  const renderActive = jobs.some(
    (j) => j.node_id === node.id && j.kind === "merge" && (j.payload as { mode?: string } | null)?.mode === "final" && isActiveJobStatus(j.status),
  );
  const stale = !!montage && !!output && new Date(montage.updated_at).getTime() - new Date(output.built_at).getTime() > 5000;
  const human = humanWarnings(output, episode);
  const flaggedClips = new Set(human.items.map((w) => w.clip).filter((n): n is number => n != null));

  // ── Pistas ──
  const lanes: TimelineLane[] = [];
  let clipStarts: number[] = [];
  let duration = 0;
  if (montage) {
    duration = montageDuration(montage);
    let acc = 0;
    clipStarts = [];
    const clipBlocks: TimelineBlock[] = montage.clips.map((c, i) => {
      const shot = shotById.get(c.shot_id);
      const len = (c.out - c.in) / (c.speed || 1);
      const from = acc;
      acc += len;
      clipStarts.push(from);
      const n = i + 1;
      return {
        id: `${c.shot_id}-${i}`,
        from,
        to: acc,
        num: n,
        label: `Clip ${n}`,
        thumb: shot?.start_frame_url || shot?.last_frame_url || null,
        missing: !shot?.clip_video_url,
        flagged: flaggedClips.has(n),
        selected: focusClip === n,
        tooltip:
          `Clip ${n} · ${clockRange(from, acc)}` +
          (advanced ? ` · in ${c.in} s, out ${c.out} s, ×${c.speed ?? 1}${c.gain_db ? `, ${c.gain_db} dB` : ""}` : "") +
          (!shot?.clip_video_url ? " · sin generar" : ""),
      };
    });
    lanes.push({ track: "clips", blocks: clipBlocks, showCount: advanced });

    const musicBlocks: TimelineBlock[] = montage.music.map((m) => {
      const d = describeMusic(m, node, kit);
      return {
        id: m.id,
        from: m.from,
        to: m.to,
        label: d.name,
        missing: advanced && !m.asset,
        tooltip: `Música · ${d.name}${d.mood ? ` — ${d.mood}` : ""} · ${clockRange(m.from, m.to)}${advanced ? `\ncue ${m.cue_id ?? "auto"}${m.asset ? "" : " · sin audio"}\n${m.prompt}` : ""}`,
        selected: selectedId === m.id,
        onSelect: advanced
          ? () => {
              setTab("audio");
              setSelectedId(m.id);
            }
          : undefined,
      };
    });
    const ambienceBlocks: TimelineBlock[] = montage.ambience.map((a) => {
      const name = describeAmbience(a, node, clipNo);
      return {
        id: a.id,
        from: a.from,
        to: a.to,
        label: name,
        missing: !a.asset,
        tooltip: `${a.kind === "shot_sfx" ? "Efectos" : "Ambiente"} · ${name} · ${clockRange(a.from, a.to)}${a.asset ? "" : " · sin audio"}\n${a.prompt}`,
        selected: selectedId === a.id,
        onSelect: () => {
          setTab("audio");
          setSelectedId(a.id);
        },
      };
    });

    if (advanced) {
      const titleBlocks: TimelineBlock[] = montage.titles.map((t) => ({
        id: t.id,
        from: t.from,
        to: t.to,
        label: t.text,
        tooltip: `Rótulo · ${t.text} · ${clockRange(t.from, t.to)} · ${t.kind}, ${t.position ?? "center"}`,
        selected: selectedId === t.id,
        onSelect: () => {
          setTab("texts");
          setSelectedId(t.id);
        },
      }));
      const subBlocks: TimelineBlock[] = montage.subtitles.map((s) => ({
        id: s.id,
        from: s.from,
        to: s.to,
        label: `${speakerName(s.speaker)}: ${s.text}`,
        tooltip: `${speakerName(s.speaker, true)} · «${s.text}» · ${clockRange(s.from, s.to)}${s.shot_id ? ` · clip ${clipNo.get(s.shot_id) ?? "?"}` : ""}`,
        selected: selectedId === s.id,
        onSelect: () => {
          setTab("texts");
          setSelectedId(s.id);
        },
      }));
      const narrBlocks: TimelineBlock[] = montage.narration.map((n) => ({
        id: n.id,
        from: n.from,
        to: n.to,
        label: n.text,
        missing: !n.asset,
        tooltip: `${describeNarration(n)} · «${n.text}» · ${clockRange(n.from, n.to)}${n.asset ? "" : " · sin audio"}`,
        selected: selectedId === n.id,
        onSelect: () => {
          setTab("audio");
          setSelectedId(n.id);
        },
      }));
      lanes.push(
        { track: "titles", blocks: titleBlocks, showCount: true, emptyText: "Sin rótulos" },
        { track: "subtitles", blocks: subBlocks, showCount: true, emptyText: "Sin subtítulos" },
        { track: "narration", blocks: narrBlocks, showCount: true, emptyText: "Sin narración" },
        { track: "ambience", blocks: ambienceBlocks, showCount: true, emptyText: "Sin ambiente" },
        { track: "music", blocks: musicBlocks, showCount: true, emptyText: "Sin música" },
      );
    } else {
      // Sencillo: quién habla (subtítulos + narrador) y la música.
      const voices: TimelineBlock[] = [
        ...montage.subtitles.map((s) => ({
          id: s.id,
          from: s.from,
          to: s.to,
          label: speakerName(s.speaker),
          tooltip: `${speakerName(s.speaker, true)} · «${s.text}» · ${clockRange(s.from, s.to)}`,
        })),
        ...montage.narration.map((n) => ({
          id: n.id,
          from: n.from,
          to: n.to,
          label: describeNarration(n),
          tooltip: `${describeNarration(n)} · «${n.text}» · ${clockRange(n.from, n.to)}`,
        })),
      ];
      if (voices.length) lanes.push({ track: "voices", blocks: voices });
      if (musicBlocks.length) lanes.push({ track: "music", blocks: musicBlocks });
    }
  }

  const seek = (t: number) => {
    const v = videoRef.current;
    if (!v) return;
    v.currentTime = Math.min(t, Number.isFinite(v.duration) ? v.duration : t);
  };
  const goToClip = (n: number) => {
    setFocusClip(n);
    if (clipStarts[n - 1] != null) seek(clipStarts[n - 1] + 0.05);
  };

  // Portada del reproductor: el primer clip (el primer fotograma del vídeo suele ser negro).
  const firstShot = montage?.clips[0] ? shotById.get(montage.clips[0].shot_id) : shots[0];
  const poster = firstShot?.start_frame_url || firstShot?.last_frame_url || undefined;

  // Sin vídeo ni montaje en marcha, el hueco vacío del reproductor no aporta: la acción ocupa todo el ancho.
  const withPlayer = showPlayer && (!!output || renderActive);

  const title = !output ? "Aún sin montar" : output.mode === "animatic" ? "Borrador sin clips" : "Episodio montado";

  return (
    <div className="@container space-y-6">
      {/* ── Resultado + acción ── */}
      <div className={withPlayer ? "grid gap-6 @[46rem]:grid-cols-[minmax(240px,300px)_minmax(0,1fr)]" : ""}>
        {withPlayer && (
          <div className="mx-auto w-full max-w-[300px] @[46rem]:mx-0">
            <div className="relative aspect-[9/16] w-full overflow-hidden rounded-xl border border-border bg-surface-2">
              {output ? (
                <video
                  key={output.url}
                  ref={videoRef}
                  src={output.url}
                  poster={poster}
                  controls
                  playsInline
                  preload="metadata"
                  className="absolute inset-0 size-full bg-background object-contain"
                />
              ) : (
                <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 px-6 text-center">
                  <div className="flex size-11 items-center justify-center rounded-full bg-muted/60 text-muted-foreground">
                    {renderActive ? <StatusDot tone="primary" pulse /> : <Film className="size-5" />}
                  </div>
                  <div className="text-sm font-semibold text-foreground">{renderActive ? "Montando el episodio…" : "Aún no hay vídeo"}</div>
                  <p className="text-xs text-muted-foreground">Cuando montes el episodio, aquí verás el vídeo final.</p>
                </div>
              )}
            </div>
          </div>
        )}

        <div className="min-w-0 space-y-6">
          <div>
            <div className="text-[11px] font-medium uppercase tracking-[0.14em] text-muted-foreground">Vídeo del episodio</div>
            <div className="mt-1 flex flex-wrap items-center gap-2">
              <h2 className="text-base font-semibold text-foreground">{title}</h2>
              {output && renderActive && <Badge tone="primary">Montando una versión nueva</Badge>}
              {stale && !renderActive && <Badge tone="warning">Hay cambios sin montar</Badge>}
            </div>
            {output && (
              <p className="mt-1 text-sm text-muted-foreground">
                <span className="tabular-nums text-foreground/90">{formatSeconds(output.duration_seconds)}</span>
                <span className="mx-1.5 text-muted-foreground/50">·</span>
                Montado {humanDate(output.built_at)}
              </p>
            )}
            {advanced && output && (
              <p className="mt-1 break-all font-mono text-[11px] text-muted-foreground">
                {output.mode} · {output.duration_seconds.toFixed(1)} s · {output.built_at} ·{" "}
                <a href={output.url} target="_blank" rel="noreferrer" className="text-primary underline-offset-2 hover:underline">
                  abrir el archivo
                </a>
              </p>
            )}
          </div>

          <AssemblePanel node={node} />

          {output && (
            <div className="space-y-2">
              {human.items.length > 0 ? (
                <>
                  <div className="flex items-center gap-2">
                    <TriangleAlert className="size-4 text-warning" />
                    <span className="text-sm font-semibold">Revisa antes de publicar</span>
                    <span className="text-xs tabular-nums text-muted-foreground">{human.items.length}</span>
                  </div>
                  <ul className="divide-y divide-border overflow-hidden rounded-lg border border-warning/25 bg-warning/5">
                    {human.items.map((w) => (
                      <li key={w.text} className="flex flex-wrap items-center gap-x-3 gap-y-1.5 px-3 py-2.5">
                        <div className="min-w-0 flex-1">
                          <div className="text-sm text-foreground">{w.text}</div>
                          {w.hint && <div className="text-xs text-muted-foreground">{w.hint}</div>}
                        </div>
                        <div className="flex shrink-0 items-center gap-1">
                          {w.clip != null && clipStarts[w.clip - 1] != null && (
                            <Button variant="ghost" size="sm" onClick={() => goToClip(w.clip!)}>
                              <Clapperboard /> Ver clip {w.clip}
                            </Button>
                          )}
                          {w.ask && (
                            <Button variant="ghost" size="sm" onClick={() => setComposerDraft(w.ask!)} title="Escribe la petición en el chat del Director">
                              <MessageSquarePlus /> Pedírselo al Director
                            </Button>
                          )}
                        </div>
                      </li>
                    ))}
                  </ul>
                </>
              ) : (
                <StatusDot tone="success" label="Todo en orden en el último montaje." />
              )}
            </div>
          )}
        </div>
      </div>

      {/* ── Línea de tiempo ── */}
      <Card className="p-4">
        <div className="mb-3 flex items-center gap-3">
          <div className="text-sm font-semibold">Línea de tiempo</div>
          {montage && (
            <span className="text-xs text-muted-foreground">
              {montage.clips.length} clips
              {!advanced && montage.music.length > 0 && ` · ${montage.music.length} tramos de música`}
            </span>
          )}
          {montage && (
            <span className="ml-auto text-xs tabular-nums text-muted-foreground">
              {output && showPlayer ? <span className="text-foreground">{clock(time)}</span> : null}
              {output && showPlayer ? " / " : ""}
              {clock(Math.round(duration))}
            </span>
          )}
        </div>
        {montage ? (
          <Timeline lanes={lanes} duration={duration} time={output && showPlayer ? time : null} onSeek={output && showPlayer ? seek : undefined} />
        ) : (
          <div className="flex flex-col items-center justify-center rounded-lg border border-dashed border-border px-6 py-8 text-center">
            <Film className="mb-2 size-5 text-muted-foreground" />
            <div className="text-sm font-medium text-foreground">La línea de tiempo aparece al montar</div>
            <p className="mt-1 max-w-sm text-xs text-muted-foreground">
              {shots.length ? `Colocará los ${shots.length} clips, las voces, la música y los rótulos en orden.` : "Primero hacen falta los clips del episodio."}
            </p>
          </div>
        )}
      </Card>

      {advanced && montage && (
        <AdvancedPanels node={node} montage={montage} kit={kit} clipNo={clipNo} tab={tab} onTab={setTab} selectedId={selectedId} />
      )}
    </div>
  );
}

