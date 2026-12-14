"use client";
import { useStudio } from "@/lib/store";
import { Variable as VarIcon, Clapperboard, Plus, Trash2, Image as ImageIcon } from "lucide-react";
import { EditableText, EditableArea, FieldLabel } from "./fields";

export function Inspector() {
  const graph = useStudio((s) => s.graph);
  const mutate = useStudio((s) => s.mutate);

  if (!graph) {
    return <div className="p-4 text-sm text-muted-foreground">Sin serie activa todavía.</div>;
  }

  const s = graph.series;

  return (
    <div className="flex h-full flex-col overflow-y-auto">
      {/* Serie (editable) */}
      <div className="border-b border-border p-4">
        <div className="flex items-center gap-2 text-xs uppercase tracking-wider text-muted-foreground">
          <Clapperboard className="size-3.5" /> Serie
        </div>
        <EditableText value={s.title} onSave={(v) => mutate("series", "update", { data: { title: v } })} className="mt-1 text-lg font-semibold" />
        {/* Logline/género/tono con textarea que crece: así el texto se ve completo, sin truncar ni scroll horizontal. */}
        <div className="mt-1">
          <FieldLabel>Resumen (logline)</FieldLabel>
          <EditableArea value={s.logline ?? ""} onSave={(v) => mutate("series", "update", { data: { logline: v } })} rows={2} placeholder="Una línea que resume la serie" className="text-sm" />
        </div>
        <div className="mt-2 grid grid-cols-2 gap-2">
          <div>
            <FieldLabel>Género</FieldLabel>
            <EditableArea value={s.genre ?? ""} onSave={(v) => mutate("series", "update", { data: { genre: v } })} rows={1} placeholder="terror…" className="text-xs" />
          </div>
          <div>
            <FieldLabel>Tono</FieldLabel>
            <EditableArea value={s.tone ?? ""} onSave={(v) => mutate("series", "update", { data: { tone: v } })} rows={1} placeholder="opresivo…" className="text-xs" />
          </div>
        </div>
        <div className="mt-2 flex items-center gap-2 text-xs">
          <span className="text-muted-foreground">Estado:</span>
          <select
            value={s.status}
            onChange={(e) => mutate("series", "update", { data: { status: e.target.value } })}
            className="rounded-md border border-border bg-card px-2 py-1 outline-none"
          >
            {["draft", "writing", "producing", "ready", "published"].map((o) => <option key={o} value={o}>{o}</option>)}
          </select>
        </div>
        {/* Portada (key art): clic para abrirla a tamaño completo en una pestaña nueva. */}
        <div className="mt-3">
          <FieldLabel>Portada</FieldLabel>
          {s.cover_url ? (
            <a href={s.cover_url} target="_blank" rel="noreferrer" title="Abrir la portada en una pestaña nueva" className="block">
              {/* eslint-disable-next-line @next/next/no-img-element -- URL externa del CDN */}
              <img
                src={s.cover_url}
                alt={`Portada de «${s.title}»`}
                loading="lazy"
                className="max-h-80 w-full rounded-lg border border-border bg-black/30 object-contain transition-opacity hover:opacity-90"
              />
            </a>
          ) : (
            <div className="flex items-center gap-2 rounded-lg border border-dashed border-border px-3 py-3 text-xs text-muted-foreground">
              <ImageIcon className="size-4 shrink-0" /> Sin portada todavía. Pídesela al Director (paso «Portada»).
            </div>
          )}
        </div>
      </div>

      {/* El nodo se edita en su vista ampliada: clic en un nodo del grafo para abrirla. */}
      <div className="border-b border-border p-4 text-sm text-muted-foreground">
        Haz clic en un nodo del grafo para abrir su escena, decisiones y planos a pantalla completa. Arrastra los nodos para colocarlos.
      </div>

      {/* Variables */}
      <div className="p-4">
        <div className="mb-2 flex items-center justify-between">
          <div className="flex items-center gap-1.5 text-xs uppercase tracking-wider text-muted-foreground"><VarIcon className="size-3.5" /> Variables ({graph.variables.length})</div>
          <button onClick={() => mutate("variable", "create", { data: { name: "nueva_var", initial_value: "0" } })} className="flex items-center gap-1 text-xs text-primary hover:underline"><Plus className="size-3.5" /> añadir</button>
        </div>
        <div className="space-y-2">
          {graph.variables.map((v) => (
            <div key={v.id} className="rounded-lg border border-border bg-card/40 p-2">
              <div className="flex items-center gap-1">
                <EditableText value={v.name} onSave={(nv) => mutate("variable", "update", { id: v.id, data: { name: nv } })} mono className="text-xs text-primary" />
                <span className="text-muted-foreground">=</span>
                <EditableText value={v.initial_value ?? ""} onSave={(nv) => mutate("variable", "update", { id: v.id, data: { initial_value: nv } })} className="w-16 text-xs" />
                <button onClick={() => mutate("variable", "delete", { id: v.id })} className="shrink-0 text-muted-foreground hover:text-red-400"><Trash2 className="size-3.5" /></button>
              </div>
              <EditableText value={v.description ?? ""} onSave={(nv) => mutate("variable", "update", { id: v.id, data: { description: nv } })} placeholder="qué representa" className="text-[11px] text-muted-foreground" />
            </div>
          ))}
          {graph.variables.length === 0 && <div className="text-[11px] text-muted-foreground/70">Sin variables. Son el estado invisible que ramifica la historia.</div>}
        </div>
      </div>
    </div>
  );
}
