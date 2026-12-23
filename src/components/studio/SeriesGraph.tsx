"use client";
import { useMemo } from "react";
import {
  ReactFlow, Background, Controls, Panel,
  type Node, type Edge, MarkerType,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { Plus } from "lucide-react";
import { useStudio } from "@/lib/store";
import { isActiveJobStatus } from "@/lib/types";
import type { SeriesGraph as SeriesGraphType, Season } from "@/lib/types";
import { episodeLabel, nextEpisodeNumber, seasonLabel, sortSeasons } from "@/lib/seasons";

// Espaciado del layout automático (jerárquico por niveles).
const NODE_W = 230;
const H_GAP = 300; // separación horizontal entre nodos de un mismo nivel
const V_GAP = 230; // separación vertical entre niveles

/**
 * Layout jerárquico por niveles (como un árbol/diagrama de flujo), calculado desde las
 * ramificaciones (choices), no desde posiciones guardadas. Cada nodo baja a la fila del
 * camino más largo que llega a él (longest-path layering), y cada fila se centra. Así las
 * ramas se abren y se ven ordenadas aunque el Director las creara apretadas.
 */
function computeLayout(graph: Pick<SeriesGraphType, "nodes" | "choices">): Map<string, { x: number; y: number }> {
  const ids = graph.nodes.map((n) => n.id);
  const idSet = new Set(ids);
  const edges = graph.choices.filter((c) => idSet.has(c.from_node_id) && idSet.has(c.to_node_id));

  const indeg = new Map<string, number>(ids.map((id) => [id, 0]));
  for (const e of edges) indeg.set(e.to_node_id, (indeg.get(e.to_node_id) ?? 0) + 1);

  // Nivel inicial: nodos is_start, o los que no tienen aristas entrantes.
  const starts = graph.nodes.filter((n) => n.is_start).map((n) => n.id);
  const roots = starts.length ? starts : ids.filter((id) => (indeg.get(id) ?? 0) === 0);

  const layer = new Map<string, number>(ids.map((id) => [id, 0]));
  for (const id of roots) layer.set(id, 0);

  // Relajación tipo longest-path: un hijo cae por debajo de TODOS sus padres. Tolerante a ciclos.
  let changed = true;
  let guard = 0;
  while (changed && guard++ < ids.length + 5) {
    changed = false;
    for (const e of edges) {
      const want = (layer.get(e.from_node_id) ?? 0) + 1;
      if (want > (layer.get(e.to_node_id) ?? 0)) {
        layer.set(e.to_node_id, want);
        changed = true;
      }
    }
  }

  // Agrupa por nivel, preservando el orden de aparición para reducir cruces.
  const byLayer = new Map<number, string[]>();
  for (const n of graph.nodes) {
    const l = layer.get(n.id) ?? 0;
    (byLayer.get(l) ?? byLayer.set(l, []).get(l)!).push(n.id);
  }

  const pos = new Map<string, { x: number; y: number }>();
  for (const [l, row] of [...byLayer.entries()].sort((a, b) => a[0] - b[0])) {
    row.forEach((id, i) => {
      // centra la fila alrededor de x=0: nodo i en i*H_GAP, desplazado media fila a la izquierda
      const x = i * H_GAP - ((row.length - 1) * H_GAP) / 2;
      pos.set(id, { x, y: l * V_GAP });
    });
  }
  return pos;
}

// Bandas de temporada/acto: cada una es una columna con su propio layout, una al lado de otra.
const BAND_GAP = 120; // separación horizontal entre bandas
const BAND_PAD = 36; // margen interior de la banda alrededor de sus episodios
const BAND_HEAD = 64; // alto de la cabecera (título de la temporada)
const NODE_H = 110; // alto aproximado de una tarjeta de episodio

interface Band {
  key: string;
  label: string;
  sub?: string | null;
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * Layout por temporadas: agrupa los episodios por `season_id` (y «sin agrupar» al final), calcula el
 * layout jerárquico de cada grupo con sus propias decisiones y coloca los grupos en columnas. Sin
 * temporadas/actos, es el layout de siempre.
 */
function computeSeasonLayout(graph: SeriesGraphType): { pos: Map<string, { x: number; y: number }>; bands: Band[] } {
  const seasons = sortSeasons(graph.seasons ?? []).filter((s) => graph.nodes.some((n) => n.season_id === s.id));
  if (seasons.length === 0) return { pos: computeLayout(graph), bands: [] };
  const groups: { season: Season | null; ids: Set<string> }[] = seasons.map((s) => ({
    season: s,
    ids: new Set(graph.nodes.filter((n) => n.season_id === s.id).map((n) => n.id)),
  }));
  const loose = graph.nodes.filter((n) => !n.season_id || !seasons.some((s) => s.id === n.season_id));
  if (loose.length) groups.push({ season: null, ids: new Set(loose.map((n) => n.id)) });

  const pos = new Map<string, { x: number; y: number }>();
  const bands: Band[] = [];
  let cursor = 0;
  for (const g of groups) {
    const sub = computeLayout({
      nodes: graph.nodes.filter((n) => g.ids.has(n.id)),
      choices: graph.choices.filter((c) => g.ids.has(c.from_node_id) && g.ids.has(c.to_node_id)),
    });
    const xs = [...sub.values()].map((p) => p.x);
    const ys = [...sub.values()].map((p) => p.y);
    const minX = Math.min(...xs);
    const maxX = Math.max(...xs) + NODE_W;
    const maxY = Math.max(...ys) + NODE_H;
    const dx = cursor + BAND_PAD - minX;
    for (const [id, p] of sub) pos.set(id, { x: p.x + dx, y: p.y + BAND_HEAD });
    const w = maxX - minX + BAND_PAD * 2;
    bands.push({
      key: g.season?.id ?? "loose",
      label: g.season ? seasonLabel(g.season) : "Sin agrupar",
      sub: g.season?.logline ?? null,
      x: cursor,
      y: -BAND_PAD,
      w,
      h: maxY + BAND_HEAD + BAND_PAD * 2,
    });
    cursor += w + BAND_GAP;
  }
  return { pos, bands };
}

export function SeriesGraph() {
  const graph = useStudio((s) => s.graph);
  const selectNode = useStudio((s) => s.selectNode);
  const selectedNodeId = useStudio((s) => s.selectedNodeId);
  const mutate = useStudio((s) => s.mutate);
  const setNodeModal = useStudio((s) => s.setNodeModal);
  const jobs = useStudio((s) => s.jobs); // cola en vivo (polling): para la luz "generando…"

  // Seleccionar un nodo abre directamente su vista ampliada (sin editor en la barra lateral).
  const openNode = (id: string) => {
    selectNode(id);
    setNodeModal(true);
  };

  const { nodes, edges } = useMemo(() => {
    if (!graph) return { nodes: [] as Node[], edges: [] as Edge[] };
    const { pos: layout, bands } = computeSeasonLayout(graph);
    const seasons = graph.seasons ?? [];
    const bandNodes: Node[] = bands.map((b) => ({
      id: `band:${b.key}`,
      position: { x: b.x, y: b.y },
      width: b.w,
      height: b.h,
      draggable: false,
      selectable: false,
      focusable: false,
      zIndex: -1,
      data: {
        label: (
          <div className="pointer-events-none text-left">
            <div className="text-[11px] font-semibold uppercase tracking-[0.18em] text-[color:var(--primary)]">{b.label}</div>
            {b.sub ? <div className="mt-0.5 line-clamp-1 text-[11px] text-[color:var(--muted-foreground)]">{b.sub}</div> : null}
          </div>
        ),
      },
      style: {
        width: b.w,
        height: b.h,
        background: "color-mix(in oklch, var(--card) 35%, transparent)",
        border: "1px dashed var(--border)",
        borderRadius: 18,
        padding: "14px 18px",
        boxShadow: "none",
        color: "var(--foreground)",
      },
    }));
    const nodes: Node[] = graph.nodes.map((n) => {
      const kind = n.is_start ? "start" : n.is_ending ? "ending" : "scene";
      const border =
        kind === "start" ? "var(--primary)" : kind === "ending" ? "oklch(0.7 0.13 300)" : "var(--border)";
      // Luz de estado del clip de la escena:
      //  · verde parpadeando = hay un job (fotograma/vídeo/merge) de esta escena en curso
      //  · verde fijo        = la escena ya tiene su clip final montado (node.clip_video_url)
      //  · ámbar             = pendiente (aún sin clip final)
      const nodeShots = graph.shots.filter((s) => s.node_id === n.id);
      const shotIds = new Set(nodeShots.map((s) => s.id));
      const running = jobs.some(
        (j) =>
          (j.node_id === n.id || (!!j.shot_id && shotIds.has(j.shot_id))) &&
          isActiveJobStatus(j.status),
      );
      const hasFinal = !!n.clip_video_url;
      const clipColor = running || hasFinal ? "text-emerald-400" : "text-amber-400";
      const clipTitle = running ? "generando…" : hasFinal ? "clip final listo" : "clip pendiente";

      const p = layout.get(n.id) ?? { x: n.pos_x, y: n.pos_y };
      return {
        id: n.id,
        position: p,
        width: NODE_W,
        data: {
          label: (
            <div className="text-left" style={{ width: NODE_W - 20 }}>
              <div className="flex items-center justify-between gap-1 text-[10px] uppercase tracking-wider text-[color:var(--primary)]">
                <span>{episodeLabel(n, seasons)}{n.is_start ? " · inicio" : n.is_ending ? " · final" : ""}</span>
                <span title={clipTitle} className={`${clipColor}${running ? " animate-pulse" : ""}`}>●</span>
              </div>
              <div className="mt-0.5 truncate text-[13px] font-semibold">{n.title || n.ending_label || "(sin título)"}</div>
              {n.summary ? <div className="mt-1 line-clamp-2 text-[11px] text-[color:var(--muted-foreground)]">{n.summary}</div> : null}
            </div>
          ),
        },
        style: {
          background: "var(--card)",
          color: "var(--foreground)",
          border: `1.5px solid ${selectedNodeId === n.id ? "var(--primary)" : border}`,
          borderRadius: 12,
          padding: 10,
          width: NODE_W,
          boxShadow: selectedNodeId === n.id ? "0 0 0 3px var(--ring)" : "0 6px 18px rgba(0,0,0,.35)",
        },
      };
    });
    // Grado de salida por nodo: 1 salida = flujo lineal (flecha simple, sin etiqueta);
    // 2+ = ramificación (decisiones, con su etiqueta).
    const outCount = new Map<string, number>();
    for (const c of graph.choices) outCount.set(c.from_node_id, (outCount.get(c.from_node_id) ?? 0) + 1);

    const edges: Edge[] = graph.choices.map((c) => {
      const isBranch = (outCount.get(c.from_node_id) ?? 0) >= 2;
      const stroke = isBranch ? "var(--primary)" : "var(--muted-foreground)";
      return {
        id: c.id,
        source: c.from_node_id,
        target: c.to_node_id,
        // Solo las ramificaciones llevan etiqueta de decisión; el flujo lineal es una flecha limpia.
        label: isBranch ? c.label : undefined,
        type: "smoothstep",
        pathOptions: { borderRadius: 18 },
        labelStyle: { fill: "var(--foreground)", fontSize: 11, fontWeight: 500 },
        labelBgStyle: { fill: "var(--popover)", fillOpacity: 0.92 },
        labelBgPadding: [6, 3] as [number, number],
        labelBgBorderRadius: 6,
        style: { stroke, strokeWidth: isBranch ? 1.75 : 1.5, opacity: isBranch ? 1 : 0.8 },
        markerEnd: { type: MarkerType.ArrowClosed, color: stroke, width: 18, height: 18 },
      };
    });
    return { nodes: [...bandNodes, ...nodes], edges };
  }, [graph, selectedNodeId, jobs]);

  const addNode = async () => {
    const n = (graph?.nodes.length ?? 0) + 1;
    // Serie lineal con temporadas: el nodo nuevo va a la última temporada, con el siguiente número.
    const last = sortSeasons((graph?.seasons ?? []).filter((s) => s.kind === "season")).at(-1);
    const seasonData = graph?.series.format === "linear" && last
      ? { season_id: last.id, episode_number: nextEpisodeNumber(last.id, graph.nodes) }
      : {};
    const row = (await mutate("node", "create", {
      data: { code: `N${n}`, title: "Nueva escena", pos_x: 0, pos_y: 0, ...seasonData },
    })) as { id: string } | null;
    if (row?.id) openNode(row.id);
  };

  if (!graph) {
    return (
      <div className="flex h-full items-center justify-center text-sm text-muted-foreground">
        El grafo de tu historia aparecerá aquí a medida que el Director lo construya.
      </div>
    );
  }

  return (
    <ReactFlow
      nodes={nodes}
      edges={edges}
      fitView
      fitViewOptions={{ padding: 0.2 }}
      minZoom={0.2}
      proOptions={{ hideAttribution: true }}
      onNodeClick={(_e, n) => {
        if (!n.id.startsWith("band:")) openNode(n.id);
      }}
      nodesDraggable={false}
      nodesConnectable={false}
    >
      <Background color="oklch(0.3 0.015 285)" gap={22} />
      <Controls showInteractive={false} />
      <Panel position="top-right">
        <button
          onClick={addNode}
          className="flex items-center gap-1.5 rounded-lg border border-border bg-card/90 px-3 py-1.5 text-xs font-medium text-foreground shadow-lg backdrop-blur transition hover:border-primary hover:text-primary"
        >
          <Plus className="size-3.5" /> Nodo
        </button>
      </Panel>
    </ReactFlow>
  );
}
