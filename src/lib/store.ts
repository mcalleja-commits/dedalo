"use client";
import { create } from "zustand";
import type { SeriesGraph, Job, JobBatch } from "@/lib/types";
import type { DirectorEvent, DirectorStatus, ChatTurn, OptionItem, OptionsVariant } from "@/lib/director/events";
import { runToolWithConfirm, type ToolOptionsRequest, type ToolOutcome } from "@/lib/tools-client";

/** Parte de texto (markdown) de un turno del asistente en curso. */
export interface TextPart {
  kind: "text";
  text: string;
}

/** Paso (herramienta) de un turno del asistente en curso. Nunca lleva nombre técnico ni JSON. */
export interface StepPart {
  kind: "step";
  id: string;
  label: string;
  status: "running" | "ok" | "error";
  detail?: string;
  durationMs?: number;
}

/** Opciones para el usuario; terminan el turno. */
export interface OptionsPart {
  kind: "options";
  question: string;
  options: OptionItem[];
  variant?: OptionsVariant;
}

/** Tarjeta de seguimiento de jobs/lote encolados en el paso anterior: el estado en vivo lo da el
 * polling global (`jobs`/`batches` del store, ver `useJobsPolling`), no eventos nuevos de este turno. */
export interface JobsPart {
  kind: "jobs";
  id: string;
  job_ids: string[];
  batch_id?: string | null;
}

export type ChatLivePart = TextPart | StepPart | OptionsPart | JobsPart;

export interface ChatLine {
  id: string;
  role: "user" | "assistant" | "system";
  /** Usuario y sistema: un único texto. */
  text?: string;
  /** Asistente: partes en orden (texto/paso/opciones), igual que Claude. */
  parts?: ChatLivePart[];
  /** Asistente: estado actual del turno mientras sigue vivo (para "Pensando…" sin nada visible aún). */
  status?: DirectorStatus;
  /** Asistente: true mientras este turno sigue en curso (vivo o reenganchado). */
  active?: boolean;
  /** Asistente: el usuario lo detuvo (sigue "done" pero sin terminar su respuesta). */
  cancelled?: boolean;
  /** Sistema (error): marca visual. */
  ok?: boolean;
  /** Sistema (error): texto de usuario a reenviar con el botón "Reintentar". */
  retryText?: string;
}

/**
 * Secciones del estudio, en el orden del proceso: Historia → Reparto → Mundo → Música → Episodios → Ver.
 * Los ids coinciden con `FocusView` (src/lib/director/studio-focus.ts), que el Director usa para
 * enfocar sola la sección en la que trabaja.
 */
export type StudioView = "story" | "cast" | "world" | "music" | "episodes" | "watch";


export type EditEntity = "series" | "season" | "node" | "choice" | "character" | "location" | "variable" | "shot" | "line" | "job";
export type EditOp = "create" | "update" | "delete";

interface StudioState {
  seriesId: string | null;
  sessionId: string | null;
  /** Id del run en curso (para poder cancelarlo con POST /api/director/cancel). */
  runId: string | null;
  graph: SeriesGraph | null;
  chat: ChatLine[];
  streaming: boolean;
  cost: number;
  selectedNodeId: string | null;
  view: StudioView;
  // El Lightbox puede abrir una sola imagen (src/caption) o un conjunto navegable (items + index)
  // para recorrerlo con flechas ‹ › dentro del modal.
  lightbox: { src: string; caption?: string; items?: { src: string; caption?: string }[]; index?: number } | null;
  nodeModalOpen: boolean;
  /**
   * Texto sugerido para el chat del Director (p. ej. el botón «Siguiente paso» de la barra de etapas):
   * el Composer lo copia en su caja de texto y lo limpia con `setComposerDraft(null)`. No se envía solo.
   */
  composerDraft: string | null;
  /**
   * Chat del Director plegado (queda un carril estrecho para volver a abrirlo). Preferencia del
   * usuario: se guarda en localStorage (`dedalo-chat-collapsed`) y NO se limpia en `resetStudio`.
   */
  chatCollapsed: boolean;
  jobs: Job[]; // cola de producción del proyecto activo (se refresca con el polling de /jobs/changes)
  /** Sube cuando una tool de la UI encola jobs: el polling de jobs sondea en el acto (`useJobsPolling`). */
  jobsNudge: number;
  batches: JobBatch[]; // lotes de producción del proyecto activo (mismo polling)
  /** `tone: "danger"` pinta la acción en rojo (borrar…); si falta, se deduce de `confirmLabel` («Borrar», «Eliminar»). */
  confirmState: { title?: string; message: string; confirmLabel?: string; tone?: "default" | "danger"; resolve: (v: boolean) => void } | null;
  // Diálogo de confirmación de una tool con coste/avisos/varias opciones (ver `runTool`/`ToolOutcome`).
  toolConfirmState: (ToolOptionsRequest & { resolve: (optionId: string | null) => void }) | null;
  // Controlador para abortar el stream SSE del Director en curso (al navegar/reset). Abortar el
  // fetch del cliente NO mata el run: vive en el hub del servidor y se puede reenganchar.
  streamCtl: AbortController | null;

  setSeries: (id: string | null) => void;
  setNodeModal: (open: boolean) => void;
  setComposerDraft: (text: string | null) => void;
  setChatCollapsed: (collapsed: boolean) => void;
  setJobs: (jobs: Job[]) => void;
  /** Aplica un delta de /jobs/changes: upsert por id (no reemplaza la lista entera). */
  applyJobsDelta: (jobs: Job[], batches: JobBatch[]) => void;
  askConfirm: (opts: { title?: string; message: string; confirmLabel?: string; tone?: "default" | "danger" }) => Promise<boolean>;
  resolveConfirm: (v: boolean) => void;
  askToolOptions: (req: ToolOptionsRequest) => Promise<string | null>;
  resolveToolOptions: (optionId: string | null) => void;
  /** Ejecuta una tool del Director desde la UI (mismo `run`, mismo coste): comprueba, pide confirmación
   * con diálogo (coste/avisos/opciones) si hace falta, ejecuta, y refresca el grafo. Ver `tools-client.ts`. */
  runTool: (name: string, input: Record<string, unknown>) => Promise<ToolOutcome>;
  selectNode: (id: string | null) => void;
  setView: (v: StudioView) => void;
  setLightbox: (lb: { src: string; caption?: string; items?: { src: string; caption?: string }[]; index?: number } | null) => void;
  resetStudio: () => void;
  loadGraph: (id: string) => Promise<void>;
  reloadGraph: () => Promise<void>;
  mutate: (entity: EditEntity, op: EditOp, args: { id?: string; data?: Record<string, unknown> }) => Promise<unknown>;
  send: (text: string) => Promise<void>;
  /** Para el turno en curso: pide la cancelación al servidor y corta el stream del cliente. */
  stop: () => Promise<void>;
  // Restaura el hilo del chat (burbujas + sessionId) de la sesión más reciente al abrir el proyecto.
  loadChat: (seriesId: string) => Promise<void>;
  // Al volver a un proyecto, reengancha el stream si el Director sigue trabajando (muestra "Trabajando").
  resumeIfActive: () => Promise<void>;
}

/** Clave de localStorage de `chatCollapsed` (la lee `StudioClient` al montar, para no romper la hidratación). */
export const CHAT_COLLAPSED_KEY = "dedalo-chat-collapsed";

let uid = 0;
const nid = () => `l${Date.now()}_${uid++}`;

// ── Refresco del grafo tras un `patch`/`done` ───────────────────────────────────────────────
// consumeDirectorStream NO debe bloquear la lectura del stream esperando a reloadGraph(): eso
// congelaba el texto que seguía llegando. En su lugar, coalescemos: como mucho una recarga en
// vuelo, con un pequeño debounce para no disparar una por cada patch si llegan varios seguidos.
let graphRefreshTimer: ReturnType<typeof setTimeout> | null = null;
let graphRefreshInFlight = false;
let graphRefreshQueued = false;

function scheduleGraphRefresh(get: () => StudioState): void {
  if (graphRefreshTimer) return;
  graphRefreshTimer = setTimeout(() => {
    graphRefreshTimer = null;
    void runGraphRefresh(get);
  }, 300);
}

async function runGraphRefresh(get: () => StudioState): Promise<void> {
  if (graphRefreshInFlight) {
    graphRefreshQueued = true;
    return;
  }
  graphRefreshInFlight = true;
  try {
    await get().reloadGraph();
  } finally {
    graphRefreshInFlight = false;
    if (graphRefreshQueued) {
      graphRefreshQueued = false;
      scheduleGraphRefresh(get);
    }
  }
}

export const useStudio = create<StudioState>((set, get) => ({
  seriesId: null,
  sessionId: null,
  runId: null,
  graph: null,
  chat: [],
  streaming: false,
  cost: 0,
  selectedNodeId: null,
  view: "episodes",
  lightbox: null,
  nodeModalOpen: false,
  composerDraft: null,
  chatCollapsed: false,
  jobs: [],
  jobsNudge: 0,
  batches: [],
  confirmState: null,
  toolConfirmState: null,
  streamCtl: null,

  setSeries: (id) => set({ seriesId: id, selectedNodeId: null }),
  setNodeModal: (open) => set({ nodeModalOpen: open }),
  // Dejar un texto en el chat implica que el usuario tiene que verlo: cierra la página del episodio
  // (que tapa el chat) y despliega el chat si estaba plegado. Limpiar (null) no toca nada más.
  setComposerDraft: (text) => {
    if (text == null) return set({ composerDraft: null });
    set({ composerDraft: text, nodeModalOpen: false });
    if (get().chatCollapsed) get().setChatCollapsed(false);
  },
  setChatCollapsed: (collapsed) => {
    set({ chatCollapsed: collapsed });
    try {
      window.localStorage.setItem(CHAT_COLLAPSED_KEY, collapsed ? "1" : "0");
    } catch {
      /* sin localStorage (modo privado): la preferencia dura lo que la pestaña */
    }
  },
  setJobs: (jobs) => set({ jobs }),
  applyJobsDelta: (jobsDelta, batchesDelta) => {
    if (jobsDelta.length === 0 && batchesDelta.length === 0) return;
    const jobs = new Map(get().jobs.map((j) => [j.id, j]));
    for (const j of jobsDelta) jobs.set(j.id, j);
    const batches = new Map(get().batches.map((b) => [b.id, b]));
    for (const b of batchesDelta) batches.set(b.id, b);
    set({ jobs: [...jobs.values()], batches: [...batches.values()] });
  },
  askConfirm: (opts) => new Promise<boolean>((resolve) => set({ confirmState: { ...opts, resolve } })),
  resolveConfirm: (v) => {
    const c = get().confirmState;
    if (c) c.resolve(v);
    set({ confirmState: null });
  },
  askToolOptions: (req) => new Promise<string | null>((resolve) => set({ toolConfirmState: { ...req, resolve } })),
  resolveToolOptions: (optionId) => {
    const c = get().toolConfirmState;
    if (c) c.resolve(optionId);
    set({ toolConfirmState: null });
  },
  async runTool(name, input) {
    const seriesId = get().seriesId;
    if (!seriesId) return { status: "error", message: "No hay proyecto activo." };
    const outcome = await runToolWithConfirm(seriesId, name, input, get().askToolOptions);
    await get().reloadGraph();
    if ((outcome.data as { job_ids?: unknown[] } | undefined)?.job_ids?.length) set({ jobsNudge: get().jobsNudge + 1 });
    return outcome;
  },
  // Limpia TODO el estado del proyecto activo. Clave para no arrastrar datos (graph, chat,
  // sesión) de un proyecto a otro ni al abrir uno nuevo (el store es un singleton de módulo).
  resetStudio: () => {
    // Corta el stream del cliente anterior (si lo había) para no duplicar el consumo al reenganchar.
    // El run NO muere: sigue en el hub del servidor hasta que termine.
    get().streamCtl?.abort();
    if (graphRefreshTimer) {
      clearTimeout(graphRefreshTimer);
      graphRefreshTimer = null;
    }
    set({
      seriesId: null,
      sessionId: null,
      runId: null,
      graph: null,
      chat: [],
      cost: 0,
      selectedNodeId: null,
      view: "episodes",
      nodeModalOpen: false,
      jobs: [],
      batches: [],
      confirmState: null,
      toolConfirmState: null,
      streaming: false,
      streamCtl: null,
    });
  },
  selectNode: (id) => set({ selectedNodeId: id }),
  setLightbox: (lb) => set({ lightbox: lb }),
  setView: (v) => {
    set({ view: v });
  },

  async loadGraph(id) {
    const res = await fetch(`/api/series/${id}`, { cache: "no-store" });
    if (res.ok) set({ graph: (await res.json()) as SeriesGraph });
  },

  async reloadGraph() {
    const id = get().seriesId;
    if (id) await get().loadGraph(id);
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
    }));

    // línea del asistente que irá creciendo con las partes (texto/pasos/opciones).
    // Nace "thinking" para que el indicador "Pensando…" salga YA, sin esperar al 1er evento.
    const assistantId = nid();
    set((s) => ({ chat: [...s.chat, { id: assistantId, role: "assistant", parts: [], status: "thinking", active: true }] }));

    const ctl = new AbortController();
    set({ streamCtl: ctl });
    try {
      const res = await fetch("/api/director", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sessionId: get().sessionId, seriesId: get().seriesId, text: t }),
        signal: ctl.signal,
      });
      if (!res.body) throw new Error("sin stream");
      await consumeDirectorStream(res, assistantId, t, set, get);
    } catch (e) {
      if ((e as Error).name !== "AbortError") {
        set((s) => ({ chat: [...s.chat, { id: nid(), role: "system", ok: false, text: `⚠️ ${(e as Error).message}`, retryText: t }] }));
      }
    } finally {
      set((s) => ({
        chat: s.chat.map((l) => (l.id === assistantId ? { ...l, active: false, status: undefined } : l)),
        streaming: false,
        streamCtl: null,
        runId: null,
      }));
    }
  },

  async stop() {
    const runId = get().runId;
    if (runId) {
      try {
        await fetch("/api/director/cancel", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ runId }),
        });
      } catch {
        /* si falla la cancelación en servidor, igual cortamos el stream del cliente */
      }
    }
    get().streamCtl?.abort();
  },

  async loadChat(seriesId) {
    try {
      const res = await fetch(`/api/series/${seriesId}/chat`, { cache: "no-store" });
      if (!res.ok) return;
      const data = (await res.json()) as { sessionId: string | null; turns: ChatTurn[] };
      // Solo restaura si seguimos en el mismo proyecto y no hay ya un hilo en marcha.
      if (get().seriesId !== seriesId) return;
      set((s) => ({
        sessionId: data.sessionId ?? s.sessionId,
        chat: s.chat.length === 0 ? data.turns.map(turnToLine) : s.chat,
      }));
    } catch {
      /* sin conexión: dejamos el chat vacío */
    }
  },

  async resumeIfActive() {
    // Al volver a un proyecto: ¿sigue el Director trabajando? Reengancha el stream para ver
    // el estado en vivo y recuperar las partes del turno que quedó corriendo en el servidor.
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
    let lastUserText = "";
    set((s) => {
      const fromEnd = [...s.chat].reverse().findIndex((l) => l.role === "user");
      const trimmed = fromEnd === -1 ? s.chat : s.chat.slice(0, s.chat.length - fromEnd);
      lastUserText = [...trimmed].reverse().find((l) => l.role === "user")?.text ?? "";
      return {
        chat: [...trimmed, { id: assistantId, role: "assistant", parts: [], status: "thinking", active: true }],
        streaming: true,
        streamCtl: ctl,
      };
    });
    try {
      await consumeDirectorStream(res, assistantId, lastUserText, set, get);
    } catch (e) {
      if ((e as Error).name !== "AbortError") {
        set((s) => ({ chat: [...s.chat, { id: nid(), role: "system", ok: false, text: `⚠️ ${(e as Error).message}` }] }));
      }
    } finally {
      set((s) => ({
        chat: s.chat.map((l) => (l.id === assistantId ? { ...l, active: false, status: undefined } : l)),
        streaming: false,
        streamCtl: null,
        runId: null,
      }));
    }
  },
}));

type Setter = {
  (partial: Partial<StudioState> | ((s: StudioState) => Partial<StudioState>)): void;
};
type Getter = () => StudioState;

/** Convierte un turno restaurado del historial (contrato ChatTurn/ChatPart) al modelo en vivo del store. */
function turnToLine(t: ChatTurn): ChatLine {
  if (t.role === "assistant") {
    const parts: ChatLivePart[] = (t.parts ?? []).map((p) => {
      if (p.kind === "step") {
        return { kind: "step", id: p.id, label: p.label, status: p.ok ? "ok" : "error", detail: p.detail, durationMs: p.durationMs };
      }
      if (p.kind === "options") {
        return { kind: "options", question: p.question, options: p.options, variant: p.variant };
      }
      if (p.kind === "jobs") {
        return { kind: "jobs", id: p.id, job_ids: p.job_ids, batch_id: p.batch_id };
      }
      return { kind: "text", text: p.text };
    });
    return { id: t.id, role: "assistant", parts };
  }
  if (t.role === "system") return { id: t.id, role: "system", text: t.text ?? "", ok: t.ok };
  return { id: t.id, role: "user", text: t.text ?? "" };
}

/**
 * Consume un stream SSE del Director (sirve tanto para un turno nuevo como para un reattach:
 * el reattach reproduce primero el buffer de eventos ya emitidos y luego sigue en vivo).
 *
 * Pinta la línea `assistantId` como una secuencia ORDENADA de partes (texto/paso/opciones), igual
 * que Claude. Los deltas de texto (`text`) se baten con requestAnimationFrame para no re-renderizar
 * en cada fragmento; los eventos de paso/estado se aplican de inmediato (son poco frecuentes y el
 * usuario espera verlos salir al instante). El refresco del grafo (`patch`/`done`) nunca bloquea
 * la lectura del stream: se coalesca en `scheduleGraphRefresh`.
 */
async function consumeDirectorStream(res: Response, assistantId: string, userText: string, set: Setter, get: Getter): Promise<void> {
  const parts: ChatLivePart[] = [];
  let status: DirectorStatus = "thinking";
  let cancelled = false;
  let flushScheduled = false;

  const commit = () =>
    set((s) => ({ chat: s.chat.map((l) => (l.id === assistantId ? { ...l, parts: [...parts], status, cancelled } : l)) }));

  const scheduleFlush = () => {
    if (flushScheduled) return;
    flushScheduled = true;
    requestAnimationFrame(() => {
      flushScheduled = false;
      commit();
    });
  };

  const addLine = (line: Omit<ChatLine, "id">) => set((s) => ({ chat: [...s.chat, { id: nid(), ...line }] }));

  const findStep = (id: string): StepPart | undefined => parts.find((p): p is StepPart => p.kind === "step" && p.id === id);

  const reader = res.body!.getReader();
  const decoder = new TextDecoder();
  let buf = "";

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    const chunks = buf.split("\n\n");
    buf = chunks.pop() ?? "";
    for (const chunk of chunks) {
      const line = chunk.trim();
      if (!line.startsWith("data:")) continue;
      const ev = JSON.parse(line.slice(5).trim()) as DirectorEvent;

      if (ev.type === "session") {
        set({ sessionId: ev.sessionId, runId: ev.runId });
        if (ev.seriesId) set({ seriesId: ev.seriesId });
      } else if (ev.type === "status") {
        status = ev.status;
        commit();
      } else if (ev.type === "text") {
        const last = parts[parts.length - 1];
        if (last && last.kind === "text") last.text += ev.text;
        else parts.push({ kind: "text", text: ev.text });
        status = "writing";
        scheduleFlush();
      } else if (ev.type === "step_start") {
        parts.push({ kind: "step", id: ev.id, label: ev.label, status: "running" });
        status = "working";
        commit();
      } else if (ev.type === "step_update") {
        const step = findStep(ev.id);
        if (step) step.label = ev.label;
        commit();
      } else if (ev.type === "step_end") {
        const step = findStep(ev.id);
        if (step) {
          step.status = ev.ok ? "ok" : "error";
          step.label = ev.label;
          step.detail = ev.detail;
          step.durationMs = ev.durationMs;
        }
        commit();
      } else if (ev.type === "focus") {
        get().setView(ev.view);
      } else if (ev.type === "patch") {
        set({ seriesId: ev.seriesId });
        scheduleGraphRefresh(get);
      } else if (ev.type === "jobs") {
        parts.push({ kind: "jobs", id: ev.id, job_ids: ev.job_ids, batch_id: ev.batch_id });
        commit();
      } else if (ev.type === "options") {
        parts.push({ kind: "options", question: ev.question, options: ev.options, variant: ev.variant });
        commit();
      } else if (ev.type === "cost") {
        set((s) => ({ cost: s.cost + ev.usd }));
      } else if (ev.type === "cancelled") {
        cancelled = true;
        commit();
      } else if (ev.type === "error") {
        addLine({ role: "system", ok: false, text: `⚠️ ${ev.message}`, retryText: userText });
      } else if (ev.type === "done") {
        if (ev.seriesId) {
          set({ seriesId: ev.seriesId });
          scheduleGraphRefresh(get);
        }
        commit();
      }
    }
  }
  if (parts.length === 0 && !cancelled) {
    parts.push({ kind: "text", text: "(hecho)" });
    commit();
  }
}
