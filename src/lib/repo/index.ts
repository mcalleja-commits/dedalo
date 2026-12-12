import type { Repo } from "./types";
import { JsonRepo } from "./json";
import { MysqlRepo } from "./mysql";

let singleton: Repo | null = null;

/** Devuelve el backend de datos según DEDALO_DATA (json | mysql). */
export function getRepo(): Repo {
  if (singleton) return singleton;
  const kind = (process.env.DEDALO_DATA || "json").toLowerCase();
  singleton = kind === "mysql" ? new MysqlRepo() : new JsonRepo();
  return singleton;
}

export type { Repo } from "./types";
