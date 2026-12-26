"use client";
/**
 * Detalle de un idioma de doblaje: resumen y «Generar voces» del idioma, la nota de revisión, el
 * selector de episodio con sus acciones («Generar voces», «Reponer efectos», «Montar en <idioma>») y la
 * tabla de frases del episodio.
 */
import { useMemo, useState } from "react";
import { AudioLines, ChevronLeft, ImageIcon, ChevronRight, CircleAlert, Clapperboard, Languages, Loader2, PenLine, Play, RotateCcw, Sparkles, Trash2, X, Zap } from "lucide-react";
import type { DialogueLine, SeriesDub, SeriesGraph, StoryNode } from "@/lib/types";
import type { ToolOutcome } from "@/lib/tools-client";
import { useStudio } from "@/lib/store";
import { useAdvanced } from "@/lib/ui-mode";
import { formatSeconds } from "@/lib/ui-copy";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Badge, Card, EmptyState, IconButton, Segmented } from "@/components/ui/primitives";
import { MoreMenu } from "../episode/MoreMenu";
import { episodeOptionLabel } from "../episode/episode-utils";
import { humanDate } from "../montage/labels";
import { DubLinesTable } from "./DubLinesTable";
import { DubListingPanel } from "./DubListingPanel";
import { LanguageChip } from "./LanguageCard";
import { DUB_STATUS, activeRenderJob, dubCounts, dubOutput, episodeLines, hasOriginalMontage, languageName, toolErrorText, type DubCounts } from "./dub-utils";
import { useDubTool } from "./useDubTool";

type DetailTab = "lines" | "listing";
type Notice = { tone: "success" | "danger" | "info"; text: string } | null;

export function DubDetail({
  graph,
  dub,
  counts,
  episodes,
  montaged,
  montageable,
  readOnly,
  onWatch,
  onRetranslate,
}: {
  graph: SeriesGraph;
  dub: SeriesDub;
  counts: DubCounts;
  /** Episodios con frases, en orden de lectura. */
  episodes: StoryNode[];
  montaged: number;
  montageable: number;
  readOnly: boolean;
  /** Abre «Ver la serie» en este idioma. */
  onWatch: () => void;
  onRetranslate: () => void;
}) {
  const advanced = useAdvanced();
  const jobs = useStudio((s) => s.jobs);
  const askConfirm = useStudio((s) => s.askConfirm);
  const { confirmed, direct } = useDubTool();
  const lang = dub.lang;
  const name = languageName(lang);
  const lower = name.toLowerCase();
  const [nodeId, setNodeId] = useState<string | null>(null);
  const node = episodes.find((n) => n.id === nodeId) ?? episodes[0] ?? null;
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<Notice>(null);
  const [epNotice, setEpNotice] = useState<Notice>(null);
  const [tab, setTab] = useState<DetailTab>("lines");

  const translating = dub.status === "translating";
  const st = counts.voicing > 0 && !translating ? DUB_STATUS.voicing : (dub.status ? DUB_STATUS[dub.status] : null) ?? DUB_STATUS.text;

  const clipNo = useMemo(() => {
    const shots = node ? graph.shots.filter((s) => s.node_id === node.id).sort((a, b) => a.order_index - b.order_index) : [];
    return new Map(shots.map((s, i) => [s.id, i + 1]));
  }, [graph.shots, node]);
  // En el orden en que suenan: por clip y, dentro del clip, por guion.
  const lines = useMemo(() => {
    const at = (l: DialogueLine) => (l.shot_id ? (clipNo.get(l.shot_id) ?? 999) : 999);
    return (node ? episodeLines(graph, node.id) : []).sort((a, b) => at(a) - at(b) || a.order_index - b.order_index);
  }, [graph, node, clipNo]);
  const epCounts = useMemo(() => dubCounts(lines, lang, jobs), [lines, lang, jobs]);

  const idx = node ? episodes.indexOf(node) : -1;
  const goEpisode = (n: StoryNode | undefined) => {
    if (!n) return;
    setNodeId(n.id);
    setEpNotice(null);
  };

  // ── Acciones ──
  const run = async (key: string, name: string, input: Record<string, unknown>, okText: string, failText: string, setter: (n: Notice) => void) => {
    setBusy(key);
    setter(null);
    const out = await confirmed(name, input);
    setBusy(null);
    if (out.code === "cancelled") return out;
    setter(out.status === "ok" ? { tone: "success", text: advanced && out.message ? out.message : okText } : { tone: "danger", text: toolErrorText(out, failText, advanced) });
    return out;
  };

  const generateAll = () =>
    run("voices", "generate_dub_voices", { language: lang }, `Generando las voces en ${lower}. Cada frase aparecerá con su voz en cuanto esté lista.`, "No se han podido generar las voces. Inténtalo de nuevo o pídeselo al Director.", setNotice);
  const generateEpisode = () =>
    node &&
    run("ep-voices", "generate_dub_voices", { language: lang, node_id: node.id }, `Generando las voces de este episodio en ${lower}.`, "No se han podido generar las voces del episodio.", setEpNotice);
  const prepareSfx = () =>
    node &&
    run("sfx", "prepare_dub_sfx", { node_id: node.id, language: lang }, "Efectos repuestos: los golpes que sonaban bajo la voz original sonarán también en el doblaje.", "No se han podido reponer los efectos.", setEpNotice);
  const assemble = () =>
    node &&
    run("assemble", "assemble_episode", { node_id: node.id, language: lang }, `Montaje en ${lower} en marcha. El vídeo estará listo en unos minutos.`, `No se ha podido montar el episodio en ${lower}.`, setEpNotice);

  const remove = async () => {
    const ok = await askConfirm({
      title: `Borrar el doblaje al ${lower}`,
      message: `Se borran las traducciones, las voces y los episodios montados en ${lower}. La versión original no cambia. No se puede deshacer.`,
      confirmLabel: "Borrar doblaje",
      tone: "danger",
    });
    if (!ok) return;
    // Ya confirmado aquí (con el texto de la interfaz): la herramienta no vuelve a preguntar.
    setBusy("delete");
    setNotice(null);
    const out = await direct("delete_dub", { language: lang, user_confirmed: true });
    setBusy(null);
    if (out.status !== "ok") setNotice({ tone: "danger", text: toolErrorText(out, "No se ha podido borrar el doblaje.", advanced) });
  };

  const saveLine = async (line: DialogueLine, text: string): Promise<ToolOutcome> => {
    const out = await direct("update_dub_line", { line_id: line.id, language: lang, text });
    return out.status === "ok" ? out : { ...out, status: "error", message: toolErrorText(out, "No se ha guardado el cambio.", advanced) };
  };

  // ── Estado del episodio ──
  const output = node ? dubOutput(node, lang) : null;
  const renderJob = node ? activeRenderJob(jobs, node.id, lang) : undefined;
  const originalReady = node ? hasOriginalMontage(node) : false;
  const voicesMissing = epCounts.pendingVoice + epCounts.voicing;
  const dubSfx = node?.montage?.ambience.filter((a) => a.dub_only).length ?? 0;
  const assembleBlocked = !originalReady
    ? "Primero monta el episodio en el original (pestaña Montaje del episodio)."
    : voicesMissing > 0
      ? `Faltan ${voicesMissing} ${voicesMissing === 1 ? "voz" : "voces"} de este episodio.`
      : null;

  return (
    <Card className="overflow-hidden">
      {/* ── Cabecera del idioma ── */}
      <header className="flex flex-wrap items-center gap-x-4 gap-y-3 px-5 py-4">
        <LanguageChip code={lang} size="lg" active />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-base font-semibold text-foreground">{name}</h2>
            <Badge tone={st.tone}>
              {st.pulse && <span className="size-1.5 animate-pulse rounded-full bg-current" />}
              {st.label}
            </Badge>
            {advanced && <span className="font-mono text-[11px] text-muted-foreground">{lang}</span>}
          </div>
          <p className="mt-0.5 flex flex-wrap gap-x-3 text-xs tabular-nums text-muted-foreground">
            <span className="whitespace-nowrap">
              {counts.translated} de {counts.lines} traducidas
            </span>
            <span className="whitespace-nowrap">{counts.voiced} con voz</span>
            {counts.failed > 0 && <span className="whitespace-nowrap text-warning">{counts.failed} por revisar</span>}
            {counts.tooLong > 0 && <span className="whitespace-nowrap text-warning">{counts.tooLong} {counts.tooLong === 1 ? "demasiado larga" : "demasiado largas"}</span>}
            {montageable > 0 && <span className="whitespace-nowrap">{montaged} de {montageable} episodios montados</span>}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {montaged > 0 && (
            <Button variant="outline" className="h-9" onClick={onWatch}>
              <Play /> Ver en {lower}
            </Button>
          )}
          {counts.pendingVoice > 0 && !translating && (
            <Button className="h-9" onClick={() => void generateAll()} disabled={readOnly || !!busy} title="Te enseña el coste antes de empezar">
              {busy === "voices" ? <Loader2 className="animate-spin" /> : <Sparkles />}
              {busy === "voices" ? "Comprobando…" : `Generar voces · ${counts.pendingVoice} ${counts.pendingVoice === 1 ? "frase" : "frases"}`}
            </Button>
          )}
          <MoreMenu label={`Más opciones del doblaje al ${lower}`} items={[{ label: "Borrar doblaje", icon: <Trash2 />, tone: "danger", onSelect: () => void remove() }]} />
        </div>
      </header>

      {notice && <NoticeBar notice={notice} onClose={() => setNotice(null)} className="mx-5 mb-4" />}

      {dub.status === "failed" && (
        <div className="mx-5 mb-4 rounded-lg border border-danger/30 bg-danger/10 px-3 py-2.5 text-sm">
          <div className="flex flex-wrap items-center gap-2 text-danger">
            <CircleAlert className="size-4 shrink-0" />
            <span className="min-w-0 flex-1 font-medium">
              {counts.translated < counts.lines ? `No se ha podido terminar la traducción al ${lower}.` : `No se han podido generar todas las voces en ${lower}.`}
            </span>
            <Button
              variant="outline"
              size="sm"
              disabled={readOnly || !!busy}
              onClick={() => (counts.translated < counts.lines ? onRetranslate() : void generateAll())}
              className="border-danger/30 text-danger hover:bg-danger/10"
            >
              <RotateCcw /> Reintentar
            </Button>
          </div>
          {advanced && dub.error && <p className="mt-1.5 break-words font-mono text-xs text-muted-foreground">{dub.error}</p>}
        </div>
      )}

      <div className="border-t border-border px-5 py-3">
        <Segmented<DetailTab>
          size="sm"
          value={tab}
          onChange={setTab}
          items={[
            { id: "lines", label: "Frases", icon: <AudioLines />, count: counts.lines },
            { id: "listing", label: "Ficha y portada", icon: <ImageIcon /> },
          ]}
        />
      </div>

      {tab === "listing" && (
        <div className="border-t border-border">
          <DubListingPanel graph={graph} language={dub} readOnly={readOnly} />
        </div>
      )}

      {tab === "lines" && (counts.pendingVoice > 0 || translating) && (
        <div className="mx-5 mb-4 flex items-start gap-3 rounded-lg border border-info/30 bg-info/10 px-3 py-2.5">
          {translating ? <Loader2 className="mt-0.5 size-4 shrink-0 animate-spin text-info" /> : <PenLine className="mt-0.5 size-4 shrink-0 text-info" />}
          <p className="text-sm leading-relaxed text-foreground/90">
            {translating ? (
              <>Estamos traduciendo las frases. Cuando termine podrás revisarlas aquí antes de generar las voces.</>
            ) : (
              <>
                <span className="font-medium text-foreground">Revisa el texto antes de generar las voces.</span> Pulsa cualquier frase traducida para corregirla: se guarda sola. Si cambias una frase que ya tiene voz, tendrás que volver a generarla.
              </>
            )}
          </p>
        </div>
      )}

      {/* ── Episodio ── */}
      {tab !== "lines" ? null : node ? (
        <div className="border-t border-border">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-3 bg-surface-2/40 px-5 py-3">
            <div className="flex min-w-0 flex-1 basis-[320px] items-center gap-1">
              <IconButton label="Episodio anterior" onClick={() => goEpisode(episodes[idx - 1])} disabled={idx <= 0} className="size-9">
                <ChevronLeft />
              </IconButton>
              <label className="sr-only" htmlFor={`dub-ep-${lang}`}>
                Episodio
              </label>
              <select
                id={`dub-ep-${lang}`}
                value={node.id}
                onChange={(e) => goEpisode(episodes.find((n) => n.id === e.target.value))}
                className="h-9 min-w-0 flex-1 cursor-pointer truncate rounded-lg border border-input bg-background/60 px-3 pr-8 text-sm font-medium text-foreground outline-none transition hover:border-border focus:border-primary focus-visible:ring-2 focus-visible:ring-ring/40"
              >
                {episodes.map((n) => (
                  <option key={n.id} value={n.id}>
                    {episodeOptionLabel(n, graph, advanced)}
                  </option>
                ))}
              </select>
              <IconButton label="Episodio siguiente" onClick={() => goEpisode(episodes[idx + 1])} disabled={idx < 0 || idx >= episodes.length - 1} className="size-9">
                <ChevronRight />
              </IconButton>
            </div>
            <div className="flex shrink-0 flex-wrap items-center gap-2">
              {epCounts.pendingVoice > 0 && !translating && (
                <Button variant="outline" size="sm" className="h-9" onClick={() => void generateEpisode()} disabled={readOnly || !!busy} title="Solo las frases de este episodio. Te enseña el coste antes de empezar">
                  {busy === "ep-voices" ? <Loader2 className="animate-spin" /> : <AudioLines />}
                  Generar sus voces
                </Button>
              )}
              <Button
                variant="outline"
                size="sm"
                className="h-9"
                onClick={() => void prepareSfx()}
                disabled={readOnly || !!busy || !originalReady}
                title={
                  !originalReady
                    ? "Primero monta el episodio en el original."
                    : "Vuelve a poner los golpes y sonidos del clip que sonaban debajo de la voz original y se pierden al quitarla."
                }
              >
                {busy === "sfx" ? <Loader2 className="animate-spin" /> : <Zap />}
                Reponer efectos
                {dubSfx > 0 && <span className="tabular-nums text-muted-foreground">· {dubSfx}</span>}
              </Button>
              <Button
                size="sm"
                className="h-9"
                variant={counts.pendingVoice > 0 ? "outline" : "default"}
                onClick={() => void assemble()}
                disabled={readOnly || !!busy || !!renderJob || !!assembleBlocked}
                title={assembleBlocked ?? "Junta los clips con las voces, los subtítulos y los rótulos en " + lower}
              >
                {busy === "assemble" || renderJob ? <Loader2 className="animate-spin" /> : <Clapperboard />}
                {renderJob ? "Montando…" : output ? `Volver a montar en ${lower}` : `Montar en ${lower}`}
              </Button>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-border px-5 py-2 text-xs text-muted-foreground">
            <span className="tabular-nums">
              {epCounts.lines} {epCounts.lines === 1 ? "frase" : "frases"} · {epCounts.voiced} con voz
              {epCounts.failed > 0 && <span className="text-warning"> · {epCounts.failed} por revisar</span>}
            </span>
            <span className="text-muted-foreground/50">·</span>
            {renderJob ? (
              <span className="text-foreground/90">Montando el episodio en {lower}…</span>
            ) : output ? (
              <span>
                Montado en {lower} {humanDate(output.built_at)} · <span className="tabular-nums">{formatSeconds(output.duration_seconds)}</span>
              </span>
            ) : (
              <span>{assembleBlocked && !originalReady ? "Aún sin montar en el original" : `Aún sin montar en ${lower}`}</span>
            )}
          </div>

          {epNotice && <NoticeBar notice={epNotice} onClose={() => setEpNotice(null)} className="mx-5 mb-3" />}

          <div className="border-t border-border">
            <DubLinesTable
              lines={lines}
              lang={lang}
              originalLang={graph.series.language}
              characters={graph.characters}
              clipNo={clipNo}
              jobs={jobs}
              translating={translating}
              readOnly={readOnly}
              onSave={saveLine}
            />
          </div>
        </div>
      ) : (
        <div className="border-t border-border p-5">
          <EmptyState icon={<Languages />} title="No hay frases que doblar" description="Cuando los episodios tengan diálogos o narración, aparecerán aquí." className="py-10" />
        </div>
      )}
    </Card>
  );
}

function NoticeBar({ notice, onClose, className }: { notice: NonNullable<Notice>; onClose: () => void; className?: string }) {
  return (
    <div
      role="status"
      className={cn(
        "flex items-start gap-3 rounded-lg border px-3 py-2.5 text-sm text-foreground",
        notice.tone === "success" ? "border-success/30 bg-success/10" : notice.tone === "danger" ? "border-danger/30 bg-danger/10" : "border-info/30 bg-info/10",
        className,
      )}
    >
      <p className="min-w-0 flex-1 whitespace-pre-line leading-relaxed">{notice.text}</p>
      <button type="button" onClick={onClose} aria-label="Cerrar aviso" className="-m-0.5 shrink-0 rounded-md p-0.5 text-muted-foreground transition hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
        <X className="size-4" />
      </button>
    </div>
  );
}
