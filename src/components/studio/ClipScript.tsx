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
import { VOICE_FX_LABEL } from "@/lib/voice-fx";
import { useMemo, useState } from "react";
import { AlertTriangle, Loader2, Pencil, ShieldCheck, ShieldAlert } from "lucide-react";
import { useStudio } from "@/lib/store";
import { Badge } from "@/components/ui/primitives";
import { Button } from "@/components/ui/button";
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

const overline = "text-[11px] font-medium uppercase tracking-[0.14em] text-muted-foreground";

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
    <div className={`flex items-start gap-2 rounded-lg border p-2.5 text-xs text-foreground ${block ? "border-danger/30 bg-danger/10" : "border-warning/30 bg-warning/10"}`}>
      {block ? <ShieldAlert className="mt-0.5 size-3.5 shrink-0 text-danger" /> : <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-warning" />}
      <div className="min-w-0">
        {f.where && !/^TIMELINE/i.test(f.where) && <span className="mr-1 font-mono text-muted-foreground">[{f.where}]</span>}
        {f.message}
        {f.fix && <div className="mt-1 text-muted-foreground">→ {f.fix}</div>}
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
      <div key={l.id} className="ml-[96px] border-l-2 border-primary/30 pl-3">
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <span className="font-semibold text-foreground">{c?.name ?? l.speaker ?? "Narrador"}</span>
          {vo && <Badge tone="info">Voz en off</Badge>}
          {l.voice_fx && <Badge tone="warning">{VOICE_FX_LABEL[l.voice_fx]}</Badge>}
          {l.direction && <span className="italic">({l.direction})</span>}
          {t && <span className="font-mono tabular-nums">{fmtSecs(t.start)}–{fmtSecs(t.end)} s</span>}
        </div>
        <div className="mt-0.5 text-sm italic leading-snug text-foreground">«{l.text}»</div>
      </div>
    );
  };

  const block = (label: string, value: string | null | undefined, empty: string) => (
    <div className="grid grid-cols-[96px_minmax(0,1fr)] items-start gap-3">
      <div className={`${overline} pt-0.5`}>{label}</div>
      {value?.trim() ? (
        <div className="whitespace-pre-wrap text-sm leading-relaxed text-foreground/90">
          <Mentions text={value} />
        </div>
      ) : (
        <div className="text-sm text-muted-foreground/70">{empty}</div>
      )}
    </div>
  );

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2">
        <div className="text-sm font-semibold">Guion del clip</div>
        <span className="text-xs tabular-nums text-muted-foreground">{fmtSecs(duration)} s</span>
        <div className="ml-auto flex items-center gap-1">
          {!editing && (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => void runReview(!!review && !reviewStale)}
              disabled={reviewing}
              title="QA: revisa el prompt entero antes de generar (contradicciones, hora, continuidad, personajes…). No genera vídeo."
            >
              {reviewing ? <Loader2 className="animate-spin" /> : <ShieldCheck />} {reviewing ? "Revisando…" : review && !reviewStale ? "Revisar otra vez" : "Revisar escena"}
            </Button>
          )}
          {editing ? (
            <>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  setDraft(null);
                  setErrors([]);
                }}
                disabled={saving}
              >
                Cancelar
              </Button>
              <Button size="sm" onClick={() => void save()} disabled={saving}>
                {saving ? "Guardando…" : "Guardar guion"}
              </Button>
            </>
          ) : (
            <Button variant="outline" size="sm" onClick={startEdit}>
              <Pencil /> Editar guion
            </Button>
          )}
        </div>
      </div>

      {continues && (
        <div className="rounded-lg border border-border bg-surface-2/60 p-3 text-sm text-muted-foreground">
          <span className={overline}>Viene del clip {clipNumber - 1}</span>
          <div className="mt-1">
            {prevShot?.last_frame_context ? (
              <span className="text-foreground/90">{prevShot.last_frame_context}</span>
            ) : (
              <span className="text-warning">El clip anterior no tiene «así termina».</span>
            )}
          </div>
        </div>
      )}

      {(review || reviewError) && !editing && (
        <div className="space-y-2 rounded-lg border border-border bg-surface-2/60 p-3">
          {review && (
            <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
              <span className="font-semibold text-foreground">QA de la escena</span>
              <span className="tabular-nums">
                {findings.length === 0 ? "Sin problemas" : `${nBlock} bloqueo(s), ${findings.length - nBlock} aviso(s)`}
                {" · "}
                {new Date(review.checked_at).toLocaleString("es-ES", { dateStyle: "short", timeStyle: "short" })}
              </span>
              {reviewStale && <Badge tone="warning">El clip ha cambiado: vuelve a revisar</Badge>}
              {ignored && <Badge>Bloqueos ignorados</Badge>}
              {nBlock > 0 && (
                <button type="button" onClick={() => void setIgnored(!ignored)} className="ml-auto text-primary hover:underline">
                  {ignored ? "Dejar de ignorar" : "Ignorar bloqueos y generar igualmente"}
                </button>
              )}
            </div>
          )}
          {reviewError && <div className="text-xs text-danger">{reviewError}</div>}
          {findings
            .filter((f) => !beats.some((b) => findingForBeat(f, b)))
            .map((f, k) => (
              <FindingRow key={k} f={f} ignored={ignored} />
            ))}
          {nBlock > 0 && <div className="text-xs text-muted-foreground">Corrígelo en «Editar guion» o pídeselo al Director: «revisa y corrige el clip {clipNumber}».</div>}
        </div>
      )}

      {editing ? (
        <div className="space-y-2">
          <textarea
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              // Esc cancela la edición sin cerrar el panel del clip.
              if (e.key === "Escape") {
                e.stopPropagation();
                setDraft(null);
              }
              if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) void save();
            }}
            rows={Math.min(40, Math.max(14, draft.split("\n").length + 2))}
            spellCheck={false}
            autoFocus
            className="w-full resize-y rounded-lg border border-input bg-background px-3 py-2.5 font-mono text-xs leading-relaxed text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring"
          />
          {errors.map((e, i) => (
            <div key={i} className="flex items-start gap-2 rounded-lg border border-danger/30 bg-danger/10 p-2.5 text-xs text-foreground">
              <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-danger" />
              {e}
            </div>
          ))}
          <div className="text-xs leading-relaxed text-muted-foreground">
            <span className="font-mono">[0–4 s]</span> abre un tramo: qué pasa, con @alias; si alguien habla, di que habla
            (sin la frase). Debajo, cada frase como <span className="font-mono">NOMBRE: texto</span> o{" "}
            <span className="font-mono">NOMBRE (dirección): texto</span>; <span className="font-mono">(voz en off)</span> si no
            se le ve hablar. Los segundos de cada frase los pone el compilador. Solo lo nombrado con @alias en ESCENA lleva
            imagen de referencia. ⌘↵ guarda, Esc cancela.
          </div>
        </div>
      ) : (
        <div className="space-y-4" onDoubleClick={startEdit} title="Doble clic para editar el guion">
          {block("Escena", shot.description, "Sin escena: pulsa «Editar guion».")}
          {lines.filter((l) => (beatOf.get(l.id) ?? -1) < 0).map(lineRow)}

          {beats.length > 0 && (
            <div className="space-y-4">
              {beats.map((b, i) => (
                <div key={`${i}-${b.from}-${b.to}`} className="space-y-2">
                  <div className="grid grid-cols-[96px_minmax(0,1fr)] items-start gap-3">
                    <div className="pt-0.5 font-mono text-xs tabular-nums text-primary">
                      {shot.clip_kind === "scene" && <div className="font-sans font-medium">Plano {i + 1}</div>}
                      {fmtSecs(b.from)}–{fmtSecs(b.to)} s
                    </div>
                    <div className="text-sm leading-relaxed text-foreground/90">
                      {b.shot && <div className="text-xs font-medium uppercase tracking-wide text-muted-foreground"><Mentions text={b.shot} /></div>}
                      <Mentions text={b.action} />
                    </div>
                  </div>
                  {lines.filter((l) => beatOf.get(l.id) === i).map(lineRow)}
                  {findings
                    .filter((f) => findingForBeat(f, b))
                    .map((f, k) => (
                      <div key={`qa${k}`} className="ml-[108px]">
                        <FindingRow f={f} ignored={ignored} />
                      </div>
                    ))}
                  {warnings
                    .filter((w) => warningForBeat(w, b))
                    .map((w, k) => (
                      <div key={k} className="ml-[108px] flex items-start gap-2 rounded-lg border border-warning/30 bg-warning/10 p-2.5 text-xs text-foreground">
                        <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-warning" />
                        {w.replace(/^Tramo [\d.]+-[\d.]+ s: /, "")}
                      </div>
                    ))}
                </div>
              ))}
            </div>
          )}

          <div className="space-y-3 border-t border-border pt-4">
            {block("Así termina", shot.last_frame_context, "Sin «así termina»: el clip siguiente no sabrá cómo arranca.")}
            {block("Sonido", shot.sound, "Sin sonido propio (sin música: va en el montaje).")}
            {block("Rótulo", shot.on_screen_text, "Sin rótulo.")}
          </div>
        </div>
      )}
    </div>
  );
}
