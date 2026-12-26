"use client";
/**
 * Detalle técnico del montaje (solo Avanzado): pistas de audio con su descripción exacta, cue, ganancia y
 * fundidos; edición de rótulos y subtítulos; ajustes de mezcla; avisos técnicos del último render.
 */
import { useEffect, useRef, useState } from "react";
import { TriangleAlert } from "lucide-react";
import type { EpisodeMontage, MontageSubtitle, MontageTitle, MusicKit, StoryNode } from "@/lib/types";
import { useStudio } from "@/lib/store";
import { cn } from "@/lib/utils";
import { Badge, Card, Segmented } from "@/components/ui/primitives";
import { EditableText } from "../fields";
import { AudioPill } from "./AudioPill";
import { clockRange, describeAmbience, describeMusic, describeNarration } from "./labels";
import { TRACKS, type TrackId } from "./tracks";

export type AdvancedTab = "audio" | "texts" | "mix" | "warnings";

function Label({ children, hidden }: { children: React.ReactNode; hidden?: boolean }) {
  return <div className={cn("mb-1 text-[11px] font-medium uppercase tracking-[0.14em] text-muted-foreground", hidden && "sr-only")}>{children}</div>;
}

const selectCls =
  "h-8 rounded-md border border-input bg-background px-2 text-xs text-foreground outline-none transition focus-visible:ring-2 focus-visible:ring-ring";

// ───────────────────────── Pistas de audio ─────────────────────────

function useFocusRow(selected: boolean) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (selected) ref.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [selected]);
  return ref;
}


interface AudioRowData {
  id: string;
  from: number;
  to: number;
  name: string;
  detail?: string | null;
  prompt: string;
  meta: string[];
  asset?: { url: string; duration_seconds: number; model?: string | null; cost_usd?: number | null } | null;
}

function AudioRow({ r, selected }: { r: AudioRowData; selected: boolean }) {
  const ref = useFocusRow(selected);
  return (
    <div ref={ref} className={cn("grid grid-cols-[88px_minmax(0,1fr)_minmax(200px,260px)] items-start gap-4 px-4 py-3", selected && "bg-primary/5")}>
      <span className="pt-0.5 font-mono text-xs tabular-nums text-muted-foreground">{clockRange(r.from, r.to)}</span>
      <div className="min-w-0 space-y-1">
        <div className="flex min-w-0 items-baseline gap-2">
          <span className="truncate text-sm font-medium text-foreground">{r.name}</span>
          {r.detail && <span className="truncate text-xs text-muted-foreground">{r.detail}</span>}
        </div>
        <p className="line-clamp-2 font-mono text-xs leading-relaxed text-muted-foreground" title={r.prompt}>
          {r.prompt}
        </p>
        {r.meta.length > 0 && (
          <div className="flex flex-wrap gap-1 pt-0.5">
            {r.meta.map((m) => (
              <Badge key={m} className="font-mono">
                {m}
              </Badge>
            ))}
          </div>
        )}
      </div>
      {r.asset?.url ? (
        <AudioPill src={r.asset.url} duration={r.asset.duration_seconds} size="sm" />
      ) : (
        <span className="pt-1.5 text-right text-xs text-warning">Sin audio · se genera al montar</span>
      )}
    </div>
  );
}

function AudioGroup({ track, rows, selectedId }: { track: TrackId; rows: AudioRowData[]; selectedId: string | null }) {
  if (!rows.length) return null;
  const st = TRACKS[track];
  const Icon = st.icon;
  const ready = rows.filter((r) => r.asset?.url).length;
  return (
    <div className="overflow-hidden rounded-lg border border-border">
      <div className="flex items-center gap-2 border-b border-border bg-surface-2/60 px-4 py-2">
        <span className={cn("h-3.5 w-1 rounded-full", st.dot)} />
        <Icon className="size-4 text-muted-foreground" />
        <span className="text-sm font-semibold">{st.label}</span>
        <span className="ml-auto text-xs tabular-nums text-muted-foreground">
          {ready}/{rows.length} con audio
        </span>
      </div>
      <div className="divide-y divide-border">
        {rows.map((r) => (
          <AudioRow key={r.id} r={r} selected={selectedId === r.id} />
        ))}
      </div>
    </div>
  );
}

function AudioTracks({
  node,
  montage,
  kit,
  clipNo,
  selectedId,
}: {
  node: StoryNode;
  montage: EpisodeMontage;
  kit: MusicKit | null | undefined;
  clipNo: Map<string, number>;
  selectedId: string | null;
}) {
  const fmt = (v: number | null | undefined, unit: string) => (v == null ? null : `${v > 0 ? "+" : ""}${v} ${unit}`);
  const assetMeta = (a?: { model?: string | null; cost_usd?: number | null } | null) =>
    [a?.model ?? null, a?.cost_usd != null ? `${a.cost_usd.toFixed(3)} $` : null].filter((x): x is string => !!x);
  const music: AudioRowData[] = montage.music.map((m) => {
    const d = describeMusic(m, node, kit);
    return {
      id: m.id,
      from: m.from,
      to: m.to,
      name: `${TRACKS.music.label} · ${d.name}`,
      detail: d.mood,
      prompt: m.prompt,
      meta: [
        `cue ${m.cue_id ?? "auto"}`,
        ...(m.scene_ids?.length ? [m.scene_ids.join(",")] : []),
        ...[fmt(m.gain_db, "dB"), m.fade_in != null ? `fade in ${m.fade_in} s` : null, m.fade_out != null ? `fade out ${m.fade_out} s` : null].filter((x): x is string => !!x),
        ...assetMeta(m.asset),
      ],
      asset: m.asset,
    };
  });
  const narration: AudioRowData[] = montage.narration.map((n) => ({
    id: n.id,
    from: n.from,
    to: n.to,
    name: `Voz · ${describeNarration(n)}`,
    prompt: n.text,
    meta: [`@${n.speaker}`, ...[fmt(n.gain_db, "dB")].filter((x): x is string => !!x), ...assetMeta(n.asset)],
    asset: n.asset,
  }));
  const ambience: AudioRowData[] = montage.ambience.map((a) => ({
    id: a.id,
    from: a.from,
    to: a.to,
    name: `${a.kind === "shot_sfx" ? "Efectos" : TRACKS.ambience.label} · ${describeAmbience(a, node, clipNo)}`,
    detail: a.source_text && a.kind !== "shot_sfx" ? a.source_text : null,
    prompt: a.prompt,
    meta: [
      a.kind ?? "bed",
      ...(a.dub_only ? ["solo doblaje"] : []),
      ...(a.scene_id ? [a.scene_id] : []),
      ...(a.hits?.length ? [`golpes ${a.hits.join(", ")} s`] : []),
      ...[fmt(a.gain_db, "dB")].filter((x): x is string => !!x),
      ...assetMeta(a.asset),
    ],
    asset: a.asset,
  }));
  if (!music.length && !narration.length && !ambience.length) return <p className="py-6 text-center text-sm text-muted-foreground">Este montaje no tiene pistas de audio.</p>;
  return (
    <div className="space-y-4">
      <AudioGroup track="music" rows={music} selectedId={selectedId} />
      <AudioGroup track="narration" rows={narration} selectedId={selectedId} />
      <AudioGroup track="ambience" rows={ambience} selectedId={selectedId} />
    </div>
  );
}

// ───────────────────────── Rótulos y subtítulos ─────────────────────────

function TimeField({ value, onSave }: { value: number; onSave: (v: number) => void }) {
  return <EditableText value={value.toString()} onSave={(v) => onSave(parseFloat(v) || 0)} mono className="h-8 text-xs tabular-nums" />;
}

function TitleRow({ title, selected, first, onSave }: { title: MontageTitle; selected: boolean; first: boolean; onSave: (t: Partial<MontageTitle>) => void }) {
  const ref = useFocusRow(selected);
  return (
    <div ref={ref} className={cn("grid grid-cols-[minmax(0,1fr)_72px_72px_auto] items-end gap-3 px-4 py-2.5", selected && "bg-primary/5")}>
      <div className="min-w-0">
        <Label hidden={!first}>Texto</Label>
        <EditableText value={title.text} onSave={(text) => onSave({ text })} placeholder="Texto del rótulo" className="h-8 text-sm" />
      </div>
      <div>
        <Label hidden={!first}>Desde (s)</Label>
        <TimeField value={title.from} onSave={(from) => onSave({ from })} />
      </div>
      <div>
        <Label hidden={!first}>Hasta (s)</Label>
        <TimeField value={title.to} onSave={(to) => onSave({ to })} />
      </div>
      <div className="flex gap-2">
        <select value={title.kind} onChange={(e) => onSave({ kind: e.target.value as MontageTitle["kind"] })} className={selectCls} aria-label="Tipo de rótulo">
          <option value="place_time">Lugar/época</option>
          <option value="title">Título</option>
          <option value="chapter">Capítulo</option>
          <option value="end">Fin</option>
        </select>
        <select
          value={title.position ?? "center"}
          onChange={(e) => onSave({ position: e.target.value as MontageTitle["position"] })}
          className={selectCls}
          aria-label="Posición"
        >
          <option value="top">Arriba</option>
          <option value="center">Centro</option>
          <option value="bottom">Abajo</option>
        </select>
      </div>
    </div>
  );
}

function SubtitleRow({
  sub,
  clip,
  selected,
  first,
  onSave,
}: {
  sub: MontageSubtitle;
  clip?: number;
  selected: boolean;
  first: boolean;
  onSave: (s: Partial<MontageSubtitle>) => void;
}) {
  const ref = useFocusRow(selected);
  return (
    <div ref={ref} className={cn("grid grid-cols-[140px_minmax(0,1fr)_72px_72px_56px] items-end gap-3 px-4 py-2.5", selected && "bg-primary/5")}>
      <div className="min-w-0">
        <Label hidden={!first}>Quién habla</Label>
        <EditableText value={sub.speaker ?? ""} onSave={(speaker) => onSave({ speaker })} placeholder="Nombre" className="h-8 text-sm" />
      </div>
      <div className="min-w-0">
        <Label hidden={!first}>Texto</Label>
        <EditableText value={sub.text} onSave={(text) => onSave({ text })} placeholder="Texto del subtítulo" className="h-8 text-sm" />
      </div>
      <div>
        <Label hidden={!first}>Desde (s)</Label>
        <TimeField value={sub.from} onSave={(from) => onSave({ from })} />
      </div>
      <div>
        <Label hidden={!first}>Hasta (s)</Label>
        <TimeField value={sub.to} onSave={(to) => onSave({ to })} />
      </div>
      <div>
        <Label hidden={!first}>Clip</Label>
        <div className="flex h-8 items-center px-2 text-xs tabular-nums text-muted-foreground">{clip ?? "—"}</div>
      </div>
    </div>
  );
}

function TextsPanel({ node, montage, selectedId, clipNo }: { node: StoryNode; montage: EpisodeMontage; selectedId: string | null; clipNo: Map<string, number> }) {
  const runTool = useStudio((s) => s.runTool);
  const saveTitle = (i: number, c: Partial<MontageTitle>) => {
    const titles = [...montage.titles];
    titles[i] = { ...titles[i], ...c };
    void runTool("update_montage", { node_id: node.id, titles });
  };
  const saveSub = (i: number, c: Partial<MontageSubtitle>) => {
    const subtitles = [...montage.subtitles];
    subtitles[i] = { ...subtitles[i], ...c };
    void runTool("update_montage", { node_id: node.id, subtitles });
  };
  const head = (track: TrackId, n: number) => {
    const st = TRACKS[track];
    const Icon = st.icon;
    return (
      <div className="flex items-center gap-2 border-b border-border bg-surface-2/60 px-4 py-2">
        <span className={cn("h-3.5 w-1 rounded-full", st.dot)} />
        <Icon className="size-4 text-muted-foreground" />
        <span className="text-sm font-semibold">{st.label}</span>
        <span className="ml-auto text-xs tabular-nums text-muted-foreground">{n}</span>
      </div>
    );
  };
  return (
    <div className="space-y-4">
      <div className="overflow-hidden rounded-lg border border-border">
        {head("titles", montage.titles.length)}
        {montage.titles.length ? (
          <div className="divide-y divide-border">
            {montage.titles.map((t, i) => (
              <TitleRow key={t.id} title={t} first={i === 0} selected={selectedId === t.id} onSave={(c) => saveTitle(i, c)} />
            ))}
          </div>
        ) : (
          <p className="px-4 py-4 text-sm text-muted-foreground">Sin rótulos.</p>
        )}
      </div>
      <div className="overflow-hidden rounded-lg border border-border">
        {head("subtitles", montage.subtitles.length)}
        {montage.subtitles.length ? (
          <div className="divide-y divide-border">
            {montage.subtitles.map((s, i) => (
              <SubtitleRow key={s.id} sub={s} first={i === 0} clip={s.shot_id ? clipNo.get(s.shot_id) : undefined} selected={selectedId === s.id} onSave={(c) => saveSub(i, c)} />
            ))}
          </div>
        ) : (
          <p className="px-4 py-4 text-sm text-muted-foreground">Sin subtítulos.</p>
        )}
      </div>
    </div>
  );
}

// ───────────────────────── Mezcla ─────────────────────────

function Toggle({ checked, onChange, label, hint }: { checked: boolean; onChange: (v: boolean) => void; label: string; hint: string }) {
  return (
    <label className="flex cursor-pointer items-start gap-3">
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        onClick={() => onChange(!checked)}
        className={cn(
          "relative mt-0.5 inline-flex h-5 w-9 shrink-0 items-center rounded-full border transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
          checked ? "border-primary bg-primary" : "border-input bg-muted",
        )}
      >
        <span className={cn("block size-3.5 rounded-full bg-foreground shadow transition", checked ? "translate-x-[18px]" : "translate-x-[2px]")} />
      </button>
      <span className="min-w-0">
        <span className="block text-sm text-foreground">{label}</span>
        <span className="block text-xs text-muted-foreground">{hint}</span>
      </span>
    </label>
  );
}

function LufsInput({ value, onCommit }: { value: number; onCommit: (v: number) => void }) {
  const [draft, setDraft] = useState(String(value));
  const commit = () => {
    const v = parseFloat(draft.replace(",", "."));
    if (Number.isFinite(v) && v !== value) onCommit(v);
    else setDraft(String(value));
  };
  return (
    <input
      type="number"
      step="0.1"
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
      className="h-9 w-24 rounded-lg border border-input bg-background px-3 text-sm tabular-nums text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring"
    />
  );
}

function MixPanel({ node, montage }: { node: StoryNode; montage: EpisodeMontage }) {
  const runTool = useStudio((s) => s.runTool);
  const lufs = montage.mix?.loudness_lufs ?? -14;
  return (
    <div className="grid gap-6 sm:grid-cols-2">
      <div className="space-y-4">
        <Toggle
          checked={montage.mix?.ducking ?? true}
          onChange={(v) => void runTool("update_montage", { node_id: node.id, mix: { ducking: v } })}
          label="Ducking"
          hint="Baja la música y el ambiente cuando alguien habla."
        />
        <Toggle
          checked={montage.mix?.burn_subtitles ?? false}
          onChange={(v) => void runTool("update_montage", { node_id: node.id, mix: { burn_subtitles: v } })}
          label="Dibujar los subtítulos en el vídeo (para redes)"
          hint="Por defecto van como pistas por idioma."
        />
      </div>
      <div>
        <Label>Sonoridad final (LUFS)</Label>
        <div className="flex items-center gap-2">
          {/* key: si cambia fuera (otra pestaña, el Director), el campo se reinicia con el valor nuevo. */}
          <LufsInput key={lufs} value={lufs} onCommit={(v) => void runTool("update_montage", { node_id: node.id, mix: { loudness_lufs: v } })} />
          <span className="text-xs text-muted-foreground">Por defecto −14 LUFS</span>
        </div>
      </div>
    </div>
  );
}

// ───────────────────────── Avisos técnicos ─────────────────────────

function WarningsPanel({ montage }: { montage: EpisodeMontage }) {
  const conflicts = montage.output?.voice_conflicts ?? [];
  const warnings = montage.output?.warnings ?? [];
  if (!montage.output) return <p className="py-6 text-center text-sm text-muted-foreground">Aún no hay ningún render.</p>;
  if (!conflicts.length && !warnings.length) return <p className="py-6 text-center text-sm text-muted-foreground">El último render no dejó avisos.</p>;
  const list = (title: string, items: string[], tone: "danger" | "warning") =>
    items.length > 0 && (
      <div>
        <Label>
          {title} · {items.length}
        </Label>
        <ul className="space-y-1.5">
          {items.map((w, i) => (
            <li key={i} className={cn("flex gap-2 rounded-md border px-3 py-2 text-xs leading-relaxed", tone === "danger" ? "border-danger/30 bg-danger/5" : "border-warning/30 bg-warning/5")}>
              <TriangleAlert className={cn("mt-0.5 size-3.5 shrink-0", tone === "danger" ? "text-danger" : "text-warning")} />
              <span className="min-w-0 break-words font-mono text-foreground/90">{w}</span>
            </li>
          ))}
        </ul>
      </div>
    );
  return (
    <div className="space-y-4">
      {list("Solapes de voz sin resolver", conflicts, "danger")}
      {list("Avisos del render", warnings, "warning")}
    </div>
  );
}

// ───────────────────────── Contenedor ─────────────────────────

export function AdvancedPanels({
  node,
  montage,
  kit,
  clipNo,
  tab,
  onTab,
  selectedId,
}: {
  node: StoryNode;
  montage: EpisodeMontage;
  kit: MusicKit | null | undefined;
  clipNo: Map<string, number>;
  tab: AdvancedTab;
  onTab: (t: AdvancedTab) => void;
  selectedId: string | null;
}) {
  const audioCount = montage.music.length + montage.narration.length + montage.ambience.length;
  const warnCount = (montage.output?.warnings?.length ?? 0) + (montage.output?.voice_conflicts?.length ?? 0);
  return (
    <Card className="p-4">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="text-sm font-semibold">Detalle técnico</div>
          <div className="text-xs text-muted-foreground">Pistas, textos, mezcla y avisos del último render.</div>
        </div>
        <Segmented
          size="sm"
          value={tab}
          onChange={onTab}
          items={[
            { id: "audio", label: "Pistas de audio", count: audioCount },
            { id: "texts", label: "Rótulos y subtítulos", count: montage.titles.length + montage.subtitles.length },
            { id: "mix", label: "Mezcla" },
            { id: "warnings", label: "Avisos técnicos", count: warnCount },
          ]}
        />
      </div>
      {tab === "audio" && <AudioTracks node={node} montage={montage} kit={kit} clipNo={clipNo} selectedId={selectedId} />}
      {tab === "texts" && <TextsPanel node={node} montage={montage} selectedId={selectedId} clipNo={clipNo} />}
      {tab === "mix" && <MixPanel node={node} montage={montage} />}
      {tab === "warnings" && <WarningsPanel montage={montage} />}
    </Card>
  );
}
