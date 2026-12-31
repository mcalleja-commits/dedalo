/**
 * Motor de jobs del servidor (no el navegador). Singleton en `globalThis` (sobrevive al HMR de
 * `next dev`). Procesa:
 *   - Acciones directas (batch_id null): de inmediato, varias en paralelo, topadas por
 *     `DEDALO_MAX_DIRECT_JOBS` (6 por defecto).
 *   - Lotes (batch_id fijado): como máximo `DEDALO_MAX_BATCH_CLIPS` (2 por defecto) "clips"
 *     (fotograma+vídeo de un plano) en curso a la vez, entre TODOS los lotes; el resto espera su
 *     turno en orden (`order_index`). El merge de un episodio depende de sus vídeos y no cuenta
 *     para el tope de clips.
 *
 * `kick()` despierta el bucle (llamarlo tras registrar un job/lote). El propio bucle se para solo
 * cuando no queda trabajo activo, y se reactiva con el siguiente `kick()`. `getEngine()` arranca
 * además un latido de seguridad (`startHeartbeat`) y `src/instrumentation.ts` llama a `kick()` al
 * iniciar el servidor, para retomar jobs activos si nadie abre el estudio tras un reinicio.
 *
 * Piezas: `lease.ts` (timeouts/lease), `scheduler.ts` (qué arrancar, puro), `deps.ts` (dependencias
 * entre jobs), `submit.ts`/`poll.ts`/`persist.ts` (ciclo de un job de proveedor), `process-merge.ts`
 * (jobs de montaje, sin proveedor), `recovery.ts` (huérfanos tras un reinicio), `batch-stats.ts`
 * (totales de lote + aviso de "lote terminado"), `targets.ts` (dónde guardar cada resultado).
 */
import { getRepo } from "@/lib/repo";
import type { Repo } from "@/lib/repo";
import type { Job, JobBatch } from "@/lib/types";
import { getVideoProvider, getImageProvider, getAudioProvider } from "@/lib/providers";
import { persistAsset } from "@/lib/storage";
import { extractLastFrame } from "@/lib/frames";
import { applyContinuity } from "@/lib/continuity";
import { mergeClipsWithFFmpeg } from "@/lib/merge";
import type { JobsEngineDeps } from "./types";
import { pollIntervalMs, nowIso } from "./lease";
import { selectStartable } from "./scheduler";
import { depsSatisfied, failedDependency } from "./deps";
import { submitJob } from "./submit";
import { pollJob } from "./poll";
import { persistJob } from "./persist";
import { processMergeJob } from "./process-merge";
import { recoverOrphans } from "./recovery";
import { refreshBatchStats } from "./batch-stats";

const isTerminal = (s: Job["status"]) => s === "done" || s === "failed" || s === "canceled";

export class JobsEngine {
  private deps: JobsEngineDeps;
  private instanceId = `engine_${process.pid}_${Math.random().toString(36).slice(2, 9)}`;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private nextPollAt = new Map<string, number>();
  /** Evita solapar dos ticks si uno tarda más que el intervalo. */
  private ticking = false;
  /** Latido de seguridad (ver `startHeartbeat`); null hasta que se arranca. */
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;

  constructor(deps: JobsEngineDeps) {
    this.deps = deps;
  }

  /** Despierta el motor: si ya hay un tick programado/en marcha, no hace nada (idempotente). */
  kick(): void {
    if (this.timer || this.ticking) return;
    this.timer = setTimeout(() => void this.runTick(), 0);
  }

  /**
   * Red de seguridad: cada `intervalMs` (30s por defecto) comprueba si hay jobs activos sin ningún
   * tick programado ni en marcha y, si es así, llama a `kick()`. Cubre el caso de que algo olvidara
   * despertar el motor (p. ej. un lote cuyo último `kick()` se perdiera por una caída justo después).
   * Idempotente: llamarlo varias veces no crea timers duplicados. `unref()` para no mantener vivo el
   * proceso solo por este temporizador.
   */
  startHeartbeat(intervalMs = 30_000): void {
    if (this.heartbeatTimer) return;
    const timer = setInterval(() => {
      if (this.timer || this.ticking) return;
      this.deps.repo
        .listActiveJobs()
        .then((active) => {
          if (active.length > 0) this.kick();
        })
        .catch((e) => console.error("[jobs] error en el latido de seguridad:", e));
    }, intervalMs);
    timer.unref?.();
    this.heartbeatTimer = timer;
  }

  private async runTick(): Promise<void> {
    this.timer = null;
    this.ticking = true;
    try {
      await this.tick();
    } catch (e) {
      console.error("[jobs] error en el tick del motor:", e);
    } finally {
      this.ticking = false;
    }
    let stillActive = false;
    try {
      stillActive = (await this.deps.repo.listActiveJobs()).length > 0;
    } catch {
      /* si el repo falla al comprobar, no reprograma: el próximo kick() lo reintentará */
    }
    if (stillActive) {
      this.timer = setTimeout(() => void this.runTick(), this.deps.tickIntervalMs ?? 1200);
    }
  }

  /** Una pasada completa: recupera huérfanos, cancela bloqueados, arranca lo que toque, sondea lo que toque. */
  async tick(): Promise<void> {
    const repo = this.deps.repo;
    const active = await repo.listActiveJobs();
    await recoverOrphans(repo, this.deps, active);

    const afterRecovery = await repo.listActiveJobs();
    const queued = afterRecovery.filter((j) => j.status === "queued");

    for (const j of queued) {
      const bad = await failedDependency(repo, j);
      if (bad) await this.cancelJob(j, `Bloqueado: falló "${bad.label ?? bad.id}".`);
    }

    const afterCascade = await repo.listActiveJobs();
    const queuedReady: Job[] = [];
    for (const j of afterCascade.filter((j) => j.status === "queued")) {
      // Reintento programado (ver poll.ts): no arranca hasta que pase su `locked_until`.
      if (j.locked_until && new Date(j.locked_until).getTime() > Date.now()) continue;
      if (await depsSatisfied(repo, j)) queuedReady.push(j);
    }

    const startable = selectStartable(queuedReady, afterCascade);
    await Promise.all(startable.map((j) => this.startJob(j)));

    const runningNow = (await repo.listActiveJobs()).filter((j) => j.status === "running");
    const due = runningNow.filter((j) => this.isPollDue(j));
    await Promise.all(due.map((j) => this.advancePoll(j)));
  }

  private isPollDue(job: Job): boolean {
    const t = this.nextPollAt.get(job.id);
    return t === undefined || Date.now() >= t;
  }

  private async startJob(job: Job): Promise<void> {
    if (job.kind === "merge") {
      await processMergeJob(this.deps.repo, this.deps, job);
    } else {
      await submitJob(this.deps.repo, this.deps, job, this.instanceId);
      this.nextPollAt.set(job.id, Date.now() + pollIntervalMs(job.kind));
    }
    await this.checkTerminal(job.id);
  }

  private async advancePoll(job: Job): Promise<void> {
    const outcome = await pollJob(this.deps.repo, this.deps, job);
    if (outcome === "running") {
      this.nextPollAt.set(job.id, Date.now() + pollIntervalMs(job.kind));
      return;
    }
    this.nextPollAt.delete(job.id);
    if (outcome === "requeued") return; // reintento programado: vuelve a la cola (ver poll.ts)
    if (outcome === "ready_to_persist") {
      const current = await this.deps.repo.getJob(job.id);
      if (current) await persistJob(this.deps.repo, this.deps, current);
    }
    await this.checkTerminal(job.id);
  }

  private async cancelJob(job: Job, message: string): Promise<void> {
    await this.deps.repo.updateJob(job.id, {
      status: "canceled",
      error: message,
      error_code: "blocked",
      finished_at: nowIso(),
      locked_by: null,
      locked_until: null,
    });
    if (job.kind === "video" && job.shot_id) {
      await this.deps.repo.updateShot(job.shot_id, { status: "failed" }).catch(() => {});
    }
    this.nextPollAt.delete(job.id);
    await this.checkTerminal(job.id);
  }

  private async checkTerminal(jobId: string): Promise<void> {
    const job = await this.deps.repo.getJob(jobId);
    if (!job || !isTerminal(job.status) || !job.batch_id) return;
    await refreshBatchStats(this.deps.repo, job.batch_id, this.deps.onBatchCompleted);
  }

  /** Cancela un lote: lo que no ha empezado (`queued`) se marca `canceled`; lo que ya está en el
   * proveedor termina y se guarda (no se puede parar ahí). */
  async cancelBatch(batchId: string): Promise<JobBatch | null> {
    const repo = this.deps.repo;
    const batch = await repo.getJobBatch(batchId);
    if (!batch) return null;
    await repo.updateJobBatch(batchId, { status: "canceled", canceled_at: nowIso() });
    const jobs = await repo.listJobsByBatch(batchId);
    for (const j of jobs) {
      if (j.status === "queued") {
        await repo.updateJob(j.id, {
          status: "canceled",
          error: "Cancelado por el usuario.",
          error_code: "canceled_by_user",
          finished_at: nowIso(),
        });
      }
    }
    await refreshBatchStats(repo, batchId, this.deps.onBatchCompleted);
    this.kick();
    return repo.getJobBatch(batchId);
  }

  /**
   * Cancela jobs sueltos por id (acciones directas, o planos concretos dentro de un lote): solo los
   * que siguen `queued` cambian de estado (mismo patrón que `cancelBatch`); el resto (ya en el
   * proveedor, o ya terminales) se ignora tal cual. Si alguno pertenecía a un lote, refresca sus
   * estadísticas. Devuelve los jobs que SÍ se cancelaron.
   */
  async cancelJobs(jobIds: string[]): Promise<Job[]> {
    const repo = this.deps.repo;
    const canceled: Job[] = [];
    const batchIdsTouched = new Set<string>();
    for (const id of jobIds) {
      const job = await repo.getJob(id);
      if (!job || job.status !== "queued") continue;
      const updated = await repo.updateJob(id, {
        status: "canceled",
        error: "Cancelado por el usuario.",
        error_code: "canceled_by_user",
        finished_at: nowIso(),
      });
      canceled.push(updated);
      if (job.batch_id) batchIdsTouched.add(job.batch_id);
    }
    for (const batchId of batchIdsTouched) {
      await refreshBatchStats(repo, batchId, this.deps.onBatchCompleted);
    }
    this.kick();
    return canceled;
  }
}

declare global {
  // eslint-disable-next-line no-var
  var __dedaloJobsEngine: JobsEngine | undefined;
}

function defaultDeps(repo: Repo): JobsEngineDeps {
  return {
    repo,
    getVideoProvider,
    getImageProvider,
    getAudioProvider,
    persistAsset,
    extractLastFrame,
    applyContinuity,
    mergeClipsWithFFmpeg,
    onBatchCompleted: async (batch) => {
      // Import dinámico: evita un ciclo estático engine.ts ↔ director/auto-events.ts.
      const { scheduleAutoEvent } = await import("@/lib/director/auto-events");
      await scheduleAutoEvent(batch.series_id, batch);
    },
  };
}

/**
 * Motor inerte: lo que devuelve `getEngine()` FUERA del servidor Next (tests, scripts sueltos). Cualquier
 * método no hace nada. 30-12-2026: un test llamaba sin querer a `getEngine().kick()` (vía `enqueueElementImage`
 * con un repo falso); eso arrancaba un motor con el repo REAL (.data/db.json) y SIN las claves del servidor,
 * que cogió los clips en curso de una serie y los dio por fallidos («DEDALO_VULCANO no configurada»).
 */
function inertEngine(): JobsEngine {
  return new Proxy({}, { get: () => () => Promise.resolve(undefined) }) as unknown as JobsEngine;
}

/**
 * Instancia única del proceso (producción). Las pruebas instancian `new JobsEngine(deps)` a mano. Solo
 * arranca dentro del servidor Next (`NEXT_RUNTIME`); fuera, motor inerte salvo `DEDALO_ENGINE_STANDALONE=1`.
 */
export function getEngine(): JobsEngine {
  if (!process.env.NEXT_RUNTIME && process.env.DEDALO_ENGINE_STANDALONE !== "1") return inertEngine();
  if (!globalThis.__dedaloJobsEngine) {
    const engine = new JobsEngine(defaultDeps(getRepo()));
    engine.startHeartbeat();
    globalThis.__dedaloJobsEngine = engine;
  }
  return globalThis.__dedaloJobsEngine;
}
