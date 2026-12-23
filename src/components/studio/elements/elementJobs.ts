import { isActiveJobStatus, type Job, type JobTarget } from "@/lib/types";
import { jobDurationSecs, activeJobClock } from "@/lib/jobTime";

/** ¿Este job es el de esta ranura de imagen de un elemento (entidad + id + campo + vestuario)? */
function matchesTarget(j: Job, entity: JobTarget["entity"], id: string, field: NonNullable<JobTarget["field"]>, wardrobeVariant?: string | null): boolean {
  const t = j.target;
  if (!t || t.entity !== entity || t.id !== id || t.field !== field) return false;
  return (t.wardrobe_variant ?? null) === (wardrobeVariant ?? null);
}

/** Inicio (ms) del job activo de esta ranura —encolado o lanzado, ver activeJobClock—, o null si no hay ninguno. */
export function elementJobBusySince(jobs: Job[], entity: JobTarget["entity"], id: string, field: NonNullable<JobTarget["field"]>, wardrobeVariant?: string | null): number | null {
  const j = jobs.find((j) => isActiveJobStatus(j.status) && matchesTarget(j, entity, id, field, wardrobeVariant));
  return j ? activeJobClock(j).since : null;
}

/** Tiempo real (s) de la última generación terminada de esta ranura, o null si no hay ninguna. */
export function elementJobLastSecs(jobs: Job[], entity: JobTarget["entity"], id: string, field: NonNullable<JobTarget["field"]>, wardrobeVariant?: string | null): number | null {
  const done = jobs
    .filter((j) => j.status === "done" && matchesTarget(j, entity, id, field, wardrobeVariant))
    .sort((a, b) => new Date(b.updated_at).getTime() - new Date(a.updated_at).getTime())[0];
  return done ? jobDurationSecs(done) : null;
}
