"use client";
/** Sencillo · qué pasa en el clip y qué se dice, en castellano y sin @alias ni prompts. */
import { useStudio } from "@/lib/store";
import { Badge } from "@/components/ui/primitives";
import { VOICE_FX, VOICE_FX_LABEL, isVoiceFx, type VoiceFx } from "@/lib/voice-fx";
import { fmtSecs } from "@/lib/clip-script";
import type { DialogueLine, Shot, StoryNode } from "@/lib/types";
import { humanize } from "./episode-utils";
import { overline } from "./shot-parts";

export function ShotSimpleView({ shot, node, lines, names }: { shot: Shot; node: StoryNode; lines: DialogueLine[]; names: Record<string, string> }) {
  const graph = useStudio((s) => s.graph)!;
  const mutate = useStudio((s) => s.mutate);
  // Cómo se oye una frase (normal, por radio, por teléfono…). En una frase del CLIP el cambio pide rehacer
  // el clip; en una voz en off se aplica al volver a montar el episodio.
  const setFx = async (l: DialogueLine, inClip: boolean, value: string) => {
    const fx: VoiceFx | null = isVoiceFx(value) ? value : null;
    if ((l.voice_fx ?? null) === fx) return;
    await mutate("line", "update", { id: l.id, data: { voice_fx: fx } });
    if (inClip && shot.clip_video_url) await mutate("shot", "update", { id: shot.id, data: { clip_stale: true } });
  };
  const beats = (node.script_doc?.scenes ?? []).flatMap((sc) => sc.beats);
  const fromScript = (shot.beat_ids ?? []).map((id) => beats.find((b) => b.id === id)).filter((b) => !!b && b.action?.trim());
  const timeline = (shot.timeline ?? []).filter((b) => b.action.trim());

  return (
    <div className="space-y-8">
      <section>
        <h3 className={overline}>Qué pasa</h3>
        <div className="mt-3 space-y-3">
          {fromScript.length > 0 ? (
            fromScript.map((b) => (
              <p key={b!.id} className="text-[15px] leading-relaxed text-foreground/90">
                {humanize(b!.action, names)}
              </p>
            ))
          ) : timeline.length > 0 ? (
            timeline.map((b, i) => (
              <div key={i} className="grid grid-cols-[64px_minmax(0,1fr)] gap-3">
                <span className="pt-0.5 text-xs tabular-nums text-muted-foreground">
                  {fmtSecs(b.from)}–{fmtSecs(b.to)} s
                </span>
                <p className="text-[15px] leading-relaxed text-foreground/90">
                  {b.shot && <span className="mr-1.5 text-xs font-medium uppercase tracking-wide text-muted-foreground">{humanize(b.shot, names)} ·</span>}
                  {humanize(b.action, names)}
                </p>
              </div>
            ))
          ) : shot.description?.trim() ? (
            <p className="text-[15px] leading-relaxed text-foreground/90">{humanize(shot.description, names)}</p>
          ) : (
            <p className="text-sm text-muted-foreground">Aún no está escrito lo que pasa en este clip.</p>
          )}
        </div>
      </section>

      <section>
        <h3 className={overline}>Diálogo</h3>
        {lines.length === 0 ? (
          <p className="mt-3 text-sm text-muted-foreground">En este clip no habla nadie.</p>
        ) : (
          <div className="mt-3 space-y-4">
            {lines.map((l) => {
              const c = l.character_id ? graph.characters.find((x) => x.id === l.character_id) : null;
              const vo = l.kind === "narration" || c?.kind === "narrator";
              return (
                <div key={l.id} className="border-l-2 border-primary/40 pl-4">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-semibold">{c?.name ?? l.speaker ?? "Narrador"}</span>
                    {vo && <Badge tone="info">Voz en off</Badge>}
                    {l.voice_fx && <Badge tone="warning">{VOICE_FX_LABEL[l.voice_fx]}</Badge>}
                    {l.direction && <span className="text-xs italic text-muted-foreground">{humanize(l.direction, names)}</span>}
                    <label className="ml-auto flex items-center gap-1.5 text-xs text-muted-foreground">
                      Cómo se oye
                      <select
                        value={l.voice_fx ?? ""}
                        onChange={(e) => void setFx(l, !vo, e.target.value)}
                        className="h-7 rounded-md border border-border bg-background px-2 text-xs text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        title={vo ? "Se aplica al volver a montar el episodio" : "Cambiarlo pide rehacer este clip"}
                      >
                        <option value="">Normal</option>
                        {VOICE_FX.map((fx) => (
                          <option key={fx} value={fx}>
                            {VOICE_FX_LABEL[fx]}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>
                  <p className="mt-1 text-[15px] leading-relaxed text-foreground">«{l.text}»</p>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {shot.on_screen_text?.trim() && (
        <section>
          <h3 className={overline}>Texto en pantalla</h3>
          <p className="mt-3 text-sm text-foreground">{shot.on_screen_text}</p>
          <p className="mt-1 text-xs text-muted-foreground">Se añade al montar el episodio.</p>
        </section>
      )}
    </div>
  );
}
