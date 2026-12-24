"use client";
import { useState } from "react";
import { ChevronDown, Eye, Plus, Trash2, UserRound } from "lucide-react";
import { useStudio } from "@/lib/store";
import { cn } from "@/lib/utils";
import { Card, IconButton } from "@/components/ui/primitives";
import type { Series } from "@/lib/types";
import { InlineArea, Overline } from "./InlineEdit";

/** «La historia»: la sinopsis de corrido, con ancho de lectura cómodo. */
export function Synopsis({ series }: { series: Series }) {
  const mutate = useStudio((s) => s.mutate);
  return (
    <section className="min-w-0">
      <h2 className="text-base font-semibold text-foreground">La historia</h2>
      <p className="mt-1 text-xs text-muted-foreground">De qué va, quién es quién, el conflicto y hacia dónde va. Escríbela tú o pídesela al Director.</p>
      <InlineArea
        value={series.synopsis ?? ""}
        onSave={(v) => mutate("series", "update", { data: { synopsis: v } })}
        label="La historia"
        rows={6}
        placeholder="Cuenta aquí la historia de corrido…"
        className="mt-4 max-w-[68ch] whitespace-pre-wrap text-[15px] leading-relaxed text-foreground/90"
      />
    </section>
  );
}

function Field({ label, value, placeholder, onSave }: { label: string; value: string; placeholder: string; onSave: (v: string) => unknown }) {
  return (
    <div>
      <Overline>{label}</Overline>
      <InlineArea value={value} onSave={onSave} label={label} placeholder={placeholder} className="mt-1 text-sm leading-relaxed text-foreground/90" />
    </div>
  );
}

/** Protagonista y lo que quiere. Solo aparece si hay algo escrito (o en una serie aún vacía, para invitar). */
export function ProtagonistCard({ series }: { series: Series }) {
  const mutate = useStudio((s) => s.mutate);
  const save = (data: Partial<Series>) => mutate("series", "update", { data });
  return (
    <Card className="p-5">
      <div className="flex items-center gap-2 text-sm font-semibold text-foreground">
        <UserRound className="size-4 text-primary" /> Protagonista
      </div>
      <div className="mt-4 space-y-4">
        <Field label="Quién es" value={series.protagonist ?? ""} placeholder="Nombre, edad y lo que le define" onSave={(v) => save({ protagonist: v })} />
        <Field label="Lo que quiere" value={series.protagonist_desire ?? ""} placeholder="Qué persigue y por qué le importa" onSave={(v) => save({ protagonist_desire: v })} />
      </div>
    </Card>
  );
}

/**
 * Secreto, pistas y verdad final: son spoilers, así que van plegados bajo «Lo que el espectador
 * descubrirá». Al abrir se pueden editar.
 */
export function RevealCard({ series }: { series: Series }) {
  const mutate = useStudio((s) => s.mutate);
  const [open, setOpen] = useState(false);
  const save = (data: Partial<Series>) => mutate("series", "update", { data });
  const clues = Array.isArray(series.clues) ? series.clues : [];
  const setClue = (i: number, v: string) => {
    const next = [...clues];
    if (v) next[i] = v;
    else next.splice(i, 1);
    return save({ clues: next });
  };
  return (
    <Card className="overflow-hidden">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className="flex w-full items-start gap-3 p-5 text-left transition hover:bg-card focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      >
        <Eye className="mt-0.5 size-4 shrink-0 text-primary" />
        <div className="min-w-0 flex-1">
          <div className="text-sm font-semibold text-foreground">Lo que el espectador descubrirá</div>
          <p className="mt-1 text-xs text-muted-foreground">
            {open ? "El secreto, las pistas y la verdad final." : "Contiene el giro de la historia. Ábrelo cuando quieras verlo."}
          </p>
        </div>
        <ChevronDown className={cn("mt-0.5 size-4 shrink-0 text-muted-foreground transition-transform", open && "rotate-180")} />
      </button>
      {open && (
        <div className="space-y-5 border-t border-border px-5 pb-5 pt-4">
          <Field label="El secreto" value={series.secret ?? ""} placeholder="Lo que se oculta y sostiene la intriga" onSave={(v) => save({ secret: v })} />
          <div>
            <Overline>Las pistas</Overline>
            <ol className="mt-1 space-y-1">
              {clues.map((c, i) => (
                <li key={i} className="group flex items-start gap-2">
                  <span className="w-5 shrink-0 pt-[7px] text-right text-xs tabular-nums text-muted-foreground">{i + 1}.</span>
                  <div className="min-w-0 flex-1">
                    <InlineArea value={c} onSave={(v) => setClue(i, v)} label={`Pista ${i + 1}`} className="text-sm leading-relaxed text-foreground/90" />
                  </div>
                  <IconButton label="Quitar esta pista" tone="danger" size="sm" className="mt-0.5 opacity-0 group-hover:opacity-100 focus-visible:opacity-100" onClick={() => void setClue(i, "")}>
                    <Trash2 />
                  </IconButton>
                </li>
              ))}
            </ol>
            <button
              type="button"
              onClick={() => void save({ clues: [...clues, "Nueva pista"] })}
              className="mt-2 inline-flex h-8 items-center gap-1.5 rounded-md px-2 text-xs font-medium text-muted-foreground transition hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <Plus className="size-3.5" /> Añadir pista
            </button>
          </div>
          <Field label="La verdad" value={series.truth ?? ""} placeholder="Cómo se resuelve el secreto al final" onSave={(v) => save({ truth: v })} />
        </div>
      )}
    </Card>
  );
}
