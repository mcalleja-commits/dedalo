/**
 * Candado en memoria por clave para el doblaje (un solo proceso de motor, como `withNodeLock` de
 * `jobs/targets.ts`). Cada toma de voz lee-modifica-escribe `line.translations` y `series.dubs`: si
 * terminan varias a la vez (o se edita la frase mientras), sin el candado la última pisaba a las demás.
 */
const locks: Map<string, Promise<unknown>> = ((globalThis as { __dedaloDubLocks?: Map<string, Promise<unknown>> }).__dedaloDubLocks ??= new Map());

export async function withDubLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const prev = locks.get(key) ?? Promise.resolve();
  const run = prev.catch(() => {}).then(fn);
  locks.set(key, run);
  try {
    return await run;
  } finally {
    if (locks.get(key) === run) locks.delete(key);
  }
}

/** Clave del candado de una frase (todas sus traducciones van en el mismo campo). */
export const lineLockKey = (lineId: string) => `dub-line:${lineId}`;
/** Clave del candado de `series.dubs`. */
export const seriesDubsLockKey = (seriesId: string) => `dub-series:${seriesId}`;
