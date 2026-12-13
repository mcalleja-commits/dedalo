/**
 * Alias semántico de los elementos de la biblia (personaje, localización, objeto) y resolución de
 * `@menciones` en el guión de un plano (`Shot.description`). Ver
 * `/Users/mcalleja/Downloads/consistencia_reference_to_video.md` §3-5 y `references/14-dialogo-y-voz.md`.
 *
 * El alias es ÚNICO en toda la serie, cruzando los tres tipos de elemento (un personaje y una
 * localización no pueden compartir alias): por eso las funciones de este módulo siempre trabajan sobre
 * el índice combinado (`collectAliases`), no por tabla.
 */
import type { Character, SeriesLocation, Prop } from "@/lib/types";

export type AliasKind = "character" | "location" | "prop";

export interface AliasedElement {
  id: string;
  alias: string;
  kind: AliasKind;
  name: string;
}

const KIND_LABEL: Record<AliasKind, string> = { character: "el personaje", location: "la localización", prop: "el objeto" };

/** Slug: minúsculas, sin acentos, solo [a-z0-9_]. Vacío tras limpiar → "elemento". */
export function slugifyAlias(name: string): string {
  const base = name
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
  return base || "elemento";
}

/** Índice combinado de alias de los tres tipos de elemento de la serie. */
export function collectAliases(graph: {
  characters: Pick<Character, "id" | "alias" | "name">[];
  locations: Pick<SeriesLocation, "id" | "alias" | "name">[];
  props: Pick<Prop, "id" | "alias" | "name">[];
}): AliasedElement[] {
  const out: AliasedElement[] = [];
  for (const c of graph.characters) if (c.alias) out.push({ id: c.id, alias: c.alias, kind: "character", name: c.name });
  for (const l of graph.locations) if (l.alias) out.push({ id: l.id, alias: l.alias, kind: "location", name: l.name });
  for (const p of graph.props) if (p.alias) out.push({ id: p.id, alias: p.alias, kind: "prop", name: p.name });
  return out;
}

/** Alias único (slug de `name`) frente a los ya usados en la serie (`taken`, cualquier tipo). Añade _2, _3… si colisiona. */
export function uniqueAlias(name: string, taken: Iterable<string>): string {
  const takenSet = new Set(Array.from(taken, (a) => a.toLowerCase()));
  const base = slugifyAlias(name);
  if (!takenSet.has(base)) return base;
  let n = 2;
  while (takenSet.has(`${base}_${n}`)) n++;
  return `${base}_${n}`;
}

/** Valida un alias editado a mano: formato y colisión con otro elemento (excluyendo el propio, `excludeId`). */
export function validateAlias(
  alias: string,
  existing: AliasedElement[],
  excludeId?: string,
): { ok: true; alias: string } | { ok: false; error: string } {
  const norm = alias.trim().toLowerCase();
  if (!norm || !/^[a-z][a-z0-9_]*$/.test(norm)) {
    return { ok: false, error: `El alias "${alias}" debe empezar por una letra y solo llevar minúsculas, números y guion bajo (sin acentos ni espacios).` };
  }
  const clash = existing.find((e) => e.alias.toLowerCase() === norm && e.id !== excludeId);
  if (clash) return { ok: false, error: `El alias "${norm}" ya lo usa ${KIND_LABEL[clash.kind]} "${clash.name}".` };
  return { ok: true, alias: norm };
}

/** `@alias` mencionados en un texto, en orden de PRIMERA aparición, sin repetidos. */
export function extractMentions(text: string): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const re = /@([a-z][a-z0-9_]*)/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    const a = m[1].toLowerCase();
    if (!seen.has(a)) {
      seen.add(a);
      out.push(a);
    }
  }
  return out;
}

export interface ResolvedMentions {
  character_ids: string[];
  /** Si se mencionan varias localizaciones, se usa la primera; las demás quedan en `extra_location_ids`. */
  location_id: string | null;
  extra_location_ids: string[];
  prop_ids: string[];
  /** Alias mencionados que no existen en el inventario de la serie. */
  unknown: string[];
}

/** Resuelve las `@menciones` de un texto contra el índice de alias de la serie. */
export function resolveMentions(
  text: string,
  graph: {
    characters: Pick<Character, "id" | "alias" | "name">[];
    locations: Pick<SeriesLocation, "id" | "alias" | "name">[];
    props: Pick<Prop, "id" | "alias" | "name">[];
  },
): ResolvedMentions {
  const mentions = extractMentions(text ?? "");
  const byAlias = new Map(collectAliases(graph).map((e) => [e.alias.toLowerCase(), e]));
  const character_ids: string[] = [];
  const location_ids: string[] = [];
  const prop_ids: string[] = [];
  const unknown: string[] = [];
  for (const a of mentions) {
    const el = byAlias.get(a);
    if (!el) {
      unknown.push(a);
      continue;
    }
    if (el.kind === "character") character_ids.push(el.id);
    else if (el.kind === "location") location_ids.push(el.id);
    else prop_ids.push(el.id);
  }
  return {
    character_ids,
    location_id: location_ids[0] ?? null,
    extra_location_ids: location_ids.slice(1),
    prop_ids,
    unknown,
  };
}
