"use client";
/**
 * Qué viene después del episodio: el siguiente (una salida) o las decisiones del espectador (dos o
 * más). Mismo comportamiento que el antiguo editor del nodo, con el estilo del estudio.
 */
import { ArrowRight, GitBranch, Plus, Trash2, Unlink } from "lucide-react";
import { useStudio } from "@/lib/store";
import { useAdvanced } from "@/lib/ui-mode";
import { Card, EmptyState, IconButton, SectionHeader } from "@/components/ui/primitives";
import { Button } from "@/components/ui/button";
import { EditableText } from "../fields";
import type { StoryNode } from "@/lib/types";
import { episodeOptionLabel } from "./episode-utils";

export const selectCls =
  "h-9 w-full min-w-0 rounded-lg border border-input bg-background px-3 text-sm text-foreground outline-none transition hover:border-border focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50";

const overline = "text-[11px] font-medium uppercase tracking-[0.14em] text-muted-foreground";

function useChoiceActions(node: StoryNode) {
  const graph = useStudio((s) => s.graph)!;
  const mutate = useStudio((s) => s.mutate);
  const outgoing = graph.choices.filter((c) => c.from_node_id === node.id).sort((a, b) => a.order_index - b.order_index);
  const otherNodes = graph.nodes.filter((n) => n.id !== node.id);
  const addChoice = () => {
    const target = otherNodes[0];
    if (!target) return;
    void mutate("choice", "create", { data: { from_node_id: node.id, to_node_id: target.id, label: "Nueva decisión", order_index: outgoing.length } });
  };
  const connectNext = () => {
    const target = otherNodes[0];
    if (!target) return;
    void mutate("choice", "create", { data: { from_node_id: node.id, to_node_id: target.id, label: "", order_index: 0 } });
  };
  return { graph, mutate, outgoing, otherNodes, addChoice, connectNext };
}

/** Una sola salida: «Después viene…». Con 2+ salidas remite a las decisiones. */
export function FlowEditor({ node }: { node: StoryNode }) {
  const advanced = useAdvanced();
  const { graph, mutate, outgoing, otherNodes, addChoice, connectNext } = useChoiceActions(node);
  const flow = outgoing.length === 1 ? outgoing[0] : null;

  if (outgoing.length >= 2) return <p className="text-sm text-muted-foreground">Este episodio termina con {outgoing.length} decisiones.</p>;
  if (node.is_ending) return <p className="text-sm text-muted-foreground">Es un final: después no viene nada.</p>;

  return (
    <div className="space-y-3">
      {flow ? (
        <div className="flex items-center gap-2">
          <ArrowRight className="size-4 shrink-0 text-muted-foreground" />
          <select
            aria-label="Episodio siguiente"
            value={flow.to_node_id}
            onChange={(e) => mutate("choice", "update", { id: flow.id, data: { to_node_id: e.target.value } })}
            className={selectCls}
          >
            {otherNodes.map((n) => (
              <option key={n.id} value={n.id}>
                {episodeOptionLabel(n, graph, advanced)}
              </option>
            ))}
          </select>
          <IconButton label="Desconectar" tone="danger" onClick={() => mutate("choice", "delete", { id: flow.id })}>
            <Unlink />
          </IconButton>
        </div>
      ) : (
        <Button variant="outline" size="sm" onClick={connectNext} disabled={otherNodes.length === 0}>
          <Plus /> Conectar con el siguiente episodio
        </Button>
      )}
      <Button variant="ghost" size="sm" onClick={addChoice} disabled={otherNodes.length === 0} className="-ml-3 text-muted-foreground">
        <GitBranch /> Convertir en decisión
      </Button>
    </div>
  );
}

/** Pestaña «Decisiones»: las opciones que ve el espectador al acabar el episodio. */
export function DecisionsTab({ node }: { node: StoryNode }) {
  const advanced = useAdvanced();
  const { graph, mutate, outgoing, otherNodes, addChoice } = useChoiceActions(node);
  const isBranch = outgoing.length >= 2;

  if (!isBranch) {
    return (
      <div className="space-y-6">
        <SectionHeader title="Después de este episodio" description={node.is_ending ? "Es un final de la historia." : "Sigue un único episodio. Conviértelo en decisión para que el espectador elija."} />
        <Card className="p-5">
          <FlowEditor node={node} />
        </Card>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <SectionHeader
        title="Decisiones"
        description={node.decision_prompt || "Lo que el espectador elige al acabar el episodio y a dónde le lleva cada opción."}
        actions={
          <Button variant="outline" size="sm" onClick={addChoice} disabled={otherNodes.length === 0}>
            <Plus /> Añadir decisión
          </Button>
        }
      />
      {outgoing.length === 0 ? (
        <EmptyState icon={<GitBranch />} title="Sin decisiones" description="Añade las opciones que verá el espectador." />
      ) : (
        <div className="grid grid-cols-2 gap-4">
          {outgoing.map((c, i) => (
            <Card key={c.id} className="space-y-4 p-5">
              <div className="flex items-start gap-3">
                <span className="mt-1.5 flex size-6 shrink-0 items-center justify-center rounded-full bg-primary/15 text-xs font-semibold tabular-nums text-primary">{i + 1}</span>
                <div className="min-w-0 flex-1">
                  <div className={overline}>Texto del botón</div>
                  <EditableText
                    value={c.label}
                    onSave={(v) => mutate("choice", "update", { id: c.id, data: { label: v } })}
                    placeholder="Qué elige el espectador"
                    className="mt-1.5 h-9 border-input px-3 text-sm font-medium"
                  />
                </div>
                <IconButton label="Borrar decisión" tone="danger" onClick={() => mutate("choice", "delete", { id: c.id })}>
                  <Trash2 />
                </IconButton>
              </div>
              <div className="pl-9">
                <div className={overline}>Lleva a</div>
                <select
                  aria-label="Episodio al que lleva"
                  value={c.to_node_id}
                  onChange={(e) => mutate("choice", "update", { id: c.id, data: { to_node_id: e.target.value } })}
                  className={`${selectCls} mt-1.5`}
                >
                  {graph.nodes.map((n) => (
                    <option key={n.id} value={n.id}>
                      {episodeOptionLabel(n, graph, advanced)}
                    </option>
                  ))}
                </select>
              </div>
              {advanced && (
                <div className="pl-9">
                  <div className={overline}>Efecto en las variables</div>
                  <EditableText
                    value={c.effect ?? ""}
                    onSave={(v) => mutate("choice", "update", { id: c.id, data: { effect: v } })}
                    placeholder="p. ej. confianza += 1"
                    mono
                    className="mt-1.5 h-9 border-input px-3 text-xs"
                  />
                </div>
              )}
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
