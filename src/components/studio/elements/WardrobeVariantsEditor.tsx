"use client";
import { useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { FieldLabel } from "../fields";

export interface WardrobeVariantInput {
  name: string;
  wardrobe: string;
}

/**
 * Lista editable de vestuarios alternativos (nombre + descripción), con añadir/quitar.
 * `onChange` se llama al AÑADIR/QUITAR (inmediato) y al salir de un campo de texto (blur), nunca en
 * cada tecla: así, usada sobre un personaje ya creado, no dispara `update_character` por cada letra.
 * Mantiene su propio buffer mientras se edita; si el padre necesita refrescarlo desde fuera (p. ej.
 * tras aplicar una propuesta de "Mejorar con IA"), debe remontar el componente con un `key` distinto.
 */
export function WardrobeVariantsEditor({
  value,
  onChange,
}: {
  value: WardrobeVariantInput[];
  onChange: (v: WardrobeVariantInput[]) => void;
}) {
  const [rows, setRows] = useState<WardrobeVariantInput[]>(value);
  const [draftName, setDraftName] = useState("");

  const add = () => {
    const name = draftName.trim();
    if (!name) return;
    if (rows.some((v) => v.name.trim().toLowerCase() === name.toLowerCase())) return;
    const next = [...rows, { name, wardrobe: "" }];
    setRows(next);
    onChange(next);
    setDraftName("");
  };

  const edit = (idx: number, patch: Partial<WardrobeVariantInput>) => {
    setRows((r) => r.map((v, i) => (i === idx ? { ...v, ...patch } : v)));
  };

  const commit = () => onChange(rows);

  const remove = (idx: number) => {
    const next = rows.filter((_, i) => i !== idx);
    setRows(next);
    onChange(next);
  };

  return (
    <div>
      <FieldLabel>Vestuarios alternativos</FieldLabel>
      <div className="space-y-2">
        {rows.map((v, i) => (
          <div key={i} className="flex gap-1.5 rounded-md border border-border bg-background/40 p-1.5">
            <div className="w-24 shrink-0">
              <input
                value={v.name}
                onChange={(e) => edit(i, { name: e.target.value })}
                onBlur={commit}
                placeholder="Armadura"
                className="w-full rounded border border-border bg-transparent px-1.5 py-1 text-xs font-medium outline-none focus:border-primary"
              />
            </div>
            <textarea
              value={v.wardrobe}
              onChange={(e) => edit(i, { wardrobe: e.target.value })}
              onBlur={commit}
              rows={2}
              placeholder="Prenda por prenda, con tejidos y colores…"
              className="min-w-0 flex-1 resize-none rounded border border-border bg-transparent px-1.5 py-1 text-xs outline-none focus:border-primary"
            />
            <button onClick={() => remove(i)} title="Quitar vestuario" className="shrink-0 self-start text-muted-foreground hover:text-red-400">
              <Trash2 className="size-3.5" />
            </button>
          </div>
        ))}
        <div className="flex gap-1.5">
          <input
            value={draftName}
            onChange={(e) => setDraftName(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && (e.preventDefault(), add())}
            placeholder="Nombre del nuevo vestuario (p. ej. Gala)"
            className="min-w-0 flex-1 rounded border border-border bg-transparent px-1.5 py-1 text-xs outline-none focus:border-primary"
          />
          <button onClick={add} className="flex shrink-0 items-center gap-1 rounded-md border border-border px-2 py-1 text-[11px] hover:border-primary hover:text-primary">
            <Plus className="size-3" /> Añadir
          </button>
        </div>
      </div>
    </div>
  );
}
