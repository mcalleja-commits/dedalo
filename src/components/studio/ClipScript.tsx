"use client";
/**
 * Guion del clip: la escena, la línea de tiempo y las frases en UN solo guion, como en Buzzy (decisión del
 * 20-12-2026). Se lee como un guion (escena, cada tramo con sus segundos y debajo quién habla y qué dice,
 * así termina, sonido y rótulo) y se edita como UN texto: «Editar guion» lo abre entero en un solo cuadro
 * y al guardar se vuelve a partir en los campos (ver `src/lib/clip-script.ts`).
 *
 * Los datos siguen separados (description, timeline, lines, last_frame_context, sound, on_screen_text):
 * el compilador los necesita así para atar cada frase a su voz y su segundo, avisar y comprobar la
 * continuidad.
 */
import { useMemo, useState } from "react";
import { AlertTriangle, Pencil, ShieldCheck, ShieldAlert } from "lucide-react";
import { useStudio } from "@/lib/store";
import {
  beatIndexByLine,
  fmtSecs,
  parseClipScript,
  planLineChanges,
  serializeClipScript,
  sortedBeats,
  type Timing,
} from "@/lib/clip-script";
import type { DialogueLine, QAFinding, SeriesGraph, Shot, ShotBeat } from "@/lib/types";

/** Aviso del compilador que empieza por «Tramo X-Y s»: ¿es de este tramo? */
function warningForBeat(w: string, b: ShotBeat): boolean {
  const m = w.match(/^Tramo ([\d.]+)-([\d.]+) s/);
  return !!m && Math.abs(Number(m[1]) - b.from) < 0.05 && Math.abs(Number(m[2]) - b.to) < 0.05;
}

/** Hallazgo del revisor «TIMELINE 0-4 s»: ¿es de este tramo? */
function findingForBeat(f: QAFinding, b: ShotBeat): boolean {
  const m = (f.where ?? "").match(/TIMELINE\s*([\d.,]+)\s*[-–]\s*([\d.,]+)/i);
  if (!m) return false;
  const n = (x: string) => Number(x.replace(",", "."));
  return Math.abs(n(m[1]) - b.from) < 0.05 && Math.abs(n(m[2]) - b.to) < 0.05;
}

function FindingRow({ f, ignored }: { f: QAFinding; ignored: boolean }) {
  const block = f.severity === "blocker" && !ignored;
  return (
    <div
      className={`flex items-start gap-1.5 rounded border p-1 text-[10px] ${
        block ? "border-red-500/40 bg-red-500/10 text-red-300" : "border-amber-500/40 bg-amber-500/10 text-amber-300"
      }`}
    >
      {block ? <ShieldAlert className="mt-0.5 size-3 shrink-0" /> : <AlertTriangle className="mt-0.5 size-3 shrink-0" />}
      <div>
        {f.where && !/^TIMELINE/i.test(f.where) && <span className="mr-1 font-mono opacity-80">[{f.where}]</span>}
        {f.message}
        {f.fix && <div className="mt-0.5 text-foreground/80">→ {f.fix}</div>}
      </div>
    </div>
  );
}

/** Resalta las @menciones (las que llevan imagen de referencia). */
function Mentions({ text }: { text: string }) {
  const parts = text.split(/(@[\w-]+)/g);
  return (
    <>
      {parts.map((p, i) =>
        p.startsWith("@") ? (
          <span key={i} className="font-medium text-primary">
            {p}
          </span>
        ) : (
          <span key={i}>{p}</span>
        ),
      )}
    </>
  );
}

export function ClipScript({
  shot,
  graph,
  lines,
  timings,
  warnings,
  reviewStale,
  prevShot,
  clipNumber,
}: {
  shot: Shot;
  graph: SeriesGraph;
  lines: DialogueLine[];
  timings: Timing[];
  warnings: string[];
  /** La revisión guardada es de otro prompt (el clip cambió desde entonces). */
  reviewStale: boolean | null;
  prevShot: Shot | null;
  clipNumber: number;
}) {
  const mutate = useStudio((s) => s.mutate);
  const reloadGraph = useStudio((s) => s.reloadGraph);
  const [reviewing, setReviewing] = useState(false);
  const [reviewError, setReviewError] = useState<string | null>(null);
  const review = shot.scene_review ?? null;
  const findings = review?.findings ?? [];
  const ignored = !!review?.ignored;
  const nBlock = findings.filter((f) => f.severity === "blocker").length;

  const runReview = async (force: boolean) => {
    setReviewing(true);
    setReviewError(null);
    try {
      const res = await fetch(`/api/series/${graph.series.id}/shots/${shot.id}/review`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ force }),
      });
      const json = (await res.json()) as { review_status?: string; error?: string };
      if (!res.ok) throw new Error(json.error || "No se pudo revisar.");
      if (json.review_status === "unavailable") setReviewError("No se pudo hacer la revisión de coherencia (¿sin modelo de texto configurado?).");
      await reloadGraph();
    } catch (e) {
      setReviewError(e instanceof Error ? e.message : String(e));
    } finally {
      setReviewing(false);
    }
  };
  const setIgnored = (v: boolean) => review && mutate("shot", "update", { id: shot.id, data: { scene_review: { ...review, ignored: v } } });
  const [draft, setDraft] = useState<string | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);

  const beats = useMemo(() => sortedBeats(shot), [shot]);
  const timingBy = useMemo(() => new Map(timings.map((t) => [t.line_id, t])), [timings]);
  const beatOf = useMemo(() => beatIndexByLine(lines, beats, timings), [lines, beats, timings]);
  const duration = shot.duration_seconds || 0;
  const continues = (shot.transition ?? "continue") === "continue" && !!prevShot;
  const editing = draft !== null;

  const startEdit = () => {
    setErrors([]);
    setDraft(serializeClipScript(shot, lines, graph, timings));
  };

  const save = async () => {
    if (draft === null) return;
    const parsed = parseClipScript(draft, graph, duration);
    if (parsed.errors.length) {
      setErrors(parsed.errors);
      return;
    }
    setSaving(true);
    try {
      const data: Record<string, unknown> = {};
      if (parsed.description !== (shot.description ?? "").trim()) data.description = parsed.description;
      if (JSON.stringify(parsed.timeline) !== JSON.stringify(beats.length ? beats : null)) data.timeline = parsed.timeline;
      for (const k of ["last_frame_context", "sound", "on_screen_text"] as const) {
        if ((parsed[k] ?? null) !== ((shot[k] ?? "").trim() || null)) data[k] = parsed[k];
      }
      if (Object.keys(data).length) await mutate("shot", "update", { id: shot.id, data });
      const changes = planLineChanges(lines, parsed.lines);
      for (const u of changes.update) await mutate("line", "update", { id: u.id, data: u.data });
      for (const c of changes.create) await mutate("line", "create", { data: { ...c, node_id: shot.node_id, shot_id: shot.id } });
      for (const id of changes.remove) await mutate("line", "delete", { id });
      setDraft(null);
      setErrors([]);
    } catch (e) {
      setErrors([e instanceof Error ? e.message : String(e)]);
    } finally {
      setSaving(false);
    }
  };

  const lineRow = (l: DialogueLine) => {
    const c = l.character_id ? graph.characters.find((x) => x.id === l.character_id) : null;
    const vo = l.kind === "narration" || c?.kind === "narrator";
    const t = timingBy.get(l.id);
    return (
      <div key={l.id} className="ml-[88px] pl-2">
        <div className="flex items-center gap-1.5 text-[10px] uppercase tracking-wide text-muted-foreground">
          <span className="font-semibold text-foreground/90">{c?.name ?? l.speaker ?? "Narrador"}</span>
          {vo && <span className="rounded bg-violet-500/20 px-1 normal-case text-violet-300">voz en off</span>}
          {l.direction && <span className="normal-case italic">({l.direction})</span>}
          {t && <span className="font-mono normal-case">{fmtSecs(t.start)}–{fmtSecs(t.end)} s</span>}
        </div>
        <div className="text-[13px] italic leading-snug text-foreground">«{l.text}»</div>
      </div>
    );
  };

  const block = (label: string, value: string | null | undefined, empty: string) => (
    <div className="grid grid-cols-[88px_1fr] items-start gap-2">
      <div className="pt-0.5 text-[9px] uppercase tracking-wide text-muted-foreground">{label}</div>
      {value?.trim() ? (
        <div className="whitespace-pre-wrap text-[13px] leading-relaxed text-foreground/90">
          <Mentions text={value} />
        </div>
      ) : (
        <div className="text-[12px] text-muted-foreground/60">{empty}</div>
      )}
    </div>
  );

  return (
    <div className="mt-2 space-y-2 rounded-md border border-primary/30 bg-primary/5 p-2">
      <div className="flex items-center gap-2">
        <div className="text-[10px] font-semibold uppercase tracking-wider text-primary">Guion del clip</div>
        <span className="text-[9px] text-muted-foreground">{fmtSecs(duration)} s</span>
        <div className="ml-auto flex items-center gap-1.5">
          {!editing && (
            <button
              onClick={() => void runReview(!!review && !reviewStale)}
              disabled={reviewing}
              title="QA: revisa el prompt entero antes de generar (contradicciones, hora, continuidad, personajes…). No genera vídeo."
              className="flex items-center gap-1 rounded px-2 py-0.5 text-[11px] text-primary hover:bg-primary/10 disabled:opacity-60"
            >
              <ShieldCheck className="size-3" /> {reviewing ? "Revisando…" : review && !reviewStale ? "Revisar otra vez" : "Revisar escena"}
            </button>
          )}
          {editing ? (
            <>
              <button
                onClick={() => {
                  setDraft(null);
                  setErrors([]);
                }}
                disabled={saving}
                className="rounded px-2 py-0.5 text-[11px] text-muted-foreground hover:text-foreground"
              >
                Cancelar
              </button>
              <button
                onClick={() => void save()}
                disabled={saving}
                className="rounded bg-primary px-2 py-0.5 text-[11px] font-medium text-primary-foreground disabled:opacity-60"
              >
                {saving ? "Guardando…" : "Guardar guion"}
              </button>
            </>
          ) : (
            <button onClick={startEdit} className="flex items-center gap-1 rounded px-2 py-0.5 text-[11px] text-primary hover:bg-primary/10">
              <Pencil className="size-3" /> Editar guion
            </button>
          )}
        </div>
      </div>

      {continues && (
        <div className="rounded border border-border/50 bg-background/40 p-1.5 text-[10px] text-muted-foreground">
          <span className="uppercase tracking-wide">Viene del clip {clipNumber - 1}:</span>{" "}
          {prevShot?.last_frame_context ? (
            <span className="text-foreground/80">{prevShot.last_frame_context}</span>
          ) : (
            <span className="text-amber-500/80">el clip anterior no tiene «así termina»</span>
          )}
        </div>
      )}

      {(review || reviewError) && !editing && (
        <div className="space-y-1 rounded border border-border/50 bg-background/40 p-1.5">
          {review && (
            <div className="flex flex-wrap items-center gap-2 text-[10px] text-muted-foreground">
              <span className="font-semibold uppercase tracking-wide text-foreground/80">QA de la escena</span>
              <span>
                {findings.length === 0
                  ? "sin problemas"
                  : `${nBlock} bloqueo(s), ${findings.length - nBlock} aviso(s)`}
                {" · "}
                {new Date(review.checked_at).toLocaleString("es-ES", { dateStyle: "short", timeStyle: "short" })}
              </span>
              {reviewStale && <span className="text-amber-400">el clip ha cambiado: vuelve a revisar</span>}
              {ignored && <span className="text-muted-foreground">bloqueos ignorados</span>}
              {nBlock > 0 && (
                <button onClick={() => void setIgnored(!ignored)} className="ml-auto text-primary hover:underline">
                  {ignored ? "Dejar de ignorar" : "Ignorar bloqueos y generar igualmente"}
                </button>
              )}
            </div>
          )}
          {reviewError && <div className="text-[10px] text-red-300">{reviewError}</div>}
          {findings
            .filter((f) => !beats.some((b) => findingForBeat(f, b)))
            .map((f, k) => (
              <FindingRow key={k} f={f} ignored={ignored} />
            ))}
          {nBlock > 0 && (
            <div className="text-[10px] text-muted-foreground">
              Corrígelo en «Editar guion» o pídeselo al Director: «revisa y corrige el clip {clipNumber}».
            </div>
          )}
        </div>
      )}

      {editing ? (
        <div className="space-y-1.5">
          <textarea
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") setDraft(null);
              if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) void save();
            }}
            rows={Math.min(40, Math.max(14, draft.split("\n").length + 2))}
            spellCheck={false}
            autoFocus
            className="w-full resize-y rounded-lg border border-primary/50 bg-background/70 px-3 py-2 font-mono text-[12px] leading-relaxed text-foreground outline-none focus:border-primary"
          />
          {errors.map((e, i) => (
            <div key={i} className="flex items-start gap-1.5 rounded border border-red-500/40 bg-red-500/10 p-1 text-[11px] text-red-300">
              <AlertTriangle className="mt-0.5 size-3 shrink-0" />
              {e}
            </div>
          ))}
          <div className="text-[10px] leading-relaxed text-muted-foreground">
            <span className="font-mono">[0–4 s]</span> abre un tramo: qué pasa, con @alias; si alguien habla, di que habla
            (sin la frase). Debajo, cada frase como <span className="font-mono">NOMBRE: texto</span> o{" "}
            <span className="font-mono">NOMBRE (dirección): texto</span>; <span className="font-mono">(voz en off)</span> si no
            se le ve hablar. Los segundos de cada frase los pone el compilador. Solo lo nombrado con @alias en ESCENA lleva
            imagen de referencia. ⌘↵ guarda, Esc cancela.
          </div>
        </div>
      ) : (
        <div className="space-y-2.5" onDoubleClick={startEdit} title="Doble clic para editar el guion">
          {block("Escena", shot.description, "Sin escena: pulsa «Editar guion».")}
          {lines.filter((l) => (beatOf.get(l.id) ?? -1) < 0).map(lineRow)}

          {beats.length > 0 && (
            <div className="space-y-2 border-l-2 border-primary/30 pl-0">
              {beats.map((b, i) => (
                <div key={`${i}-${b.from}-${b.to}`} className="space-y-1">
                  <div className="grid grid-cols-[88px_1fr] items-start gap-2">
                    <div className="pl-2 pt-0.5 font-mono text-[11px] text-primary">
                      {fmtSecs(b.from)}–{fmtSecs(b.to)} s
                    </div>
                    <div className="text-[13px] leading-relaxed text-foreground/90">
                      <Mentions text={b.action} />
                    </div>
                  </div>
                  {lines.filter((l) => beatOf.get(l.id) === i).map(lineRow)}
                  {findings
                    .filter((f) => findingForBeat(f, b))
                    .map((f, k) => (
                      <div key={`qa${k}`} className="ml-[88px]">
                        <FindingRow f={f} ignored={ignored} />
                      </div>
                    ))}
                  {warnings
                    .filter((w) => warningForBeat(w, b))
                    .map((w, k) => (
                      <div key={k} className="ml-[88px] flex items-start gap-1.5 rounded border border-amber-500/40 bg-amber-500/10 p-1 text-[10px] text-amber-300">
                        <AlertTriangle className="mt-0.5 size-3 shrink-0" />
                        {w.replace(/^Tramo [\d.]+-[\d.]+ s: /, "")}
                      </div>
                    ))}
                </div>
              ))}
            </div>
          )}

          <div className="space-y-1.5 border-t border-border/40 pt-2">
            {block("Así termina", shot.last_frame_context, "Sin «así termina»: el clip siguiente no sabrá cómo arranca.")}
            {block("Sonido", shot.sound, "Sin sonido propio (sin música: va en el montaje).")}
            {block("Rótulo", shot.on_screen_text, "Sin rótulo.")}
          </div>
        </div>
      )}
    </div>
  );
}
