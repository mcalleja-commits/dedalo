"use client";
/**
 * «Montar en <idioma>» dentro del montaje del episodio: comprueba lo necesario (el original montado y las
 * voces del doblaje), enseña el montaje en curso y lanza `assemble_episode { node_id, language }`.
 * La revisión de las frases está en Ver → Doblajes.
 */
import { useState } from "react";
import { Check, CircleAlert, Clapperboard, Languages, Loader2, Zap } from "lucide-react";
import type { StoryNode } from "@/lib/types";
import { useStudio } from "@/lib/store";
import { useAdvanced } from "@/lib/ui-mode";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { StatusDot } from "@/components/ui/primitives";
import { activeRenderJob, dubCounts, dubOutput, episodeLines, hasOriginalMontage, languageName, toolErrorText } from "../dubs/dub-utils";
import { useDubTool } from "../dubs/useDubTool";
import { openWatchTab } from "../WatchView";

function Requirement({ ok, label, detail }: { ok: boolean; label: string; detail?: string }) {
  return (
    <li className="flex min-h-7 items-center gap-2.5 text-sm">
      <span className={cn("flex size-5 shrink-0 items-center justify-center rounded-full [&_svg]:size-3", ok ? "bg-success/15 text-success" : "bg-warning/15 text-warning")}>
        {ok ? <Check strokeWidth={3} /> : <CircleAlert strokeWidth={2.5} />}
      </span>
      <span className={cn("min-w-0", ok ? "text-foreground/90" : "text-foreground")}>{label}</span>
      {detail && <span className="text-xs tabular-nums text-muted-foreground">{detail}</span>}
    </li>
  );
}

export function DubAssemblePanel({ node, lang }: { node: StoryNode; lang: string }) {
  const advanced = useAdvanced();
  const graph = useStudio((s) => s.graph)!;
  const jobs = useStudio((s) => s.jobs);
  const setView = useStudio((s) => s.setView);
  const setNodeModal = useStudio((s) => s.setNodeModal);
  const { confirmed } = useDubTool();
  const [busy, setBusy] = useState<"assemble" | "sfx" | null>(null);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const lower = languageName(lang).toLowerCase();

  const counts = dubCounts(episodeLines(graph, node.id), lang, jobs);
  const originalOk = hasOriginalMontage(node);
  const missing = counts.pendingVoice + counts.voicing;
  const voicesOk = counts.lines > 0 && missing === 0;
  const render = activeRenderJob(jobs, node.id, lang);
  const output = dubOutput(node, lang);
  const dubSfx = node.montage?.ambience.filter((a) => a.dub_only).length ?? 0;
  const ready = originalOk && voicesOk;

  const act = async (kind: "assemble" | "sfx") => {
    setBusy(kind);
    setNotice(null);
    const out =
      kind === "assemble"
        ? await confirmed("assemble_episode", { node_id: node.id, language: lang })
        : await confirmed("prepare_dub_sfx", { node_id: node.id, language: lang });
    setBusy(null);
    if (out.code === "cancelled") return;
    const ok = out.status === "ok";
    setNotice({
      ok,
      text: ok
        ? advanced && out.message
          ? out.message
          : kind === "assemble"
            ? `Montaje en ${lower} en marcha. El vídeo aparecerá aquí al terminar.`
            : "Efectos repuestos: sonarán también en el doblaje."
        : toolErrorText(out, kind === "assemble" ? `No se ha podido montar el episodio en ${lower}.` : "No se han podido reponer los efectos.", advanced),
    });
  };

  const openDubs = () => {
    openWatchTab("dubs");
    setNodeModal(false);
    setView("watch");
  };

  return (
    <div className="space-y-4">
      <ul className="space-y-1">
        <Requirement ok={originalOk} label={originalOk ? "El episodio está montado en el original" : "Primero monta el episodio en el original"} />
        <Requirement
          ok={voicesOk}
          label={
            counts.lines === 0
              ? "Este episodio no tiene frases"
              : voicesOk
                ? `Las ${counts.lines} frases tienen voz en ${lower}`
                : counts.voicing > 0
                  ? `Generando voces: ${counts.voiced} de ${counts.lines} listas`
                  : `Faltan ${missing} de ${counts.lines} voces en ${lower}`
          }
        />
        {counts.failed > 0 && <Requirement ok={false} label={`${counts.failed} ${counts.failed === 1 ? "toma no dice" : "tomas no dicen"} bien el texto: revísalas en Doblajes`} />}
      </ul>

      {render && (
        <div className="flex items-center gap-3 rounded-lg border border-primary/30 bg-primary/5 px-3 py-2.5">
          <StatusDot tone="primary" pulse />
          <span className="text-sm text-foreground">{render.status === "queued" ? "En cola: el montaje empieza enseguida." : `Montando el episodio en ${lower}…`}</span>
          {advanced && <span className="ml-auto font-mono text-[11px] text-muted-foreground">{render.id}</span>}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <Button onClick={() => void act("assemble")} disabled={!ready || !!busy || !!render}>
          {busy === "assemble" || render ? <Loader2 className="animate-spin" /> : <Clapperboard />}
          {busy === "assemble" ? "Preparando…" : render ? "Montando…" : output ? `Volver a montar en ${lower}` : `Montar en ${lower}`}
        </Button>
        <Button
          variant="outline"
          onClick={() => void act("sfx")}
          disabled={!originalOk || !!busy}
          title="Vuelve a poner los golpes y sonidos del clip que sonaban debajo de la voz original y se pierden al quitarla."
        >
          {busy === "sfx" ? <Loader2 className="animate-spin" /> : <Zap />}
          Reponer efectos
          {dubSfx > 0 && <span className="tabular-nums text-muted-foreground">· {dubSfx}</span>}
        </Button>
        <Button variant="ghost" onClick={openDubs} className="text-muted-foreground">
          <Languages /> Revisar las frases
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">El mismo vídeo, los mismos efectos y la misma música, con las voces, los subtítulos y los rótulos en {lower}.</p>

      {notice && (
        <p className={cn("whitespace-pre-line rounded-lg border px-3 py-2 text-sm text-foreground", notice.ok ? "border-success/30 bg-success/10" : "border-danger/30 bg-danger/10")}>{notice.text}</p>
      )}
    </div>
  );
}
