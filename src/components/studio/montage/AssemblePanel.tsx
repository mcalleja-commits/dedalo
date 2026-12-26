"use client";
/**
 * «Montar episodio»: comprueba lo necesario (clips, música de la serie aprobada), enseña el progreso del
 * montaje en curso y lanza assemble_episode, que monta, encarga el sonido pendiente (pide el coste en el
 * diálogo de la tool) y deja el vídeo final encadenado. En Avanzado, además, las acciones sueltas.
 */
import { useState } from "react";
import { Check, CircleAlert, Clapperboard, Loader2, Music, RotateCcw, Sparkles, Wand2 } from "lucide-react";
import { isActiveJobStatus, type Job, type StoryNode } from "@/lib/types";
import { useStudio } from "@/lib/store";
import { useAdvanced } from "@/lib/ui-mode";
import { formatUsd } from "@/lib/ui-copy";
import { estimateMontageAudioCost } from "@/lib/music/prompts";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { StatusDot } from "@/components/ui/primitives";

function Requirement({ ok, label, detail, action, neutral }: { ok: boolean; label: string; detail?: string; action?: React.ReactNode; neutral?: boolean }) {
  return (
    <li className="flex min-h-7 items-center gap-2.5 text-sm">
      <span
        className={cn(
          "flex size-5 shrink-0 items-center justify-center rounded-full [&_svg]:size-3",
          neutral ? "bg-muted text-muted-foreground" : ok ? "bg-success/15 text-success" : "bg-warning/15 text-warning",
        )}
      >
        {neutral ? <Music /> : ok ? <Check strokeWidth={3} /> : <CircleAlert strokeWidth={2.5} />}
      </span>
      <span className={cn("min-w-0", ok || neutral ? "text-foreground/90" : "text-foreground")}>{label}</span>
      {detail && <span className="text-xs tabular-nums text-muted-foreground">{detail}</span>}
      {action && <span className="-my-1 shrink-0">{action}</span>}
    </li>
  );
}

const BLOCKED_COPY: Record<string, string> = {
  clips_generating: "Hay clips generándose: espera a que terminen y vuelve a intentarlo.",
  no_music_kit: "Primero crea la música de la serie (sección Música).",
  music_kit_not_approved: "Primero escucha y aprueba la música de la serie (sección Música).",
};

export function AssemblePanel({ node }: { node: StoryNode }) {
  const advanced = useAdvanced();
  const graph = useStudio((s) => s.graph)!;
  const runTool = useStudio((s) => s.runTool);
  const askConfirm = useStudio((s) => s.askConfirm);
  const setView = useStudio((s) => s.setView);
  const jobs = useStudio((s) => s.jobs);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);

  const shots = graph.shots.filter((s) => s.node_id === node.id).sort((a, b) => a.order_index - b.order_index);
  const withClip = shots.filter((s) => s.clip_video_url).length;
  const kit = graph.series.music_spec;
  // Los efectos «solo doblaje» no suenan en el original: no cuentan como sonido pendiente de este montaje.
  const montage = node.montage ? { ...node.montage, ambience: node.montage.ambience.filter((a) => !a.dub_only) } : node.montage;
  const pending = montage ? [...montage.narration, ...montage.ambience, ...montage.music].filter((x) => !x.asset).length : null;
  const estimate = montage && pending ? estimateMontageAudioCost(montage).total_cost_usd : 0;

  // Clips en cola, enviándose o generándose: montar ahora cogería el vídeo viejo (o ninguno).
  const shotNo = new Map(shots.map((s, k) => [s.id, k + 1]));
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

  // Montaje en curso (o el último): el render final y los audios de los que depende (polling del store).
  const render = jobs
    // Solo el original: los montajes de un doblaje llevan `payload.lang` (ver DubAssemblePanel).
    .filter((j) => j.node_id === node.id && j.kind === "merge" && (j.payload as { mode?: string } | null)?.mode === "final" && !(j.payload as { lang?: string } | null)?.lang)
    .sort((a, b) => (b.created_at ?? "").localeCompare(a.created_at ?? ""))[0];
  const renderActive = !!render && isActiveJobStatus(render.status);
  const renderFailed = !!render && (render.status === "failed" || render.status === "canceled");
  const deps = render ? (render.depends_on_job_ids ?? []).map((id) => jobs.find((j) => j.id === id)).filter((j): j is Job => !!j) : [];
  const depsDone = deps.filter((j) => j.status === "done").length;
  const depsFailed = deps.filter((j) => j.status === "failed" || j.status === "canceled").length;
  const hasOutput = !!montage?.output;

  const assemble = async () => {
    setBusy(true);
    setNotice(null);
    const out = await runTool("assemble_episode", { node_id: node.id });
    setBusy(false);
    if (out.code === "cancelled") return;
    const ok = out.status === "ok";
    setNotice({
      ok,
      text: advanced
        ? out.message
        : ok
          ? "Montaje en marcha. El vídeo aparecerá aquí al terminar."
          : (out.code && BLOCKED_COPY[out.code]) || "No se ha podido montar el episodio. Inténtalo de nuevo o pídeselo al Director.",
    });
  };

  const rebuild = async () => {
    const ok = await askConfirm({
      title: "Reconstruir montaje",
      message:
        "¿Reconstruir el montaje desde el guion? Se conservan recortes, velocidades y audios ya generados; se pierden los rótulos y subtítulos editados a mano.",
      confirmLabel: "Reconstruir",
    });
    if (!ok) return;
    await runTool("build_montage", { node_id: node.id, rebuild: true });
  };

  const clipsLabel = generatingNums.length
    ? `Hay ${generatingNums.length} ${generatingNums.length === 1 ? "clip generándose" : "clips generándose"}: espera a que terminen`
    : shots.length === 0
      ? "Este episodio aún no tiene clips"
      : clipsOk
        ? `Los ${shots.length} clips están listos`
        : `Faltan ${shots.length - withClip} de ${shots.length} clips por generar`;

  const mainLabel = busy ? "Preparando…" : renderActive ? "Montando…" : hasOutput ? "Volver a montar" : "Montar episodio";

  return (
    <div className="space-y-4">
      <ul className="space-y-1">
        <Requirement
          ok={clipsOk}
          label={clipsLabel}
          detail={advanced ? (generatingNums.length ? generatingNums.map((n) => `#${n}`).join(", ") : `${withClip}/${shots.length}`) : undefined}
        />
        <Requirement
          ok={kitOk}
          label={!kit ? "La serie aún no tiene música" : kitOk ? "Música de la serie aprobada" : "Falta aprobar la música de la serie"}
          action={
            <Button variant="ghost" size="sm" onClick={() => setView("music")} className={kitOk ? "text-muted-foreground" : "text-primary"}>
              {!kit ? "Ir a Música" : kitOk ? "Ver" : "Escuchar y aprobar"}
            </Button>
          }
        />
        {pending !== null && (
          <Requirement
            ok
            neutral={pending > 0}
            label={
              pending === 0
                ? "Todo el sonido está listo"
                : `Al montar se creará el sonido que falta (${pending} ${pending === 1 ? "pieza" : "piezas"}). Verás el coste antes de confirmar.`
            }
          />
        )}
      </ul>

      {renderActive && (
        <div className="flex items-center gap-3 rounded-lg border border-primary/30 bg-primary/5 px-3 py-2.5">
          <StatusDot tone="primary" pulse />
          <span className="text-sm text-foreground">
            {deps.length && depsDone + depsFailed < deps.length
              ? `Creando el sonido: ${depsDone} de ${deps.length} listos. Después se monta el vídeo.`
              : render.status === "queued"
                ? "En cola: el montaje empieza enseguida."
                : "Montando el vídeo final…"}
          </span>
          {advanced && <span className="ml-auto font-mono text-[11px] text-muted-foreground">{render.id}</span>}
        </div>
      )}
      {!renderActive && renderFailed && (
        <div className="rounded-lg border border-danger/30 bg-danger/10 px-3 py-2.5 text-sm">
          <div className="flex items-center gap-2 text-danger">
            <CircleAlert className="size-4 shrink-0" />
            <span className="font-medium">El último montaje ha fallado.</span>
            <Button variant="outline" size="sm" onClick={assemble} disabled={!ready || busy} className="ml-auto border-danger/30 text-danger hover:bg-danger/10">
              <RotateCcw /> Reintentar
            </Button>
          </div>
          {advanced && render.error && <p className="mt-1.5 break-words font-mono text-xs text-muted-foreground">{render.error}</p>}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <Button onClick={assemble} disabled={!ready || busy || renderActive}>
          {busy || renderActive ? <Loader2 className="animate-spin" /> : <Clapperboard />}
          {mainLabel}
          {!busy && !renderActive && estimate > 0 && <span className="tabular-nums opacity-80">· ≈ {formatUsd(estimate)}</span>}
        </Button>
        <p className="min-w-0 flex-1 text-xs text-muted-foreground">
          {advanced
            ? "Monta el episodio, genera el audio que falte (narración, ambiente y música; pide confirmar el coste) y renderiza el final cuando el audio esté listo."
            : "Junta los clips, las voces, la música y los rótulos en un solo vídeo."}
        </p>
      </div>

      {notice && (
        <p
          className={cn(
            "whitespace-pre-line rounded-lg border px-3 py-2 text-sm",
            notice.ok ? "border-success/30 bg-success/10 text-foreground" : "border-danger/30 bg-danger/10 text-foreground",
          )}
        >
          {notice.text}
        </p>
      )}

      {advanced && montage && (
        <div className="space-y-2 border-t border-border pt-4">
          <div className="text-[11px] font-medium uppercase tracking-[0.14em] text-muted-foreground">Otras acciones</div>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" size="sm" onClick={() => void runTool("render_montage", { node_id: node.id, mode: "animatic" })}>
              <Wand2 /> Render animático
            </Button>
            <Button variant="outline" size="sm" onClick={() => void runTool("render_montage", { node_id: node.id, mode: "final" })}>
              <Clapperboard /> Solo render final
            </Button>
            {(montage.narration.length > 0 || montage.ambience.length > 0 || montage.music.length > 0) && (
              <Button variant="outline" size="sm" onClick={() => void runTool("generate_montage_audio", { node_id: node.id })}>
                <Sparkles /> Solo generar audio
              </Button>
            )}
            <Button variant="outline" size="sm" onClick={rebuild}>
              <RotateCcw /> Reconstruir desde cero
            </Button>
          </div>
          <p className="text-xs leading-relaxed text-muted-foreground">
            <strong className="font-medium text-foreground/80">Render animático:</strong> borrador sin clips (fotograma o cartón de cada plano) con el
            audio montado, para juzgar el ritmo (gratis). <strong className="font-medium text-foreground/80">Solo render final:</strong> renderiza tal
            cual, sin generar el audio que falte. <strong className="font-medium text-foreground/80">Reconstruir:</strong> rehace la línea de tiempo
            desde el guion (conserva recortes y audios; se pierden rótulos y subtítulos editados a mano).
          </p>
        </div>
      )}
    </div>
  );
}
