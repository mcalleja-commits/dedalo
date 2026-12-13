/**
 * Hub de ejecuciones del Director (en memoria, por proceso).
 *
 * Problema que resuelve: el run del Director es largo (LLM + tools + generación). Si lo atamos
 * al ciclo de vida de la petición HTTP (req.signal), cuando el usuario navega fuera del proyecto
 * y vuelve, la conexión se corta, el run se aborta y se pierde el hilo del chat.
 *
 * Solución: el run vive aquí, desacoplado de la petición. El POST lo arranca (detached) y se
 * suscribe para hacer streaming al cliente; si el cliente se va, el run sigue. Al volver, el
 * cliente hace GET (reattach): reproducimos el buffer de eventos ya emitidos y seguimos en vivo.
 *
 * Nota: es en memoria y por proceso. En `next dev` (un solo proceso) funciona. Para producción
 * multi-worker habría que mover el buffer a un backend compartido (Redis/DB).
 */
import type { DirectorEvent } from "./events";

export interface DirectorRun {
  id: string;
  sessionId: string | null;
  seriesId: string | null;
  /** Todos los eventos emitidos hasta ahora (para reproducir al hacer reattach). */
  events: DirectorEvent[];
  subscribers: Set<(ev: DirectorEvent) => void>;
  status: "running" | "done";
  startedAt: number;
  finishedAt?: number;
  /** emisor que el runner usa; empuja al buffer y notifica a los suscriptores vivos. */
  emit: (ev: DirectorEvent) => void;
  /** Permite cancelar el run (POST /api/director/cancel). El runner le pasa `controller.signal` al LLM. */
  controller: AbortController;
}

const runs = new Map<string, DirectorRun>();

// Cuánto tiempo mantenemos un run terminado por si un cliente reattacha tarde (y ve el "done").
const DONE_TTL_MS = 60_000;

let seq = 0;
const runId = () => `run_${Date.now()}_${seq++}`;

/** Crea un run y devuelve su objeto. El runner debe usar `run.emit`. */
export function createRun(opts: { sessionId?: string | null; seriesId?: string | null }): DirectorRun {
  const run: DirectorRun = {
    id: runId(),
    sessionId: opts.sessionId ?? null,
    seriesId: opts.seriesId ?? null,
    events: [],
    subscribers: new Set(),
    status: "running",
    startedAt: Date.now(),
    controller: new AbortController(),
    emit: (ev) => {
      // Mantén actualizados los índices (sessionId/seriesId) con lo que descubra el run.
      if (ev.type === "session") {
        run.sessionId = ev.sessionId;
        if (ev.seriesId) run.seriesId = ev.seriesId;
      } else if (ev.type === "patch") {
        run.seriesId = ev.seriesId;
      } else if (ev.type === "done" && ev.seriesId) {
        run.seriesId = ev.seriesId;
      }
      run.events.push(ev);
      for (const cb of run.subscribers) {
        try {
          cb(ev);
        } catch {
          /* un suscriptor cerrado no debe tumbar al resto */
        }
      }
    },
  };
  runs.set(run.id, run);
  return run;
}

/** Marca un run como terminado y programa su recogida de basura. */
export function finishRun(run: DirectorRun): void {
  run.status = "done";
  run.finishedAt = Date.now();
  setTimeout(() => runs.delete(run.id), DONE_TTL_MS).unref?.();
}

/** Busca un run EN CURSO por sessionId o seriesId (lo que haya). */
export function findActiveRun(opts: { sessionId?: string | null; seriesId?: string | null }): DirectorRun | null {
  for (const r of runs.values()) {
    if (r.status !== "running") continue;
    if (opts.sessionId && r.sessionId === opts.sessionId) return r;
    if (opts.seriesId && r.seriesId === opts.seriesId) return r;
  }
  return null;
}

/** Busca un run por su id, esté o no en curso (para cancelar por runId exacto). */
export function findRun(runId: string): DirectorRun | null {
  return runs.get(runId) ?? null;
}

/**
 * Cancela un run en curso (por runId exacto, o por sessionId/seriesId si no se tiene el runId a
 * mano). Aborta `run.controller`: el runner, que le pasa esa señal al LLM y la comprueba entre
 * tools, para en cuanto puede y emite `cancelled` + `done`. Devuelve si encontró un run que cancelar.
 */
export function cancelRun(opts: { runId?: string | null; sessionId?: string | null; seriesId?: string | null }): boolean {
  const run = (opts.runId && runs.get(opts.runId)) || findActiveRun(opts);
  if (!run || run.status !== "running") return false;
  run.controller.abort();
  return true;
}

/**
 * Convierte un run en una respuesta SSE: reproduce el buffer de eventos ya emitidos y luego
 * sigue en vivo hasta que el run termine (evento `done`). Varios clientes pueden hacerlo a la vez.
 */
export function streamRun(run: DirectorRun): Response {
  const encoder = new TextEncoder();
  // `onEvent` se define aquí para que tanto start() como cancel() puedan referenciarlo.
  let onEvent: (ev: DirectorEvent) => void = () => {};
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      let closed = false;
      const write = (ev: DirectorEvent) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify(ev)}\n\n`));
        } catch {
          closed = true;
        }
      };
      const close = () => {
        if (closed) return;
        closed = true;
        run.subscribers.delete(onEvent);
        try {
          controller.close();
        } catch {
          /* ya cerrado */
        }
      };
      onEvent = (ev: DirectorEvent) => {
        write(ev);
        if (ev.type === "done") close();
      };

      // 1) Reproduce lo ya emitido (reattach ve el hilo entero).
      for (const ev of run.events) write(ev);

      // 2) Si ya había terminado, cierra; si no, suscríbete a lo que venga.
      if (run.status === "done") {
        close();
      } else {
        run.subscribers.add(onEvent);
      }
    },
    cancel() {
      // El cliente se fue: deja de notificar a ESTE suscriptor, pero el run sigue vivo.
      run.subscribers.delete(onEvent);
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
    },
  });
}
