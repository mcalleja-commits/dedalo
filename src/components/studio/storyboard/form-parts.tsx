"use client";
/** Piezas de los formularios del storyboard: lista de frases (una por línea), pares «elemento · estado» y la nota. */
import { useId, useState } from "react";
import { Plus, RotateCcw, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/primitives";
import { cn } from "@/lib/utils";
import { ModalShell } from "../ModalShell";
import { inputCls, overline } from "../episode/shot-parts";

export const textareaCls =
  "w-full min-w-0 resize-y rounded-lg border border-input bg-background px-3 py-2 text-sm leading-relaxed text-foreground outline-none transition placeholder:text-muted-foreground/60 hover:border-border focus-visible:ring-2 focus-visible:ring-ring";

export { inputCls, overline };

/** Texto → lista (una frase por línea, sin vacías). */
export const toLines = (s: string): string[] =>
  s
    .split("\n")
    .map((x) => x.trim())
    .filter(Boolean);

/** Lista de frases editada como texto, una por línea. */
export function LinesField({
  label,
  hint,
  value,
  onChange,
  placeholder,
  rows = 2,
}: {
  label: string;
  hint?: string;
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  rows?: number;
}) {
  const id = useId();
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <label htmlFor={id} className={overline}>
        {label}
      </label>
      <textarea id={id} value={value} rows={rows} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} className={textareaCls} />
      {hint && <span className="text-xs text-muted-foreground">{hint}</span>}
    </div>
  );
}

/** Campo de una línea con su etiqueta. */
export function TextField({
  label,
  value,
  onChange,
  placeholder,
  list,
  className,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  list?: string;
  className?: string;
}) {
  const id = useId();
  return (
    <div className={cn("flex min-w-0 flex-col gap-1.5", className)}>
      <label htmlFor={id} className={overline}>
        {label}
      </label>
      <input id={id} value={value} list={list} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} className={inputCls} />
    </div>
  );
}

export interface Pair {
  a: string;
  b: string;
}

/** Filas de dos campos («elemento · cómo está»), con añadir y quitar. */
export function PairsField({
  label,
  hint,
  rows,
  onChange,
  placeholderA,
  placeholderB,
  addLabel,
  listA,
}: {
  label: string;
  hint?: string;
  rows: Pair[];
  onChange: (rows: Pair[]) => void;
  placeholderA: string;
  placeholderB: string;
  addLabel: string;
  listA?: string;
}) {
  const set = (i: number, patch: Partial<Pair>) => onChange(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <span className={overline}>{label}</span>
      {rows.length > 0 && (
        <div className="space-y-2">
          {rows.map((r, i) => (
            <div key={i} className="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)_auto] items-center gap-2">
              <input aria-label={`${label}: elemento ${i + 1}`} value={r.a} list={listA} placeholder={placeholderA} onChange={(e) => set(i, { a: e.target.value })} className={inputCls} />
              <input aria-label={`${label}: estado ${i + 1}`} value={r.b} placeholder={placeholderB} onChange={(e) => set(i, { b: e.target.value })} className={inputCls} />
              <IconButton label="Quitar" tone="danger" onClick={() => onChange(rows.filter((_, j) => j !== i))}>
                <Trash2 />
              </IconButton>
            </div>
          ))}
        </div>
      )}
      <div>
        <Button variant="ghost" size="sm" className="-ml-2 text-muted-foreground hover:text-foreground" onClick={() => onChange([...rows, { a: "", b: "" }])}>
          <Plus /> {addLabel}
        </Button>
      </div>
      {hint && <span className="text-xs text-muted-foreground">{hint}</span>}
    </div>
  );
}

export const pairsClean = (rows: Pair[]) => rows.map((r) => ({ a: r.a.trim(), b: r.b.trim() })).filter((r) => r.a && r.b);

/**
 * Diálogo para repetir una imagen con una nota («la ventana va a la izquierda»): la nota entra en la
 * descripción de la siguiente. `onSubmit` devuelve un error en texto o null si ha ido bien.
 */
export function NoteDialog({
  title,
  description,
  initial,
  confirmLabel,
  onSubmit,
  onClose,
}: {
  title: string;
  description: string;
  initial?: string | null;
  confirmLabel: string;
  onSubmit: (notes: string) => Promise<string | null>;
  onClose: () => void;
}) {
  const titleId = useId();
  const descId = useId();
  const [notes, setNotes] = useState(initial ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async () => {
    if (!notes.trim()) return;
    setBusy(true);
    setError(null);
    const err = await onSubmit(notes.trim());
    setBusy(false);
    if (err) setError(err);
    else onClose();
  };
  return (
    <ModalShell onClose={onClose} size="md" labelledBy={titleId} describedBy={descId}>
      <div className="flex items-start gap-3 px-5 pb-2 pt-5">
        <div className="flex size-9 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary [&_svg]:size-4">
          <RotateCcw />
        </div>
        <div className="min-w-0 flex-1 pt-1">
          <h2 id={titleId} className="text-base font-semibold text-foreground">
            {title}
          </h2>
          <p id={descId} className="mt-1.5 text-sm leading-relaxed text-muted-foreground">
            {description}
          </p>
        </div>
      </div>
      <div className="px-5 pt-2">
        <textarea
          data-autofocus
          aria-label="Nota"
          value={notes}
          rows={4}
          placeholder="Qué hay que cambiar: «la ventana va a la izquierda», «Elian lleva las gafas puestas»…"
          onChange={(e) => setNotes(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) void submit();
          }}
          className={textareaCls}
        />
        {error && <p className="mt-2 whitespace-pre-line rounded-lg border border-danger/30 bg-danger/10 px-3 py-2 text-sm text-foreground">{error}</p>}
      </div>
      <div className="flex justify-end gap-2 px-5 pb-5 pt-4">
        <Button variant="ghost" className="h-9" onClick={onClose}>
          Cancelar
        </Button>
        <Button className="h-9" disabled={busy || !notes.trim()} onClick={() => void submit()}>
          {confirmLabel}
        </Button>
      </div>
    </ModalShell>
  );
}
