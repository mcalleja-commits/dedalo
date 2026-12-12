"use client";
import { useStudio } from "@/lib/store";
import { EditableText, EditableArea, Section } from "./fields";
import { VOICES } from "@/lib/voices";
import { Mic, MessageSquare, Trash2, Plus } from "lucide-react";
import type { StoryNode, DialogueLine, Character } from "@/lib/types";

export function DialogueEditor({ node }: { node: StoryNode }) {
  const graph = useStudio((s) => s.graph)!;
  const mutate = useStudio((s) => s.mutate);

  const lines = graph.lines.filter((l) => l.node_id === node.id).sort((a, b) => a.order_index - b.order_index);
  const chars = graph.characters;

  const effectiveVoice = (l: DialogueLine): string => {
    if (l.voice_id) return l.voice_id;
    const c = chars.find((x) => x.id === l.character_id);
    return c?.voice_id ?? "";
  };

  const addLine = (kind: "narration" | "dialogue") => {
    const firstChar = chars[0] as Character | undefined;
    mutate("line", "create", {
      data: {
        node_id: node.id,
        order_index: lines.length,
        kind,
        character_id: kind === "dialogue" ? firstChar?.id ?? null : null,
        speaker: kind === "narration" ? "Narrador" : firstChar?.name ?? null,
        text: kind === "narration" ? "Narración en off…" : "Diálogo…",
      },
    });
  };

  return (
    <Section
      icon={Mic}
      title="Narración y diálogos"
      count={lines.length}
      accent="border-l-amber-500"
      iconClass="text-amber-400"
      action={
        <>
          <button onClick={() => addLine("narration")} className="flex items-center gap-1 text-xs text-primary hover:underline"><Plus className="size-3.5" /> narración</button>
          <button onClick={() => addLine("dialogue")} className="flex items-center gap-1 text-xs text-primary hover:underline"><Plus className="size-3.5" /> diálogo</button>
        </>
      }
    >
      <div className="space-y-2">
        {lines.map((l) => (
          <div key={l.id} className={`rounded-lg border p-2 ${l.kind === "narration" ? "border-amber-500/30 bg-amber-500/5" : "border-border bg-card/40"}`}>
            <div className="flex items-center gap-1.5 text-[11px]">
              {l.kind === "narration" ? <Mic className="size-3.5 text-amber-400" /> : <MessageSquare className="size-3.5 text-primary" />}
              {l.kind === "narration" ? (
                <span className="font-medium text-amber-300">Narrador</span>
              ) : (
                <select
                  value={l.character_id ?? ""}
                  onChange={(e) => {
                    const c = chars.find((x) => x.id === e.target.value);
                    mutate("line", "update", { id: l.id, data: { character_id: e.target.value || null, speaker: c?.name ?? null } });
                  }}
                  className="rounded border border-border bg-card px-1.5 py-0.5 font-medium outline-none"
                >
                  <option value="">— personaje —</option>
                  {chars.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
              )}
              {/* Voz */}
              <select
                value={effectiveVoice(l)}
                onChange={(e) => mutate("line", "update", { id: l.id, data: { voice_id: e.target.value || null } })}
                className="ml-auto rounded border border-border bg-card px-1.5 py-0.5 text-[10px] outline-none"
                title="Voz de esta línea"
              >
                <option value="">voz del personaje</option>
                {VOICES.map((v) => <option key={v.id} value={v.id}>{v.label} · {v.note}</option>)}
              </select>
              <span className={`shrink-0 rounded-full px-1.5 py-0.5 text-[9px] ${l.status === "done" ? "bg-emerald-500/20 text-emerald-300" : l.status === "failed" ? "bg-red-500/20 text-red-300" : "bg-muted text-muted-foreground"}`}>{l.status}</span>
              <button onClick={() => mutate("line", "delete", { id: l.id })} className="shrink-0 text-muted-foreground hover:text-red-400"><Trash2 className="size-3.5" /></button>
            </div>
            <EditableArea value={l.text} onSave={(v) => mutate("line", "update", { id: l.id, data: { text: v } })} rows={2} className="mt-1.5 text-xs" />
            <EditableText value={l.direction ?? ""} onSave={(v) => mutate("line", "update", { id: l.id, data: { direction: v } })} placeholder="dirección: tono, intención (opcional)" className="mt-1 text-[10px] text-muted-foreground" />
            {l.audio_url && (
              <audio controls src={l.audio_url} className="mt-2 h-8 w-full" />
            )}
          </div>
        ))}
        {lines.length === 0 && <div className="text-[11px] text-muted-foreground/70">Sin guion hablado. Añade narración o diálogo, o pídeselo al Director.</div>}
      </div>
    </Section>
  );
}
