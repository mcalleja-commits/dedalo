"use client";
import { Plus, Trash2 } from "lucide-react";
import { useStudio } from "@/lib/store";
import { Card, IconButton } from "@/components/ui/primitives";
import { Button } from "@/components/ui/button";
import type { Variable } from "@/lib/types";
import { InlineArea, InlineText } from "./InlineEdit";

/**
 * Variables de la historia (solo Avanzado): el estado invisible que cambian las decisiones y que
 * decide qué opciones o finales se ven. Antes vivían en el panel derecho (Inspector).
 */
export function VariablesBlock({ variables }: { variables: Variable[] }) {
  const mutate = useStudio((s) => s.mutate);
  const askConfirm = useStudio((s) => s.askConfirm);
  const up = (id: string, data: Partial<Variable>) => mutate("variable", "update", { id, data });
  const remove = async (v: Variable) => {
    const ok = await askConfirm({ title: "Borrar variable", message: `¿Borrar «${v.name}»? Las decisiones que la usan dejarán de cambiarla.`, confirmLabel: "Borrar" });
    if (ok) await mutate("variable", "delete", { id: v.id });
  };
  return (
    <section className="space-y-4">
      <div className="flex items-end gap-4">
        <div className="min-w-0 flex-1">
          <h2 className="flex items-center gap-2 text-base font-semibold text-foreground">
            Variables
            <span className="text-sm font-normal tabular-nums text-muted-foreground">{variables.length}</span>
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">El estado invisible que cambian las decisiones (efectos como <code className="font-mono text-xs">confianza+=1</code>) y que muestra u oculta opciones.</p>
        </div>
        <Button variant="outline" size="sm" className="h-9 shrink-0" onClick={() => void mutate("variable", "create", { data: { name: "nueva_variable", initial_value: "0" } })}>
          <Plus /> Añadir variable
        </Button>
      </div>
      {variables.length === 0 ? (
        <p className="rounded-xl border border-dashed border-border px-5 py-6 text-center text-sm text-muted-foreground">Sin variables. La historia avanza solo por las decisiones.</p>
      ) : (
        <Card className="divide-y divide-border">
          <div className="grid grid-cols-[minmax(0,14rem)_8rem_minmax(0,1fr)_2rem] items-center gap-3 px-4 py-2 text-[11px] font-medium uppercase tracking-[0.14em] text-muted-foreground">
            <span>Nombre</span>
            <span>Valor inicial</span>
            <span>Qué representa</span>
            <span />
          </div>
          {variables.map((v) => (
            <div key={v.id} className="grid grid-cols-[minmax(0,14rem)_8rem_minmax(0,1fr)_2rem] items-start gap-3 px-4 py-2">
              <InlineText value={v.name} onSave={(nv) => nv && up(v.id, { name: nv })} label="Nombre de la variable" className="font-mono text-sm text-primary" />
              <InlineText value={v.initial_value ?? ""} onSave={(nv) => up(v.id, { initial_value: nv })} label="Valor inicial" placeholder="0" className="font-mono text-sm tabular-nums" />
              <InlineArea value={v.description ?? ""} onSave={(nv) => up(v.id, { description: nv })} label="Qué representa" placeholder="Qué representa" className="text-sm leading-relaxed text-muted-foreground" />
              <IconButton label={`Borrar ${v.name}`} tone="danger" onClick={() => void remove(v)}>
                <Trash2 />
              </IconButton>
            </div>
          ))}
        </Card>
      )}
    </section>
  );
}
