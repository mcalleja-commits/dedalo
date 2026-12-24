import { isActiveJobStatus, type Job, type JobTarget } from "@/lib/types";
import { jobDurationSecs, activeJobClock } from "@/lib/jobTime";

type Entity = JobTarget["entity"];
type Field = NonNullable<JobTarget["field"]>;

/** ¿Este job es el de esta ranura de imagen de un elemento (entidad + id + campo + vestuario)? */
function matchesTarget(j: Job, entity: Entity, id: string, field: Field, wardrobeVariant?: string | null): boolean {
  const t = j.target;
  if (!t || t.entity !== entity || t.id !== id || t.field !== field) return false;
  return (t.wardrobe_variant ?? null) === (wardrobeVariant ?? null);
}

/** Inicio (ms) del job activo de esta ranura —encolado o lanzado, ver activeJobClock—, o null si no hay ninguno. */
export function elementJobBusySince(jobs: Job[], entity: Entity, id: string, field: Field, wardrobeVariant?: string | null): number | null {
  const j = jobs.find((j) => isActiveJobStatus(j.status) && matchesTarget(j, entity, id, field, wardrobeVariant));
  return j ? activeJobClock(j).since : null;
}

/** Tiempo real (s) de la última generación terminada de esta ranura, o null si no hay ninguna. */
export function elementJobLastSecs(jobs: Job[], entity: Entity, id: string, field: Field, wardrobeVariant?: string | null): number | null {
  const done = jobs
    .filter((j) => j.status === "done" && matchesTarget(j, entity, id, field, wardrobeVariant))
    .sort((a, b) => new Date(b.updated_at).getTime() - new Date(a.updated_at).getTime())[0];
  return done ? jobDurationSecs(done) : null;
}

/** Estado de una ranura de imagen para la interfaz: en marcha (con reloj), última duración y si el último intento falló. */
export interface ElementSlotState {
  /** ms epoch desde el que cuenta el reloj del trabajo activo; null si no hay ninguno. */
  since: number | null;
  /** El trabajo activo aún espera turno. */
  queued: boolean;
  /** Segundos que tardó la última generación terminada. */
  lastSecs: number | null;
  /** El último intento terminado de esta ranura falló (y no hay otro en marcha). */
  failed: boolean;
}

export function elementSlotState(jobs: Job[], entity: Entity, id: string, field: Field, wardrobeVariant?: string | null): ElementSlotState {
  const mine = jobs.filter((j) => matchesTarget(j, entity, id, field, wardrobeVariant));
  const active = mine.find((j) => isActiveJobStatus(j.status));
  const clock = active ? activeJobClock(active) : null;
  const finished = mine
    .filter((j) => j.status === "done" || j.status === "failed")
    .sort((a, b) => new Date(b.updated_at).getTime() - new Date(a.updated_at).getTime());
  const lastDone = finished.find((j) => j.status === "done");
  return {
    since: clock?.since ?? null,
    queued: clock?.queued ?? false,
    lastSecs: lastDone ? jobDurationSecs(lastDone) : null,
    failed: !active && finished[0]?.status === "failed",
  };
}

/** ¿Hay alguna imagen de este elemento generándose ahora (cualquier campo o vestuario)? */
export function elementAnyBusy(jobs: Job[], entity: Entity, id: string): boolean {
  return jobs.some((j) => isActiveJobStatus(j.status) && j.target?.entity === entity && j.target?.id === id);
}
