"use client";
/**
 * Vista del montaje de un episodio: línea de tiempo visual con edición inline, controles de mezcla
 * y botones para las tools del Director. Acción principal: «Montar episodio» (assemble_episode: montaje → audio
 * pendiente → render final); el resto (reconstruir, animático, render o audio sueltos) va en «Más opciones».
 */

import { useState } from "react";
import { isActiveJobStatus, type Job, type StoryNode, type MontageTitle, type MontageSubtitle, type AudioAsset } from "@/lib/types";
import { useStudio } from "@/lib/store";
import { Film, Play, FileText, MessageSquare, Mic, Volume2, Music, Settings, Sparkles, Check, X, ChevronDown, ChevronRight, Loader2 } from "lucide-react";
import { EditableText, Section, FieldLabel } from "./fields";
import { VideoPreview } from "./VideoPreview";

interface MontageViewProps {
  node: StoryNode;
}

/** Color y etiqueta de cada pista del timeline. */
const TRACK_STYLES = {
  clips: { color: "bg-rose-500/80", label: "Clips", icon: Film },
  titles: { color: "bg-sky-500/80", label: "Rótulos", icon: FileText },
  subtitles: { color: "bg-emerald-500/80", label: "Subtítulos", icon: MessageSquare },
  narration: { color: "bg-amber-500/80", label: "Narración", icon: Mic },
  ambience: { color: "bg-violet-500/80", label: "Ambiente", icon: Volume2 },
  music: { color: "bg-fuchsia-500/80", label: "Música", icon: Music },
};

/** Renderiza un item de la timeline (bloque proporcional a from/to). */
function TimelineItem({
  from,
  to,
  totalDuration,
  color,
  label,
  hasAsset,
  onClick,
}: {
  from: number;
  to: number;
  totalDuration: number;
  color: string;
  label: string;
  hasAsset?: boolean;
  onClick?: () => void;
}) {
  const left = (from / totalDuration) * 100;
  const width = ((to - from) / totalDuration) * 100;

  return (
    <div
      onClick={onClick}
      className={`absolute top-0 h-full rounded border border-border/40 ${color} ${onClick ? "cursor-pointer hover:brightness-110" : ""}`}
      style={{ left: `${left}%`, width: `${width}%` }}
      title={`${from.toFixed(1)}s - ${to.toFixed(1)}s · ${label}`}
    >
      <div className="flex h-full items-center justify-between gap-1 px-1 text-[8px] font-medium text-white">
        <span className="truncate">{label}</span>
        {hasAsset !== undefined && (
          <span className={hasAsset ? "text-emerald-200" : "text-red-200"}>
            {hasAsset ? "✓" : "✗"}
          </span>
        )}
      </div>
    </div>
  );
}

/** Pista del timeline: cabecera + bloques de items. */
function Track({
  label,
  icon: Icon,
  color,
  items,
  totalDuration,
}: {
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  color: string;
  items: { from: number; to: number; label: string; hasAsset?: boolean; onClick?: () => void }[];
  totalDuration: number;
}) {
  return (
    <div className="flex items-center gap-2">
      <div className="flex w-24 shrink-0 items-center gap-1.5 text-xs text-muted-foreground">
        <Icon className="size-3.5" />
        <span>{label}</span>
        <span className="ml-auto text-[10px]">({items.length})</span>
      </div>
      <div className="relative h-7 flex-1 rounded-md border border-border/40 bg-background/20">
        {items.map((item, i) => (
          <TimelineItem key={i} {...item} totalDuration={totalDuration} color={color} />
        ))}
      </div>
    </div>
  );
}

/** Editor inline de un rótulo (texto, from, to). */
function TitleEditor({ title, onSave }: { title: MontageTitle; onSave: (t: Partial<MontageTitle>) => void }) {
  return (
    <div className="space-y-2 rounded-lg border border-border bg-card/40 p-3">
      <div className="flex gap-2">
        <div className="flex-1">
          <FieldLabel>Texto</FieldLabel>
          <EditableText value={title.text} onSave={(text) => onSave({ text })} placeholder="Texto del rótulo" />
        </div>
        <div className="w-16">
          <FieldLabel>Desde</FieldLabel>
          <EditableText
            value={title.from.toString()}
            onSave={(v) => onSave({ from: parseFloat(v) || 0 })}
            mono
            className="text-xs"
          />
        </div>
        <div className="w-16">
          <FieldLabel>Hasta</FieldLabel>
          <EditableText
            value={title.to.toString()}
            onSave={(v) => onSave({ to: parseFloat(v) || 0 })}
            mono
            className="text-xs"
          />
        </div>
      </div>
      <div className="flex gap-2">
        <select
          value={title.kind}
          onChange={(e) => onSave({ kind: e.target.value as MontageTitle["kind"] })}
          className="rounded border border-border bg-background px-2 py-1 text-xs"
        >
          <option value="place_time">Lugar/época</option>
          <option value="title">Título</option>
          <option value="chapter">Capítulo</option>
          <option value="end">Fin</option>
        </select>
        <select
          value={title.position ?? "center"}
          onChange={(e) => onSave({ position: e.target.value as MontageTitle["position"] })}
          className="rounded border border-border bg-background px-2 py-1 text-xs"
        >
          <option value="top">Arriba</option>
          <option value="center">Centro</option>
          <option value="bottom">Abajo</option>
        </select>
      </div>
    </div>
  );
}

/** Editor inline de un subtítulo (texto, from, to). */
function SubtitleEditor({ subtitle, onSave }: { subtitle: MontageSubtitle; onSave: (s: Partial<MontageSubtitle>) => void }) {
  return (
    <div className="space-y-2 rounded-lg border border-border bg-card/40 p-3">
      <div className="flex gap-2">
        <div className="w-32 shrink-0">
          <FieldLabel>Hablante</FieldLabel>
          <EditableText value={subtitle.speaker ?? ""} onSave={(speaker) => onSave({ speaker })} placeholder="Nombre" />
        </div>
        <div className="flex-1">
          <FieldLabel>Texto</FieldLabel>
          <EditableText value={subtitle.text} onSave={(text) => onSave({ text })} placeholder="Texto del subtítulo" />
        </div>
        <div className="w-16">
          <FieldLabel>Desde</FieldLabel>
          <EditableText
            value={subtitle.from.toString()}
            onSave={(v) => onSave({ from: parseFloat(v) || 0 })}
            mono
            className="text-xs"
          />
        </div>
        <div className="w-16">
          <FieldLabel>Hasta</FieldLabel>
          <EditableText
            value={subtitle.to.toString()}
            onSave={(v) => onSave({ to: parseFloat(v) || 0 })}
            mono
            className="text-xs"
          />
        </div>
      </div>
    </div>
  );
}

/** Un tramo de audio del montaje con su reproductor (o «sin audio» si aún no se ha generado). */
function AudioRow({ from, to, text, asset }: { from: number; to: number; text: string; asset?: AudioAsset | null }) {
  return (
    <div className="flex items-center gap-3 rounded-md border border-border/40 bg-background/20 px-2 py-1.5">
      <span className="w-24 shrink-0 font-mono text-[10px] tabular-nums text-muted-foreground">
        {from.toFixed(1)}–{to.toFixed(1)} s
      </span>
      <span className="min-w-0 flex-1 truncate text-xs" title={text}>
        {text}
      </span>
      {asset?.url ? (
        <audio controls preload="metadata" src={asset.url} className="h-7 w-56 shrink-0" />
      ) : (
        <span className="w-56 shrink-0 text-right text-[11px] text-red-300">sin audio (se genera al montar)</span>
      )}
    </div>
  );
}

/** Una condición para montar: ✓ cumplida o ✗ con lo que falta (y su acción, si la hay). */
function Requirement({ ok, label, detail, action }: { ok: boolean; label: string; detail?: string; action?: React.ReactNode }) {
  return (
    <li className="flex items-center gap-2 text-sm">
      {ok ? <Check className="size-4 shrink-0 text-emerald-400" /> : <X className="size-4 shrink-0 text-red-400" />}
      <span className={ok ? "" : "text-red-200"}>{label}</span>
      {detail && <span className="text-xs text-muted-foreground">{detail}</span>}
      {action}
    </li>
  );
}

/**
 * «Montar episodio»: comprueba lo necesario (clips, kit musical aprobado) y lanza assemble_episode, que
 * monta, encarga el audio pendiente (pide el coste en el diálogo) y deja el render final encadenado.
 */
function AssemblePanel({ node }: { node: StoryNode }) {
  const graph = useStudio((s) => s.graph)!;
  const runTool = useStudio((s) => s.runTool);
  const setView = useStudio((s) => s.setView);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);

  const shots = graph.shots.filter((s) => s.node_id === node.id);
  const withClip = shots.filter((s) => s.clip_video_url).length;
  const kit = graph.series.music_spec;
  const montage = node.montage;
  const pendingAudio = montage ? [...montage.narration, ...montage.ambience, ...montage.music].filter((x) => !x.asset).length : null;
  const jobs = useStudio((s) => s.jobs);
  // Clips en cola, enviándose o generándose: montar ahora cogería el vídeo viejo (o ninguno).
  const shotNo = new Map([...shots].sort((a, b) => a.order_index - b.order_index).map((s, k) => [s.id, k + 1]));
  const generatingNums = Array.from(
    new Set(
      jobs
        .filter((j) => (j.kind === "video" || j.kind === "image") && !!j.shot_id && shotNo.has(j.shot_id) && isActiveJobStatus(j.status))
        .map((j) => shotNo.get(j.shot_id!)!),
    ),
  ).sort((a, b) => a - b);
  const clipsOk = shots.length > 0 && withClip === shots.length && generatingNums.length === 0;
  const kitOk = !!kit?.approved_at;
  const ready = clipsOk && kitOk;

  // Progreso del montaje en curso (o el último terminado): el render final y los audios de los que
  // depende. Lo mantiene al día el polling de jobs del store.
  const renders = jobs
    .filter((j) => j.node_id === node.id && j.kind === "merge" && (j.payload as { mode?: string } | null)?.mode === "final")
    .sort((a, b) => (b.created_at ?? "").localeCompare(a.created_at ?? ""));
  const render = renders[0];
  const renderActive = !!render && isActiveJobStatus(render.status);
  const deps = render ? (render.depends_on_job_ids ?? []).map((id) => jobs.find((j) => j.id === id)).filter((j): j is Job => !!j) : [];
  const depsDone = deps.filter((j) => j.status === "done").length;
  const depsFailed = deps.filter((j) => j.status === "failed" || j.status === "canceled").length;

  const assemble = async () => {
    setBusy(true);
    setNotice(null);
    const out = await runTool("assemble_episode", { node_id: node.id });
    setBusy(false);
    if (out.code === "cancelled") return;
    setNotice({ ok: out.status === "ok", text: out.message });
  };

  return (
    <div className="space-y-3">
      <ul className="space-y-1.5">
        <Requirement
          ok={clipsOk}
          label={generatingNums.length ? "Clips generándose" : "Clips generados"}
          detail={
            generatingNums.length
              ? `${generatingNums.length} en curso (${generatingNums.map((n) => `#${n}`).join(", ")}): espera a que terminen`
              : `${withClip}/${shots.length}`
          }
        />
        <Requirement
          ok={kitOk}
          label={!kit ? "Kit musical sin crear" : kitOk ? "Kit musical aprobado" : "Kit musical pendiente de aprobar"}
          action={
            !kitOk ? (
              <button onClick={() => setView("music")} className="text-xs text-primary underline-offset-2 hover:underline">
                {kit ? "Escuchar y aprobar" : "Ir a Música"}
              </button>
            ) : (
              <button onClick={() => setView("music")} className="text-xs text-muted-foreground underline-offset-2 hover:underline">
                ver kit
              </button>
            )
          }
        />
        {pendingAudio !== null && (
          <li className="flex items-center gap-2 text-sm text-muted-foreground">
            <Music className="size-4 shrink-0" />
            {pendingAudio === 0 ? "Todo el audio está generado" : `${pendingAudio} tramo(s) de audio por generar (de pago: verás el coste antes)`}
          </li>
        )}
      </ul>
      {render && (renderActive || render.status === "done" || render.status === "failed" || render.status === "canceled") && (
        <div
          className={`rounded-md border px-3 py-2 text-xs ${
            render.status === "failed" || render.status === "canceled" ? "border-red-500/40 bg-red-500/10 text-red-200" : "border-primary/30 bg-primary/5"
          }`}
        >
          {renderActive ? (
            <div className="flex items-center gap-2">
              <Loader2 className="size-3.5 shrink-0 animate-spin text-primary" />
              <span>
                {deps.length && depsDone + depsFailed < deps.length
                  ? `Generando el audio: ${depsDone} de ${deps.length} listos. El render final arranca solo al terminar.`
                  : render.status === "queued"
                    ? "Render final en cola…"
                    : "Renderizando el episodio final…"}
              </span>
            </div>
          ) : render.status === "done" ? (
            <div className="flex flex-wrap items-center gap-2">
              <Check className="size-3.5 shrink-0 text-emerald-500" />
              <span>Episodio final listo.</span>
              {render.result_url && (
                <a href={render.result_url} target="_blank" rel="noreferrer" className="text-primary underline underline-offset-2">
                  Abrir el vídeo
                </a>
              )}
            </div>
          ) : (
            <div>
              El último montaje no terminó: {render.error ?? "sin motivo"}
            </div>
          )}
        </div>
      )}
      <button
        onClick={assemble}
        disabled={!ready || busy || renderActive}
        className="flex items-center gap-2 rounded-lg bg-emerald-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
      >
        <Play className="h-4 w-4" />
        {busy ? "Preparando…" : renderActive ? "Montando…" : "Montar episodio"}
      </button>
      <p className="text-[11px] text-muted-foreground">
        Monta el episodio, genera el audio que falte (narración, ambiente y música; te pide confirmar el coste) y renderiza el
        episodio final cuando el audio esté listo.
      </p>
      {notice && (
        <p className={`whitespace-pre-line rounded-md border px-3 py-2 text-xs ${notice.ok ? "border-emerald-500/40 bg-emerald-500/10" : "border-red-500/40 bg-red-500/10 text-red-200"}`}>
          {notice.text}
        </p>
      )}
    </div>
  );
}

export function MontageView({ node }: MontageViewProps) {
  const graph = useStudio((s) => s.graph)!;
  const runTool = useStudio((s) => s.runTool);
  const askConfirm = useStudio((s) => s.askConfirm);

  const [moreOpen, setMoreOpen] = useState(false);
  const [editingTitles, setEditingTitles] = useState(false);
  const [editingSubtitles, setEditingSubtitles] = useState(false);

  const montage = node.montage;
  const shots = graph.shots.filter((s) => s.node_id === node.id).sort((a, b) => a.order_index - b.order_index);

  // Sin montaje: «Montar episodio» también lo construye.
  if (!montage) {
    return (
      <div className="rounded-lg border border-border/40 bg-card/30 p-6">
        <div className="mb-4 flex items-center gap-2">
          <Film className="h-5 w-5 text-muted-foreground" />
          <p className="text-sm text-muted-foreground">Este episodio no tiene montaje todavía.</p>
        </div>
        <AssemblePanel node={node} />
      </div>
    );
  }

  // Duración total del montaje (suma de clips tras recortes)
  const totalDuration = montage.clips.reduce((sum, c) => {
    const shot = shots.find((s) => s.id === c.shot_id);
    if (!shot) return sum;
    const clipDur = (c.out - c.in) / (c.speed ?? 1);
    return sum + clipDur;
  }, 0);

  // Items de cada pista para el timeline visual
  const clipItems = montage.clips.reduce<{ from: number; to: number; label: string; hasAsset: boolean }[]>((acc, c, i) => {
    const shot = shots.find((s) => s.id === c.shot_id);
    if (!shot) return acc;
    const clipDur = (c.out - c.in) / (c.speed ?? 1);
    const prevEnd = acc.length > 0 ? acc[acc.length - 1].to : 0;
    acc.push({
      from: prevEnd,
      to: prevEnd + clipDur,
      label: `Clip ${i + 1}`,
      hasAsset: !!shot.clip_video_url,
    });
    return acc;
  }, []);

  const titleItems = montage.titles.map((t) => ({
    from: t.from,
    to: t.to,
    label: t.text.substring(0, 20),
    onClick: () => setEditingTitles(true),
  }));

  const subtitleItems = montage.subtitles.map((s) => ({
    from: s.from,
    to: s.to,
    label: `${s.speaker ?? "?"}: ${s.text.substring(0, 15)}`,
    onClick: () => setEditingSubtitles(true),
  }));

  const narrationItems = montage.narration.map((n) => ({
    from: n.from,
    to: n.to,
    label: n.text.substring(0, 20),
    hasAsset: !!n.asset,
  }));

  const ambienceItems = montage.ambience.map((a) => ({
    from: a.from,
    to: a.to,
    label: a.prompt.substring(0, 20),
    hasAsset: !!a.asset,
  }));

  const musicItems = montage.music.map((m) => ({
    from: m.from,
    to: m.to,
    label: m.prompt.substring(0, 20),
    hasAsset: !!m.asset,
  }));

  // Guardar cambios de un rótulo
  const saveTitleChanges = async (index: number, changes: Partial<MontageTitle>) => {
    const updated = [...montage.titles];
    updated[index] = { ...updated[index], ...changes };
    await runTool("update_montage", { node_id: node.id, titles: updated });
  };

  // Guardar cambios de un subtítulo
  const saveSubtitleChanges = async (index: number, changes: Partial<MontageSubtitle>) => {
    const updated = [...montage.subtitles];
    updated[index] = { ...updated[index], ...changes };
    await runTool("update_montage", { node_id: node.id, subtitles: updated });
  };

  // Reconstruir montaje
  const rebuild = async () => {
    const ok = await askConfirm({
      title: "Reconstruir montaje",
      message: "¿Reconstruir el montaje desde el guion? Se conservan recortes, velocidades y audios ya generados; se pierden los rótulos y subtítulos editados a mano.",
      confirmLabel: "Reconstruir",
    });
    if (!ok) return;
    await runTool("build_montage", { node_id: node.id, rebuild: true });
  };

  return (
    <div className="space-y-4">
      {/* Timeline visual */}
      <Section
        icon={Film}
        title="Línea de tiempo"
        summary={<span className="text-xs font-semibold tabular-nums text-primary">{totalDuration.toFixed(1)} s</span>}
        accent="border-l-primary"
        iconClass="text-primary"
        collapsible
      >
        <div className="space-y-1.5">
          <Track label="Clips" icon={TRACK_STYLES.clips.icon} color={TRACK_STYLES.clips.color} items={clipItems} totalDuration={totalDuration} />
          <Track label="Rótulos" icon={TRACK_STYLES.titles.icon} color={TRACK_STYLES.titles.color} items={titleItems} totalDuration={totalDuration} />
          <Track label="Subtítulos" icon={TRACK_STYLES.subtitles.icon} color={TRACK_STYLES.subtitles.color} items={subtitleItems} totalDuration={totalDuration} />
          <Track label="Narración" icon={TRACK_STYLES.narration.icon} color={TRACK_STYLES.narration.color} items={narrationItems} totalDuration={totalDuration} />
          <Track label="Ambiente" icon={TRACK_STYLES.ambience.icon} color={TRACK_STYLES.ambience.color} items={ambienceItems} totalDuration={totalDuration} />
          <Track label="Música" icon={TRACK_STYLES.music.icon} color={TRACK_STYLES.music.color} items={musicItems} totalDuration={totalDuration} />
        </div>

        {/* Escala de tiempo */}
        <div className="relative ml-24 mt-2 h-6 border-t border-border/40">
          {Array.from({ length: Math.ceil(totalDuration / 5) + 1 }, (_, i) => i * 5).map((sec) => (
            <div
              key={sec}
              className="absolute top-0 text-[9px] text-muted-foreground"
              style={{ left: `${(sec / totalDuration) * 100}%` }}
            >
              <div className="h-1.5 w-px bg-border/60" />
              <span className="-translate-x-1/2 transform">{sec}s</span>
            </div>
          ))}
        </div>
      </Section>

      {/* Pistas de audio: escuchar cada tramo de narración, ambiente y música */}
      {(montage.narration.length > 0 || montage.ambience.length > 0 || montage.music.length > 0) && (
        <Section
          icon={Music}
          title="Pistas de audio"
          count={montage.narration.length + montage.ambience.length + montage.music.length}
          accent="border-l-fuchsia-500"
          iconClass="text-fuchsia-400"
          collapsible
        >
          <div className="space-y-3">
            {([
              ["Música", Music, montage.music.map((m) => ({ id: m.id, from: m.from, to: m.to, text: m.prompt, asset: m.asset }))],
              ["Narración", Mic, montage.narration.map((n) => ({ id: n.id, from: n.from, to: n.to, text: n.text, asset: n.asset }))],
              ["Ambiente", Volume2, montage.ambience.map((a) => ({ id: a.id, from: a.from, to: a.to, text: a.prompt, asset: a.asset }))],
            ] as const).map(([label, Icon, rows]) =>
              rows.length ? (
                <div key={label} className="space-y-1">
                  <div className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                    <Icon className="size-3.5" />
                    {label} ({rows.filter((r) => r.asset?.url).length}/{rows.length})
                  </div>
                  {rows.map((r) => (
                    <AudioRow key={r.id} from={r.from} to={r.to} text={r.text} asset={r.asset} />
                  ))}
                </div>
              ) : null,
            )}
          </div>
        </Section>
      )}

      {/* Editor de rótulos */}
      {editingTitles && montage.titles.length > 0 && (
        <Section
          icon={FileText}
          title="Editar rótulos"
          count={montage.titles.length}
          accent="border-l-sky-500"
          iconClass="text-sky-400"
          collapsible
          action={
            <button
              onClick={() => setEditingTitles(false)}
              className="text-xs text-muted-foreground hover:text-foreground"
            >
              Cerrar
            </button>
          }
        >
          <div className="space-y-2">
            {montage.titles.map((title, i) => (
              <TitleEditor key={title.id} title={title} onSave={(changes) => void saveTitleChanges(i, changes)} />
            ))}
          </div>
        </Section>
      )}

      {/* Editor de subtítulos */}
      {editingSubtitles && montage.subtitles.length > 0 && (
        <Section
          icon={MessageSquare}
          title="Editar subtítulos"
          count={montage.subtitles.length}
          accent="border-l-emerald-500"
          iconClass="text-emerald-400"
          collapsible
          action={
            <button
              onClick={() => setEditingSubtitles(false)}
              className="text-xs text-muted-foreground hover:text-foreground"
            >
              Cerrar
            </button>
          }
        >
          <div className="space-y-2">
            {montage.subtitles.map((subtitle, i) => (
              <SubtitleEditor key={subtitle.id} subtitle={subtitle} onSave={(changes) => void saveSubtitleChanges(i, changes)} />
            ))}
          </div>
        </Section>
      )}

      {/* Ajustes de mezcla */}
      <Section
        icon={Settings}
        title="Ajustes de mezcla"
        accent="border-l-violet-500"
        iconClass="text-violet-400"
        collapsible
        defaultCollapsed
      >
        <div className="space-y-3">
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={montage.mix?.ducking ?? true}
              onChange={(e) => void runTool("update_montage", { node_id: node.id, mix: { ducking: e.target.checked } })}
              className="rounded border-border"
            />
            <span className="text-sm">Ducking (bajar música bajo la voz)</span>
          </label>

          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={montage.mix?.burn_subtitles ?? true}
              onChange={(e) => void runTool("update_montage", { node_id: node.id, mix: { burn_subtitles: e.target.checked } })}
              className="rounded border-border"
            />
            <span className="text-sm">Quemar subtítulos en la imagen</span>
          </label>

          <div>
            <FieldLabel>Sonoridad final (LUFS)</FieldLabel>
            <input
              type="number"
              value={montage.mix?.loudness_lufs ?? -14}
              onChange={(e) => void runTool("update_montage", { node_id: node.id, mix: { loudness_lufs: parseFloat(e.target.value) } })}
              className="w-24 rounded border border-border bg-background px-2 py-1 text-sm"
              step="0.1"
            />
            <span className="ml-2 text-xs text-muted-foreground">(por defecto −14 LUFS)</span>
          </div>
        </div>
      </Section>

      {/* Acciones */}
      <Section
        icon={Sparkles}
        title="Montar episodio"
        accent="border-l-emerald-500"
        iconClass="text-emerald-400"
        collapsible
      >
        <AssemblePanel node={node} />

        <button
          onClick={() => setMoreOpen((v) => !v)}
          className="mt-4 flex items-center gap-1 text-xs font-medium text-muted-foreground hover:text-foreground"
        >
          {moreOpen ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}
          Más opciones
        </button>
        {moreOpen && (
          <div className="mt-2 space-y-2">
            <div className="flex flex-wrap gap-2">
              <button
                onClick={async () => await runTool("render_montage", { node_id: node.id, mode: "animatic" })}
                className="flex items-center gap-2 rounded-lg border border-border bg-card px-3 py-1.5 text-xs font-medium hover:bg-accent"
              >
                <Play className="h-3.5 w-3.5" />
                Render animático
              </button>
              <button
                onClick={async () => await runTool("render_montage", { node_id: node.id, mode: "final" })}
                className="flex items-center gap-2 rounded-lg border border-border bg-card px-3 py-1.5 text-xs font-medium hover:bg-accent"
              >
                <Play className="h-3.5 w-3.5" />
                Solo render final
              </button>
              {(montage.narration.length > 0 || montage.ambience.length > 0 || montage.music.length > 0) && (
                <button
                  onClick={async () => await runTool("generate_montage_audio", { node_id: node.id })}
                  className="flex items-center gap-2 rounded-lg border border-border bg-card px-3 py-1.5 text-xs font-medium hover:bg-accent"
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  Solo generar audio
                </button>
              )}
              <button
                onClick={rebuild}
                className="rounded-lg border border-border bg-card px-3 py-1.5 text-xs font-medium hover:bg-accent"
              >
                Reconstruir desde cero
              </button>
            </div>
            <p className="text-[11px] text-muted-foreground">
              <strong>Render animático:</strong> borrador sin clips (fotograma o cartón de cada plano) con el audio montado, para juzgar
              el ritmo antes de generar los clips (gratis). <strong>Solo render final:</strong> renderiza tal cual, sin generar el audio
              que falte. <strong>Reconstruir:</strong> rehace la línea de tiempo desde el guion (conserva recortes y audios; se pierden
              rótulos y subtítulos editados a mano).
            </p>
          </div>
        )}
      </Section>

      {/* Reproductor del output */}
      {montage.output && (
        <Section
          icon={Play}
          title={`Último render (${montage.output.mode === "animatic" ? "animático" : "final"})`}
          accent="border-l-primary"
          iconClass="text-primary"
          collapsible
        >
          <VideoPreview
            src={montage.output.url}
            title={`${node.code} · ${node.title || "Montaje"}`}
            className="mx-auto aspect-[9/16] w-full max-w-xs"
          />
          <p className="mt-2 text-center text-xs text-muted-foreground">
            Duración: {montage.output.duration_seconds.toFixed(1)}s · {new Date(montage.output.built_at).toLocaleString()}
          </p>
          {[...(montage.output.voice_conflicts ?? []), ...(montage.output.warnings ?? [])].length > 0 && (
            <ul className="mt-3 space-y-1 rounded-md border border-amber-500/40 bg-amber-500/5 p-2 text-[11px] text-amber-200">
              {(montage.output.voice_conflicts ?? []).map((w, i) => (
                <li key={`c${i}`}>⚠️ {w}</li>
              ))}
              {(montage.output.warnings ?? []).map((w, i) => (
                <li key={`w${i}`}>• {w}</li>
              ))}
            </ul>
          )}
        </Section>
      )}
    </div>
  );
}
