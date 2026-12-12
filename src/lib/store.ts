"use client";
import { create } from "zustand";
import type { SeriesGraph, Job } from "@/lib/types";
import type { DirectorEvent } from "@/lib/director/events";

export interface ToolCall {
  id: string;
  name: string;
  input: Record<string, unknown>;
  ok: boolean;
  summary: string;
  timestamp: number;
  durationMs?: number; // cuánto tardó esta herramienta
}

export interface ChatLine {
  id: string;
  role: "user" | "assistant" | "tool" | "system";
  text: string;
  ok?: boolean;
  thinking?: boolean; // si está en modo razonamiento
  tools?: ToolCall[]; // herramientas ejecutadas en este turno
  toolsStartTime?: number; // cuando empezaron las tools
  toolsEndTime?: number; // cuando terminó el turno (congela el cronómetro "Trabajó Xs")
}

interface PendingOptions {
  question: string;
  options: { label: string; description?: string }[];
}

export type StudioView = "graph" | "script" | "characters" | "locations" | "history" | "player";

export interface HistoryTurn {
  id: string;
  role: string;
  at: string;
  text: string;
  thinking: string;
  tools: { name: string; input: unknown }[];
}

export type EditEntity = "series" | "node" | "choice" | "character" | "location" | "variable" | "shot" | "line" | "job";
export type EditOp = "create" | "update" | "delete";

interface StudioState {
  seriesId: string | null;
  sessionId: string | null;
  graph: SeriesGraph | null;
  chat: ChatLine[];
  options: PendingOptions | null;
  streaming: boolean;
  cost: number;
  selectedNodeId: string | null;
  view: StudioView;
  history: HistoryTurn[];
  // El Lightbox puede abrir una sola imagen (src/caption) o un conjunto navegable (items + index)
  // para recorrerlo con flechas ‹ › dentro del modal.
  lightbox: { src: string; caption?: string; items?: { src: string; caption?: string }[]; index?: number } | null;
  initialType: string | null;
  nodeModalOpen: boolean;
  jobs: Job[]; // cola de producción del proyecto activo (se refresca con el polling)
  confirmState: { title?: string; message: string; confirmLabel?: string; resolve: (v: boolean) => void } | null;
  // Controlador para abortar el stream SSE del Director en curso (al navegar/reset). Abortar el
  // fetch del cliente NO mata el run: vive en el hub del servidor y se puede reenganchar.
  streamCtl: AbortController | null;

  setSeries: (id: string | null) => void;
  setNodeModal: (open: boolean) => void;
  setJobs: (jobs: Job[]) => void;
  askConfirm: (opts: { title?: string; message: string; confirmLabel?: string }) => Promise<boolean>;
  resolveConfirm: (v: boolean) => void;
  selectNode: (id: string | null) => void;
  setView: (v: StudioView) => void;
  setLightbox: (lb: { src: string; caption?: string; items?: { src: string; caption?: string }[]; index?: number } | null) => void;
  setInitialType: (t: string | null) => void;
  resetStudio: () => void;
  loadGraph: (id: string) => Promise<void>;
  reloadGraph: () => Promise<void>;
  loadHistory: () => Promise<void>;
  mutate: (entity: EditEntity, op: EditOp, args: { id?: string; data?: Record<string, unknown> }) => Promise<unknown>;
  send: (text: string) => Promise<void>;
  // Restaura el hilo del chat (burbujas + sessionId) de la sesión más reciente al abrir el proyecto.
  loadChat: (seriesId: string) => Promise<void>;
  // Al volver a un proyecto, reengancha el stream si el Director sigue trabajando (muestra "Trabajando").
  resumeIfActive: () => Promise<void>;
}

let uid = 0;
const nid = () => `l${Date.now()}_${uid++}`;

export const useStudio = create<StudioState>((set, get) => ({
  seriesId: null,
  sessionId: null,
  graph: null,
  chat: [],
  options: null,
  streaming: false,
  cost: 0,
  selectedNodeId: null,
  view: "graph",
  history: [],
  lightbox: null,
  initialType: null,
  nodeModalOpen: false,
  jobs: [],
  confirmState: null,
  streamCtl: null,

  setSeries: (id) => set({ seriesId: id, selectedNodeId: null, history: [] }),
  setNodeModal: (open) => set({ nodeModalOpen: open }),
  setJobs: (jobs) => set({ jobs }),
  askConfirm: (opts) => new Promise<boolean>((resolve) => set({ confirmState: { ...opts, resolve } })),
  resolveConfirm: (v) => {
    const c = get().confirmState;
    if (c) c.resolve(v);
    set({ confirmState: null });
  },
  // Limpia TODO el estado del proyecto activo. Clave para no arrastrar datos (graph, chat,
  // sesión) de un proyecto a otro ni al abrir uno nuevo (el store es un singleton de módulo).
  resetStudio: () => {
    // Corta el stream del cliente anterior (si lo había) para no duplicar el consumo al reenganchar.
    // El run NO muere: sigue en el hub del servidor hasta que termine.
    get().streamCtl?.abort();
    set({
      seriesId: null,
      sessionId: null,
      graph: null,
      chat: [],
      options: null,
      cost: 0,
      selectedNodeId: null,
      history: [],
      initialType: null,
      view: "graph",
      nodeModalOpen: false,
      jobs: [],
      confirmState: null,
      streaming: false,
      streamCtl: null,
    });
  },
  selectNode: (id) => set({ selectedNodeId: id }),
  setLightbox: (lb) => set({ lightbox: lb }),
  setInitialType: (t) => set({ initialType: t }),
  setView: (v) => {
    set({ view: v });
    if (v === "history") void get().loadHistory();
  },

  async loadGraph(id) {
    const res = await fetch(`/api/series/${id}`, { cache: "no-store" });
    if (res.ok) set({ graph: (await res.json()) as SeriesGraph });
  },

  async reloadGraph() {
    const id = get().seriesId;
    if (id) await get().loadGraph(id);
  },

  async loadHistory() {
    const id = get().seriesId;
    if (!id) return;
    const res = await fetch(`/api/series/${id}/history`, { cache: "no-store" });
    if (res.ok) set({ history: ((await res.json()) as { turns: HistoryTurn[] }).turns });
  },

  async mutate(entity, op, { id, data }) {
    const seriesId = get().seriesId;
    const res = await fetch("/api/edit", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ entity, op, id, seriesId, data }),
    });
    const json = (await res.json()) as { ok: boolean; row?: unknown; error?: string };
    if (!json.ok) throw new Error(json.error || "edición fallida");
    await get().reloadGraph();
    return json.row;
  },

  async send(text) {
    const t = text.trim();
    if (!t || get().streaming) return;

    set((s) => ({
      chat: [...s.chat, { id: nid(), role: "user", text: t }],
      streaming: true,
      options: null,
    }));

    // línea del asistente que irá creciendo con los deltas.
    // Nace "trabajando" (thinking + toolsStartTime) para que el indicador salga YA, sin esperar al 1er evento.
    const assistantId = nid();
    set((s) => ({ chat: [...s.chat, { id: assistantId, role: "assistant", text: "", tools: [], thinking: true, toolsStartTime: Date.now() }] }));

    const ctl = new AbortController();
    set({ streamCtl: ctl });
    try {
      const res = await fetch("/api/director", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sessionId: get().sessionId, seriesId: get().seriesId, text: t, initialType: get().initialType }),
        signal: ctl.signal,
      });
      if (!res.body) throw new Error("sin stream");
      await consumeDirectorStream(res, assistantId, set, get);
    } catch (e) {
      if ((e as Error).name !== "AbortError") {
        set((s) => ({ chat: [...s.chat, { id: nid(), role: "system", ok: false, text: `⚠️ ${(e as Error).message}` }] }));
      }
    } finally {
      // Congela el cronómetro del bloque de herramientas de este turno.
      set((s) => ({
        chat: s.chat.map((l) => (l.id === assistantId ? { ...l, toolsEndTime: Date.now(), thinking: false } : l)),
        streaming: false,
        streamCtl: null,
      }));
    }
  },

  async loadChat(seriesId) {
    try {
      const res = await fetch(`/api/series/${seriesId}/chat`, { cache: "no-store" });
      if (!res.ok) return;
      const data = (await res.json()) as { sessionId: string | null; lines: ChatLine[] };
      // Solo restaura si seguimos en el mismo proyecto y no hay ya un hilo en marcha.
      if (get().seriesId !== seriesId) return;
      set((s) => ({
        sessionId: data.sessionId ?? s.sessionId,
        chat: s.chat.length === 0 ? data.lines : s.chat,
      }));
    } catch {
      /* sin conexión: dejamos el chat vacío */
    }
  },

  async resumeIfActive() {
    // Al volver a un proyecto: ¿sigue el Director trabajando? Reengancha el stream para ver
    // "Trabajando" y recuperar los deltas/tools en vivo del run que quedó corriendo en el servidor.
    const seriesId = get().seriesId;
    if (!seriesId || get().streaming) return;

    const ctl = new AbortController();
    let res: Response;
    try {
      const qs = new URLSearchParams({ seriesId });
      const sid = get().sessionId;
      if (sid) qs.set("sessionId", sid);
      res = await fetch(`/api/director?${qs.toString()}`, { signal: ctl.signal, cache: "no-store" });
    } catch {
      return; // sin conexión o abortado: nada que reenganchar
    }
    if (res.status === 204 || !res.body) return; // no hay run en curso

    // Hay run activo. La respuesta del turno en curso la va a reproducir el buffer del run en vivo;
    // recorta cualquier cola de asistente de ESTE turno que loadChat ya hubiera restaurado del
    // historial, para no duplicarla (quedamos hasta el último mensaje del usuario, inclusive).
    const assistantId = nid();
    set((s) => {
      const fromEnd = [...s.chat].reverse().findIndex((l) => l.role === "user");
      const trimmed = fromEnd === -1 ? s.chat : s.chat.slice(0, s.chat.length - fromEnd);
      return {
        chat: [...trimmed, { id: assistantId, role: "assistant", text: "", tools: [], thinking: true, toolsStartTime: Date.now() }],
        streaming: true,
        streamCtl: ctl,
      };
    });
    try {
      await consumeDirectorStream(res, assistantId, set, get);
    } catch (e) {
      if ((e as Error).name !== "AbortError") {
        set((s) => ({ chat: [...s.chat, { id: nid(), role: "system", ok: false, text: `⚠️ ${(e as Error).message}` }] }));
      }
    } finally {
      set((s) => ({
        chat: s.chat.map((l) => (l.id === assistantId ? { ...l, toolsEndTime: Date.now(), thinking: false } : l)),
        streaming: false,
        streamCtl: null,
      }));
    }
  },
}));

type Setter = {
  (partial: Partial<StudioState> | ((s: StudioState) => Partial<StudioState>)): void;
};
type Getter = () => StudioState;

/**
 * Consume un stream SSE del Director (sirve tanto para un turno nuevo como para un reattach:
 * el reattach reproduce primero el buffer de eventos ya emitidos y luego sigue en vivo).
 * Vuelca deltas/tools/opciones/coste sobre la línea `assistantId` y refresca el grafo con `patch`.
 */
async function consumeDirectorStream(res: Response, assistantId: string, set: Setter, get: Getter): Promise<void> {
  const append = (patch: Partial<ChatLine>) =>
    set((s) => ({ chat: s.chat.map((l) => (l.id === assistantId ? { ...l, ...patch } : l)) }));

  const addLine = (line: Omit<ChatLine, "id">) =>
    set((s) => ({ chat: [...s.chat, { id: nid(), ...line }] }));

  const addTool = (tool: Omit<ToolCall, "id">) => {
    const toolWithId = { ...tool, id: nid() };
    set((s) => ({
      chat: s.chat.map((l) => {
        if (l.id !== assistantId) return l;
        const tools = l.tools ?? [];
        return { ...l, tools: [...tools, toolWithId], toolsStartTime: l.toolsStartTime ?? Date.now() };
      }),
    }));
  };

  const reader = res.body!.getReader();
  const decoder = new TextDecoder();
  let buf = "";
  let acc = "";

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    const parts = buf.split("\n\n");
    buf = parts.pop() ?? "";
    for (const part of parts) {
      const line = part.trim();
      if (!line.startsWith("data:")) continue;
      const ev = JSON.parse(line.slice(5).trim()) as DirectorEvent;

      if (ev.type === "session") {
        set({ sessionId: ev.sessionId });
        if (ev.seriesId) set({ seriesId: ev.seriesId });
      } else if (ev.type === "delta") {
        acc += ev.text;
        append({ text: acc, thinking: false });
      } else if (ev.type === "thinking") {
        append({ thinking: true });
      } else if (ev.type === "tool") {
        addTool({ name: ev.name, input: ev.input, ok: ev.ok, summary: ev.summary, timestamp: Date.now(), durationMs: ev.durationMs });
      } else if (ev.type === "patch") {
        set({ seriesId: ev.seriesId });
        await get().loadGraph(ev.seriesId);
      } else if (ev.type === "options") {
        set({ options: { question: ev.question, options: ev.options } });
      } else if (ev.type === "cost") {
        set((s) => ({ cost: s.cost + ev.usd }));
      } else if (ev.type === "error") {
        addLine({ role: "system", ok: false, text: `⚠️ ${ev.message}` });
      } else if (ev.type === "done") {
        append({ thinking: false });
        if (ev.seriesId) {
          set({ seriesId: ev.seriesId });
          await get().loadGraph(ev.seriesId);
        }
      }
    }
  }
  if (!acc) append({ text: "(hecho)" });
}
