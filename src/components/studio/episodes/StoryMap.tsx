"use client";
import { memo, useCallback, useMemo, useRef } from "react";
import {
  ReactFlow,
  Background,
  BackgroundVariant,
  BaseEdge,
  EdgeLabelRenderer,
  Handle,
  MarkerType,
  Panel,
  Position,
  getSmoothStepPath,
  useReactFlow,
  type Edge,
  type EdgeProps,
  type Node,
  type NodeProps,
  type ReactFlowInstance,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { Flag, LocateFixed, Maximize, Minus, Play, Plus } from "lucide-react";
import { cn } from "@/lib/utils";
import { useStudio } from "@/lib/store";
import { useAdvanced } from "@/lib/ui-mode";
import { IconButton, StatusDot } from "@/components/ui/primitives";
import { seasonLabel, sortSeasons } from "@/lib/seasons";
import type { Season, SeriesGraph } from "@/lib/types";
import { episodeMeta, episodeName, episodeTitle, type EpisodeMeta } from "./episode-meta";
import { useEpisodeActions } from "./useEpisodeActions";
import { Poster } from "./EpisodeCard";

// ───────────────────────── Layout (de izquierda a derecha) ─────────────────────────

const NODE_W = 288;
const NODE_H = 136;
const LAYER_GAP = NODE_W + 150; // hueco horizontal: cabe la etiqueta de una decisión
const ROW_GAP = NODE_H + 56;
const BAND_GAP = 96;
const BAND_PAD = 32;
const BAND_HEAD = 72;

type Pos = { x: number; y: number };

/**
 * Layout por niveles de izquierda a derecha (como una línea de tiempo): cada episodio va a la columna
 * del camino más largo que llega a él, y dentro de la columna se ordena por la posición media de sus
 * padres (así las ramas no se cruzan). Se calcula desde las decisiones, no desde posiciones guardadas.
 */
function computeLayout(graph: Pick<SeriesGraph, "nodes" | "choices">): Map<string, Pos> {
  const ids = graph.nodes.map((n) => n.id);
  const idSet = new Set(ids);
  const edges = graph.choices.filter((c) => idSet.has(c.from_node_id) && idSet.has(c.to_node_id));
  const layer = new Map<string, number>(ids.map((id) => [id, 0]));
  let changed = true;
  let guard = 0;
  while (changed && guard++ < ids.length + 5) {
    changed = false;
    for (const e of [...edges].sort((a, b) => a.order_index - b.order_index)) {
      const want = (layer.get(e.from_node_id) ?? 0) + 1;
      if (want > (layer.get(e.to_node_id) ?? 0)) {
        layer.set(e.to_node_id, want);
        changed = true;
      }
    }
  }
  const byLayer = new Map<number, string[]>();
  for (const n of graph.nodes) {
    const l = layer.get(n.id) ?? 0;
    (byLayer.get(l) ?? byLayer.set(l, []).get(l)!).push(n.id);
  }
  const parents = new Map<string, { id: string; order: number }[]>();
  for (const e of edges) (parents.get(e.to_node_id) ?? parents.set(e.to_node_id, []).get(e.to_node_id)!).push({ id: e.from_node_id, order: e.order_index });

  const row = new Map<string, number>();
  const pos = new Map<string, Pos>();
  for (const [l, list] of [...byLayer.entries()].sort((a, b) => a[0] - b[0])) {
    const key = (id: string) => {
      const ps = (parents.get(id) ?? []).filter((p) => row.has(p.id));
      if (!ps.length) return Number.POSITIVE_INFINITY;
      return ps.reduce((t, p) => t + row.get(p.id)! + p.order * 0.01, 0) / ps.length;
    };
    const ordered = [...list].sort((a, b) => key(a) - key(b));
    ordered.forEach((id, i) => {
      const r = i - (ordered.length - 1) / 2;
      row.set(id, r);
      pos.set(id, { x: l * LAYER_GAP, y: r * ROW_GAP });
    });
  }
  return pos;
}

interface Band {
  key: string;
  label: string;
  sub?: string | null;
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Con actos: cada acto es un bloque con su propio layout, uno detrás de otro (izquierda → derecha). */
function computeBandLayout(graph: SeriesGraph): { pos: Map<string, Pos>; bands: Band[] } {
  const seasons = sortSeasons(graph.seasons ?? []).filter((s) => graph.nodes.some((n) => n.season_id === s.id));
  if (seasons.length === 0) return { pos: computeLayout(graph), bands: [] };
  const groups: { season: Season | null; ids: Set<string> }[] = seasons.map((s) => ({
    season: s,
    ids: new Set(graph.nodes.filter((n) => n.season_id === s.id).map((n) => n.id)),
  }));
  const loose = graph.nodes.filter((n) => !n.season_id || !seasons.some((s) => s.id === n.season_id));
  if (loose.length) groups.push({ season: null, ids: new Set(loose.map((n) => n.id)) });

  const subs = groups.map((g) =>
    computeLayout({
      nodes: graph.nodes.filter((n) => g.ids.has(n.id)),
      choices: graph.choices.filter((c) => g.ids.has(c.from_node_id) && g.ids.has(c.to_node_id)),
    }),
  );
  const tops = subs.map((s) => Math.min(...[...s.values()].map((p) => p.y)));
  const bottoms = subs.map((s) => Math.max(...[...s.values()].map((p) => p.y)) + NODE_H);
  const top = Math.min(...tops);
  const height = Math.max(...bottoms) - top;

  const pos = new Map<string, Pos>();
  const bands: Band[] = [];
  let cursor = 0;
  groups.forEach((g, i) => {
    const sub = subs[i];
    const xs = [...sub.values()].map((p) => p.x);
    const minX = Math.min(...xs);
    const w = Math.max(...xs) + NODE_W - minX + BAND_PAD * 2;
    for (const [id, p] of sub) pos.set(id, { x: p.x - minX + cursor + BAND_PAD, y: p.y });
    bands.push({
      key: g.season?.id ?? "loose",
      label: g.season ? seasonLabel(g.season) : "Sin agrupar",
      sub: g.season?.logline ?? null,
      x: cursor,
      y: top - BAND_HEAD,
      w,
      h: height + BAND_HEAD + BAND_PAD,
    });
    cursor += w + BAND_GAP;
  });
  return { pos, bands };
}

// ───────────────────────── Nodos y aristas ─────────────────────────

type EpisodeData = { meta: EpisodeMeta; name: string; selected: boolean };
type BandData = { label: string; sub?: string | null };
type EpisodeNode = Node<EpisodeData, "episode">;
type BandNode = Node<BandData, "band">;

const hiddenHandle = { opacity: 0, width: 1, height: 1, minWidth: 0, minHeight: 0, border: 0, background: "transparent" };

const EpisodeNodeView = memo(function EpisodeNodeView({ data }: NodeProps<EpisodeNode>) {
  const { meta, name, selected } = data;
  const n = meta.node;
  const kind = n.is_start ? "start" : n.is_ending ? "ending" : "scene";
  return (
    <div
      style={{ width: NODE_W, height: NODE_H }}
      className={cn(
        "group flex cursor-pointer gap-3 rounded-xl border bg-card p-2.5 shadow-[0_8px_24px_-10px_rgba(0,0,0,0.7)] transition",
        // `!`: la regla global `* { border-color }` de globals.css va fuera de capa y taparía el color.
        kind === "start" ? "!border-primary/70" : kind === "ending" ? "!border-info/60" : "",
        "hover:!border-primary hover:bg-surface-2",
        selected && "ring-2 ring-ring ring-offset-2 ring-offset-background",
      )}
    >
      <Handle type="target" position={Position.Left} style={hiddenHandle} isConnectable={false} />
      <div className="relative h-full shrink-0 overflow-hidden rounded-md border border-border bg-surface-2" style={{ aspectRatio: "9/16" }}>
        <Poster meta={meta} compact number={/E(\d+[A-Za-z]?)$/i.exec(n.code)?.[1]?.toUpperCase() ?? null} />
      </div>
      <div className="flex min-w-0 flex-1 flex-col py-0.5">
        <div className="flex items-center gap-1.5">
          <span className="truncate text-[11px] font-medium uppercase tracking-[0.12em] text-muted-foreground">{name}</span>
          {kind === "start" && (
            <span className="inline-flex h-5 shrink-0 items-center gap-1 rounded-full border !border-primary/30 bg-primary/10 px-2 text-[11px] font-medium text-primary">
              <Play className="size-3" /> Inicio
            </span>
          )}
          {kind === "ending" && (
            <span className="inline-flex h-5 shrink-0 items-center gap-1 rounded-full border !border-info/30 bg-info/10 px-2 text-[11px] font-medium text-info">
              <Flag className="size-3" /> Final
            </span>
          )}
        </div>
        <div className="mt-1 truncate text-sm font-semibold text-foreground">{episodeTitle(n)}</div>
        {n.summary ? <p className="mt-0.5 line-clamp-2 text-xs leading-snug text-muted-foreground">{n.summary}</p> : <div className="flex-1" />}
        <div className="mt-auto pt-1">
          <StatusDot tone={meta.status.tone} pulse={meta.running} label={meta.status.label} />
        </div>
      </div>
      <Handle type="source" position={Position.Right} style={hiddenHandle} isConnectable={false} />
    </div>
  );
});

function BandNodeView({ data }: NodeProps<BandNode>) {
  return (
    <div className="pointer-events-none size-full rounded-2xl border border-dashed border-border bg-card/25 px-5 py-4">
      <div className="text-[11px] font-medium uppercase tracking-[0.14em] text-primary">{data.label}</div>
      {data.sub && <div className="mt-1 line-clamp-1 max-w-[60ch] text-xs text-muted-foreground">{data.sub}</div>}
    </div>
  );
}

type StoryEdge = Edge<{ label?: string; branch: boolean }, "story">;

function StoryEdgeView({ id, sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, data, markerEnd, style }: EdgeProps<StoryEdge>) {
  const [path, labelX, labelY] = getSmoothStepPath({ sourceX, sourceY, sourcePosition, targetX, targetY, targetPosition, borderRadius: 16 });
  return (
    <>
      <BaseEdge id={id} path={path} markerEnd={markerEnd} style={style} />
      {data?.branch && data.label && (
        <EdgeLabelRenderer>
          <div
            style={{ transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)` }}
            className="nodrag nopan pointer-events-none absolute max-w-[136px] rounded-lg border !border-primary/30 bg-popover px-2.5 py-1 text-center text-xs font-medium leading-snug text-foreground shadow-md"
          >
            <span className="line-clamp-2">{data.label}</span>
          </div>
        </EdgeLabelRenderer>
      )}
    </>
  );
}

const nodeTypes = { episode: EpisodeNodeView, band: BandNodeView };
const edgeTypes = { story: StoryEdgeView };

// ───────────────────────── Vista inicial y controles ─────────────────────────

const READABLE_ZOOM = 0.75;
const START_MAX_ZOOM = 0.9;
const PAD = 48;

/** Vista de partida legible: si todo cabe a un tamaño que se lee, ver todo; si no, empezar por el inicio. */
function initialViewport(nodes: Node[], width: number, height: number) {
  const eps = nodes.filter((n) => n.type === "episode");
  if (!eps.length || !width || !height) return null;
  const all = nodes;
  const minX = Math.min(...all.map((n) => n.position.x));
  const minY = Math.min(...all.map((n) => n.position.y));
  const maxX = Math.max(...all.map((n) => n.position.x + (n.width ?? NODE_W)));
  const maxY = Math.max(...all.map((n) => n.position.y + (n.height ?? NODE_H)));
  const gw = maxX - minX;
  const gh = maxY - minY;
  const fit = Math.min((width - PAD * 2) / gw, (height - PAD * 2) / gh, START_MAX_ZOOM);
  const zoom = fit >= READABLE_ZOOM ? fit : Math.max(READABLE_ZOOM, Math.min(START_MAX_ZOOM, (height - PAD * 2) / gh));
  const x = gw * zoom <= width - PAD * 2 ? (width - gw * zoom) / 2 - minX * zoom : PAD - minX * zoom;
  const y = gh * zoom <= height - PAD * 2 ? (height - gh * zoom) / 2 - minY * zoom : PAD - minY * zoom;
  return { x, y, zoom };
}

function MapControls({ onHome }: { onHome: () => void }) {
  const rf = useReactFlow();
  return (
    <Panel position="bottom-right" className="!m-4">
      <div className="flex items-center gap-0.5 rounded-lg border border-border bg-popover/95 p-1 shadow-lg backdrop-blur">
        <IconButton label="Alejar" onClick={() => void rf.zoomOut({ duration: 200 })}>
          <Minus />
        </IconButton>
        <IconButton label="Acercar" onClick={() => void rf.zoomIn({ duration: 200 })}>
          <Plus />
        </IconButton>
        <span className="mx-0.5 h-5 w-px bg-border" />
        <IconButton label="Ver todo el mapa" onClick={() => void rf.fitView({ padding: 0.12, duration: 300 })}>
          <Maximize />
        </IconButton>
        <IconButton label="Volver al inicio" onClick={onHome}>
          <LocateFixed />
        </IconButton>
      </div>
    </Panel>
  );
}

function Legend() {
  return (
    <Panel position="bottom-left" className="!m-4">
      <div className="flex items-center gap-4 rounded-lg border border-border bg-popover/95 px-3 py-2 text-xs text-muted-foreground shadow-lg backdrop-blur">
        <span className="inline-flex items-center gap-1.5">
          <span className="size-2 rounded-full bg-primary" /> Inicio
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="size-2 rounded-full bg-info" /> Final
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-0.5 w-4 rounded-full bg-primary" /> Decisión
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-0.5 w-4 rounded-full bg-muted-foreground/60" /> Continúa
        </span>
      </div>
    </Panel>
  );
}

// ───────────────────────── Mapa ─────────────────────────

/** Mapa de la historia (film interactivo): episodios como tarjetas y decisiones como flechas con su texto. */
export function StoryMap({ graph }: { graph: SeriesGraph }) {
  const advanced = useAdvanced();
  const selectedNodeId = useStudio((s) => s.selectedNodeId);
  const jobs = useStudio((s) => s.jobs);
  const { openEpisode } = useEpisodeActions();
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const rfRef = useRef<ReactFlowInstance | null>(null);

  const { nodes, edges } = useMemo(() => {
    const { pos, bands } = computeBandLayout(graph);
    const seasons = graph.seasons ?? [];
    const bandNodes: BandNode[] = bands.map((b) => ({
      id: `band:${b.key}`,
      type: "band",
      position: { x: b.x, y: b.y },
      width: b.w,
      height: b.h,
      style: { width: b.w, height: b.h },
      draggable: false,
      selectable: false,
      focusable: false,
      zIndex: -1,
      data: { label: b.label, sub: b.sub },
    }));
    const epNodes: EpisodeNode[] = graph.nodes.map((n) => ({
      id: n.id,
      type: "episode",
      position: pos.get(n.id) ?? { x: n.pos_x, y: n.pos_y },
      width: NODE_W,
      height: NODE_H,
      data: { meta: episodeMeta(n, graph, jobs), name: episodeName(n, seasons, advanced), selected: selectedNodeId === n.id },
    }));
    const outCount = new Map<string, number>();
    for (const c of graph.choices) outCount.set(c.from_node_id, (outCount.get(c.from_node_id) ?? 0) + 1);
    const edges: StoryEdge[] = graph.choices.map((c) => {
      const branch = (outCount.get(c.from_node_id) ?? 0) >= 2;
      const stroke = branch ? "var(--primary)" : "var(--muted-foreground)";
      return {
        id: c.id,
        type: "story",
        source: c.from_node_id,
        target: c.to_node_id,
        data: { label: c.label, branch },
        style: { stroke, strokeWidth: branch ? 1.75 : 1.5, opacity: branch ? 0.95 : 0.55 },
        markerEnd: { type: MarkerType.ArrowClosed, color: stroke, width: 16, height: 16 },
      };
    });
    return { nodes: [...bandNodes, ...epNodes] as Node[], edges: edges as Edge[] };
  }, [graph, jobs, advanced, selectedNodeId]);

  const goHome = useCallback(() => {
    const el = wrapRef.current;
    const rf = rfRef.current;
    if (!el || !rf) return;
    const vp = initialViewport(nodes, el.clientWidth, el.clientHeight);
    if (vp) void rf.setViewport(vp, { duration: 300 });
  }, [nodes]);

  return (
    <div ref={wrapRef} className="size-full">
      <ReactFlow
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        onInit={(rf) => {
          rfRef.current = rf;
          const el = wrapRef.current;
          const vp = el ? initialViewport(nodes, el.clientWidth, el.clientHeight) : null;
          if (vp) void rf.setViewport(vp);
        }}
        minZoom={0.25}
        maxZoom={1.5}
        panOnScroll
        zoomOnPinch
        proOptions={{ hideAttribution: true }}
        onNodeClick={(_e, n) => {
          if (n.type === "episode") openEpisode(n.id);
        }}
        nodesDraggable={false}
        nodesConnectable={false}
        elementsSelectable={false}
        colorMode="dark"
        className="!bg-transparent"
      >
        <Background variant={BackgroundVariant.Dots} color="var(--border)" gap={24} size={1.5} />
        <MapControls onHome={goHome} />
        <Legend />
      </ReactFlow>
    </div>
  );
}
