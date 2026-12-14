/**
 * Dónde guarda el motor el resultado de un job: carpeta S3 (`AssetFolder`) y actualización de la
 * entidad correspondiente (personaje/localización/objeto/plano/portada). Soporta el contrato nuevo
 * (`Job.target`) y, por compatibilidad, los payloads antiguos (`character_id`/`location_id`/
 * `cover_series_id`) que todavía usa `src/app/api/assets/maintenance/route.ts`.
 *
 * NO encola portada en automático al llegar la imagen base de un personaje (sí lo hacía antes, vía
 * `enqueueCover`): la portada es ahora un paso explícito del Director (`generate_cover`, dirección
 * creativa + coste que el usuario aprueba), no un efecto colateral silencioso. `enqueueCover` sigue
 * existiendo en `@/lib/cover` para el rescate admin explícito (`POST /api/assets/maintenance`).
 */
import type { Repo } from "@/lib/repo";
import type { Job, Character, SeriesLocation, Prop } from "@/lib/types";
import type { AssetFolder } from "@/lib/storage";
import { mergeVoiceSample } from "@/lib/voice-sample";

/** Carpeta S3 del asset que produce este job, a partir de `target` (o del kind/shot como fallback). */
export function folderForJob(job: Job): AssetFolder {
  const entity = job.target?.entity;
  if (entity === "character" && job.target?.field === "voice_sample_url") return "voices";
  if (entity === "character") return "character";
  if (entity === "location") return "localizations";
  if (entity === "prop") return "props";
  if (entity === "cover") return "cover";
  if (entity === "shot_frame" || entity === "shot_clip" || entity === "node_clip" || entity === "episode_merge") return "clips";
  // Legacy (payload.character_id/location_id/cover_series_id) o planos sin target explícito.
  const p = (job.payload ?? {}) as Record<string, unknown>;
  if (p.character_id) return "character";
  if (p.location_id) return "localizations";
  if (p.cover_series_id) return "cover";
  if (job.shot_id) return "clips";
  return "clips";
}

/**
 * Aplica la URL ya persistida a la entidad del job (personaje/localización/objeto/plano/portada) y
 * dispara efectos asociados (encolar portada tras la imagen base de un personaje, etc.). No lanza:
 * cualquier fallo se propaga al llamador para que decida si el job falla o reintenta.
 */
export async function applyJobResult(repo: Repo, job: Job, url: string): Promise<void> {
  const target = job.target;
  const legacy = (job.payload ?? {}) as Record<string, unknown> & {
    character_id?: string;
    location_id?: string;
    cover_series_id?: string;
  };

  if (target) {
    await applyTarget(repo, job, target, url);
  } else if (legacy.character_id) {
    await repo.updateCharacter(String(legacy.character_id), { base_image_url: url });
  } else if (legacy.location_id) {
    await repo.updateLocation(String(legacy.location_id), { image_url: url });
  } else if (legacy.cover_series_id) {
    await repo.updateSeries(String(legacy.cover_series_id), { cover_url: url });
  } else if (job.shot_id && job.kind === "image") {
    await repo.updateShot(job.shot_id, { frame_image_url: url, status: "framing" });
  } else if (job.shot_id && job.kind === "video") {
    await repo.updateShot(job.shot_id, { clip_video_url: url, status: "done", clip_stale: false });
  } else if (job.node_id && job.kind === "video") {
    await repo.updateNode(job.node_id, { clip_video_url: url });
  }
}

async function applyTarget(repo: Repo, job: Job, target: NonNullable<Job["target"]>, url: string): Promise<void> {
  const { entity, id, field } = target;
  switch (entity) {
    case "character": {
      if (!id) return;
      if (field === "voice_sample_url") {
        const c = (await repo.listCharacters(job.series_id)).find((x) => x.id === id);
        const payload = (job.payload ?? {}) as Record<string, unknown>;
        const voiceId = typeof payload.voiceId === "string" ? payload.voiceId : undefined;
        const sampleText = typeof payload.prompt === "string" ? payload.prompt : undefined;
        const engine = typeof payload.engine === "string" ? payload.engine : undefined;
        const voice = mergeVoiceSample(c?.voice, url, { voiceId, sampleText, engine, generatedAt: new Date().toISOString() });
        await repo.updateCharacter(id, { voice } satisfies Partial<Character>);
        return;
      }
      const variantName = target.wardrobe_variant ?? null;
      if (field === "sheet_url" && variantName) {
        const c = (await repo.listCharacters(job.series_id)).find((x) => x.id === id);
        if (c) {
          const variants = [...(c.wardrobe_variants ?? [])];
          const n = variantName.trim().toLowerCase();
          const idx = variants.findIndex((v) => v.name.trim().toLowerCase() === n);
          if (idx >= 0) variants[idx] = { ...variants[idx], sheet_url: url };
          else variants.push({ name: variantName, wardrobe: "", sheet_url: url });
          await repo.updateCharacter(id, { wardrobe_variants: variants } satisfies Partial<Character>);
        }
        return;
      }
      if (field === "sheet_url") {
        await repo.updateCharacter(id, { sheet_url: url, base_image_url: url } satisfies Partial<Character>);
      } else if (field === "portrait_url") {
        await repo.updateCharacter(id, { portrait_url: url } satisfies Partial<Character>);
      } else {
        await repo.updateCharacter(id, { base_image_url: url } satisfies Partial<Character>);
      }
      return;
    }
    case "location": {
      if (!id) return;
      if (field === "sheet_url") await repo.updateLocation(id, { sheet_url: url } satisfies Partial<SeriesLocation>);
      else await repo.updateLocation(id, { image_url: url } satisfies Partial<SeriesLocation>);
      return;
    }
    case "prop": {
      if (!id) return;
      if (field === "sheet_url") await repo.updateProp(id, { sheet_url: url } satisfies Partial<Prop>);
      else await repo.updateProp(id, { image_url: url } satisfies Partial<Prop>);
      return;
    }
    case "cover":
      await repo.updateSeries(job.series_id, { cover_url: url });
      return;
    case "shot_frame":
      if (job.shot_id) await repo.updateShot(job.shot_id, { frame_image_url: url, status: "framing" });
      return;
    case "shot_clip":
      if (job.shot_id) await repo.updateShot(job.shot_id, { clip_video_url: url, status: "done", clip_stale: false });
      return;
    case "node_clip":
    case "episode_merge":
      if (job.node_id) await repo.updateNode(job.node_id, { clip_video_url: url });
      return;
  }
}
