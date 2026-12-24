"use client";
import { useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/primitives";
import { areaCls, inputCls, Label } from "../cast/shared";

export interface WardrobeVariantInput {
  name: string;
  wardrobe: string;
}

/**
 * Lista editable de vestuarios alternativos (nombre + descripción), con añadir/quitar.
 * `onChange` se llama al AÑADIR/QUITAR (inmediato) y al salir de un campo de texto (blur), nunca en
 * cada tecla: así, usada sobre un personaje ya creado, no dispara `update_character` por cada letra.
 * `onRemove` (opcional) se llama al quitar uno con su nombre: en una ficha ya guardada hay que pedir el
 * borrado explícito (`remove_wardrobe_variants`), porque `update_character` fusiona por nombre y no
 * borra los que faltan. Si devuelve `false`, no se quita.
 * Mantiene su propio buffer mientras se edita; si el padre necesita refrescarlo desde fuera (p. ej.
 * tras aplicar una propuesta de "Mejorar con IA"), debe remontar el componente con un `key` distinto.
 */
export function WardrobeVariantsEditor({
  value,
  onChange,
  onRemove,
  label = "Otros vestuarios",
}: {
  value: WardrobeVariantInput[];
  onChange: (v: WardrobeVariantInput[]) => void;
  onRemove?: (name: string) => boolean | Promise<boolean>;
  label?: string;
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

  const remove = async (idx: number) => {
    const name = rows[idx]?.name ?? "";
    if (onRemove && !(await onRemove(name))) return;
    const next = rows.filter((_, i) => i !== idx);
    setRows(next);
    if (!onRemove) onChange(next);
  };

  return (
    <div>
      <Label>{label}</Label>
      <div className="space-y-2">
        {rows.map((v, i) => (
          <div key={i} className="flex gap-2 rounded-lg border border-border bg-card/40 p-2">
            <div className="w-40 shrink-0">
              <input
                value={v.name}
                onChange={(e) => edit(i, { name: e.target.value })}
                onBlur={commit}
                placeholder="Armadura"
                aria-label="Nombre del vestuario"
                className={`${inputCls} font-medium`}
              />
            </div>
            <textarea
              value={v.wardrobe}
              onChange={(e) => edit(i, { wardrobe: e.target.value })}
              onBlur={commit}
              rows={3}
              placeholder="Prenda por prenda, con tejidos y colores…"
              aria-label={`Descripción del vestuario ${v.name}`}
              className={`${areaCls} min-w-0 flex-1 text-xs`}
            />
            <IconButton label="Quitar vestuario" tone="danger" onClick={() => void remove(i)} className="self-start">
              <Trash2 />
            </IconButton>
          </div>
        ))}
        <div className="flex gap-2">
          <input
            value={draftName}
            onChange={(e) => setDraftName(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && (e.preventDefault(), add())}
            placeholder="Nombre del nuevo vestuario (p. ej. Gala)"
            className={`${inputCls} min-w-0 flex-1`}
          />
          <Button variant="outline" size="sm" className="h-9 px-3 text-sm" onClick={add} disabled={!draftName.trim()}>
            <Plus /> Añadir
          </Button>
        </div>
      </div>
    </div>
  );
}
