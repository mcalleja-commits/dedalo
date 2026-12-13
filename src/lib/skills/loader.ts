/**
 * Cargador de skills de contenido (`skills/<id>/` en la raíz del repo).
 *
 * Una skill = SKILL.md (el mapa, se inyecta en el system prompt) + manifest.json (configuración para la
 * plataforma) + references/ (conocimiento por fase, que el Director carga bajo demanda con la tool
 * `read_skill_reference`). Ver skills/micro-series/.
 */
import { readFile } from "fs/promises";
import path from "path";

export interface SkillWizardStep {
  id: string;
  label: string;
  reference: string;
  repeatable?: boolean;
  optional?: boolean;
}

/** Datos de la skill para el cliente (chip, placeholder del composer, ideas de arranque). */
export interface SkillUi {
  label: string;
  placeholder: string;
  suggestions: string[];
}

export interface SkillManifest {
  id: string;
  version: string;
  label: string;
  description?: string;
  content_type?: string;
  ui?: SkillUi;
  wizard?: SkillWizardStep[];
  production_phases?: { id: string; label: string; reference: string }[];
  defaults?: Record<string, unknown>;
  element_images?: { model: { vulcano_provider: string; router_model: string }; resolution: string };
  shot_rules?: {
    max_chain_length?: number;
    words_per_second_dialogue?: number;
    words_per_second_voiceover?: number;
    chain_hold_seconds?: number;
    episode_duration_tolerance?: number;
  };
  /** Tools que la skill expone al modelo. Si falta, se exponen todas. */
  tools?: string[];
}

export interface LoadedSkill {
  manifest: SkillManifest;
  /** Contenido de SKILL.md sin el frontmatter YAML. */
  skillMd: string;
}

const SKILLS_ROOT = path.join(process.cwd(), "skills");
const SKILL_ID_RE = /^[a-z0-9][a-z0-9-]*$/;

const cache = new Map<string, LoadedSkill>();
const refCache = new Map<string, string>();
// En desarrollo se relee del disco para poder editar la skill sin reiniciar el servidor.
const useCache = process.env.NODE_ENV === "production";

function skillDir(skillId: string): string {
  if (!SKILL_ID_RE.test(skillId)) throw new Error(`id de skill no válido: ${skillId}`);
  return path.join(SKILLS_ROOT, skillId);
}

/** Quita el bloque de frontmatter (`---` … `---`) del principio de un markdown. */
function stripFrontmatter(md: string): string {
  if (!md.startsWith("---")) return md;
  const end = md.indexOf("\n---", 3);
  if (end === -1) return md;
  return md.slice(md.indexOf("\n", end + 1) + 1).trimStart();
}

/** Carga SKILL.md + manifest.json de una skill. Lanza si no existe. */
export async function loadSkill(skillId: string): Promise<LoadedSkill> {
  if (useCache && cache.has(skillId)) return cache.get(skillId)!;
  const dir = skillDir(skillId);
  const [md, manifestRaw] = await Promise.all([
    readFile(path.join(dir, "SKILL.md"), "utf8"),
    readFile(path.join(dir, "manifest.json"), "utf8"),
  ]);
  const loaded: LoadedSkill = { manifest: JSON.parse(manifestRaw) as SkillManifest, skillMd: stripFrontmatter(md) };
  if (useCache) cache.set(skillId, loaded);
  return loaded;
}

/**
 * Lee un archivo de la skill (p. ej. "references/03-personajes.md"). La ruta es relativa a la carpeta de
 * la skill; se rechaza cualquier ruta que salga de ella.
 */
export async function readSkillReference(skillId: string, relPath: string): Promise<string> {
  const dir = skillDir(skillId);
  const target = path.resolve(dir, relPath);
  if (target !== dir && !target.startsWith(dir + path.sep)) {
    throw new Error(`ruta fuera de la skill: ${relPath}`);
  }
  const key = `${skillId}:${target}`;
  if (useCache && refCache.has(key)) return refCache.get(key)!;
  const text = await readFile(target, "utf8");
  if (useCache) refCache.set(key, text);
  return text;
}

/**
 * Skill activa para una serie. Dedalo solo crea contenido con "micro-series": aplica siempre, tenga o
 * no serie todavía (primer mensaje) y use el campo `skill` el valor que use.
 */
export function skillIdForSeries(series: { skill?: string | null } | null | undefined): string {
  return series?.skill ?? "micro-series";
}
