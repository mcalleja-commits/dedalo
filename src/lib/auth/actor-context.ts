/**
 * Contexto de actor para trazabilidad (created_by, updated_by, auditoría).
 *
 * Usa AsyncLocalStorage para propagar el actor actual sin enhebrar parámetros
 * por toda la pila. Los endpoints (/api/edit, /api/director) llaman a
 * runWithActor(await getActor(), ...) al inicio; el repo lee
 * currentActor() dentro de los métodos create/update/delete para sellar las columnas
 * y escribir la auditoría.
 */

import { AsyncLocalStorage } from "async_hooks";

export interface ActorInfo {
  login: string | null;
  correo: string | null;
  nombre: string | null;
}

const actorStorage = new AsyncLocalStorage<ActorInfo>();

/**
 * Ejecuta una función con el actor actual establecido en el contexto.
 * @param actor - el actor (login, correo, nombre) o null si no hay sesión
 * @param fn - función a ejecutar con ese contexto
 */
export async function runWithActor<T>(
  actor: { login: string; correo: string; nombre: string } | null,
  fn: () => Promise<T>
): Promise<T> {
  const info: ActorInfo = {
    login: actor?.login ?? null,
    correo: actor?.correo ?? null,
    nombre: actor?.nombre ?? null,
  };
  return actorStorage.run(info, fn);
}

/**
 * Obtiene el actor actual del contexto.
 * @returns ActorInfo con login, correo, nombre (null si no hay actor o no hay contexto)
 */
export function currentActor(): ActorInfo {
  const actor = actorStorage.getStore();
  return actor ?? { login: null, correo: null, nombre: null };
}
