/**
 * Validación y normalización de un guion estructurado de episodio (EpisodeScript).
 * - Ids estables (S1, S2…; S1.B1, S1.B2…).
 * - Duraciones cuadradas (±10 % de target_duration_seconds).
 * - Escenas con objetivo, conflicto y cambio no vacíos.
 * - Protagonista aparece en los primeros ~15 % del episodio.
 * - Aliases de personajes existentes.
 * - location_id válido.
 */
import { VOICE_FX_LABEL } from "@/lib/voice-fx";
import type { EpisodeScript, Character, SeriesLocation } from "@/lib/types";
import { createHash } from "crypto";

export interface ValidationWarning {
  kind: string;
  message: string;
  scene_id?: string | null;
  beat_id?: string | null;
}

export interface ValidationError extends ValidationWarning {
  blocking: boolean;
}

export interface ValidationResult {
  valid: boolean;
  errors: ValidationError[];
  warnings: ValidationWarning[];
  normalized: EpisodeScript | null;
}

/**
 * Hash estable del guion (sin editor_report, approved_at, updated_at ni status): si cambia algo
 * narrativo, el hash cambia y el informe del editor ya no vale.
 */
export function scriptHash(script: EpisodeScript): string {
  const payload = {
    version: script.version,
    logline: script.logline,
    hook: script.hook,
    protagonist_goal: script.protagonist_goal,
    scenes: script.scenes.map((s) => ({
      id: s.id,
      order_index: s.order_index,
      heading: s.heading,
      location_id: s.location_id,
      time_of_day: s.time_of_day,
      character_ids: s.character_ids,
      objective: s.objective,
      conflict: s.conflict,
      change: s.change,
      audience_before: s.audience_before,
      audience_after: s.audience_after,
      mysteries: s.mysteries,
      beats: s.beats.map((b) => ({
        id: b.id,
        action: b.action,
        dialogue: b.dialogue,
        seconds: b.seconds,
        purpose: b.purpose,
      })),
      duration_seconds: s.duration_seconds,
      on_screen_text: s.on_screen_text,
      ambience: s.ambience,
      music: s.music,
      states_start: s.states_start,
      states_end: s.states_end,
    })),
    ending_hook: script.ending_hook,
    target_duration_seconds: script.target_duration_seconds,
  };
  return createHash("sha1").update(JSON.stringify(payload)).digest("hex").slice(0, 16);
}

/**
 * Valida y normaliza un guion estructurado. No muta el original: devuelve uno nuevo normalizado o null.
 */
export function validateScript(opts: {
  script: EpisodeScript;
  characters: Character[];
  locations: SeriesLocation[];
  /** Nombre del protagonista para comprobar cuándo aparece. */
  protagonist?: string | null;
}): ValidationResult {
  const { script, characters, locations, protagonist } = opts;
  const errors: ValidationError[] = [];
  const warnings: ValidationWarning[] = [];

  // Ids de escenas: S1, S2…
  const sceneIds = new Set<string>();
  const beatIds = new Set<string>();

  // Validar y normalizar escenas
  const normalizedScenes = script.scenes.map((scene, idx) => {
    const expectedId = `S${idx + 1}`;
    const sceneId = scene.id || expectedId;

    if (sceneIds.has(sceneId)) {
      errors.push({ kind: "scene_id_duplicate", message: `Escena ${sceneId}: id duplicado.`, scene_id: sceneId, blocking: true });
    }
    sceneIds.add(sceneId);

    // Ids de beats: S1.B1, S1.B2…
    const normalizedBeats = scene.beats.map((beat, beatIdx) => {
      const expectedBeatId = `${sceneId}.B${beatIdx + 1}`;
      const beatId = beat.id || expectedBeatId;

      if (beatIds.has(beatId)) {
        errors.push({ kind: "beat_id_duplicate", message: `Beat ${beatId}: id duplicado.`, scene_id: sceneId, beat_id: beatId, blocking: true });
      }
      beatIds.add(beatId);

      // Validar dialogue
      const normalizedDialogue = (beat.dialogue ?? []).map((d) => {
        // Comprobar que el alias existe
        if (d.speaker !== "narrador") {
          const char = characters.find((c) => c.alias === d.speaker || c.name === d.speaker);
          if (!char) {
            warnings.push({ kind: "unknown_speaker", message: `${beatId}: "${d.speaker}" no existe en el inventario.`, scene_id: sceneId, beat_id: beatId });
          }
        }
        return d;
      });

      return { ...beat, id: beatId, dialogue: normalizedDialogue.length ? normalizedDialogue : null };
    });

    // Validar campos obligatorios de la escena
    if (!scene.objective?.trim()) {
      errors.push({ kind: "missing_objective", message: `${sceneId}: falta el objetivo de la escena.`, scene_id: sceneId, blocking: true });
    }
    if (!scene.conflict?.trim()) {
      errors.push({ kind: "missing_conflict", message: `${sceneId}: falta el conflicto de la escena.`, scene_id: sceneId, blocking: true });
    }
    if (!scene.change?.trim()) {
      errors.push({ kind: "missing_change", message: `${sceneId}: falta el cambio de la escena.`, scene_id: sceneId, blocking: true });
    }

    // Validar location_id
    if (scene.location_id && !locations.find((l) => l.id === scene.location_id)) {
      warnings.push({ kind: "unknown_location", message: `${sceneId}: location_id "${scene.location_id}" no existe.`, scene_id: sceneId });
    }

    // Validar character_ids
    for (const charId of scene.character_ids) {
      if (!characters.find((c) => c.id === charId)) {
        warnings.push({ kind: "unknown_character", message: `${sceneId}: character_id "${charId}" no existe.`, scene_id: sceneId });
      }
    }

    // Validar aliases en states
    for (const state of [...(scene.states_start ?? []), ...(scene.states_end ?? [])]) {
      if (state.kind === "character") {
        const char = characters.find((c) => c.alias === state.ref);
        if (!char) {
          warnings.push({ kind: "unknown_state_ref", message: `${sceneId}: @${state.ref} en continuidad no existe.`, scene_id: sceneId });
        }
      } else if (state.kind === "location") {
        const loc = locations.find((l) => l.alias === state.ref);
        if (!loc) {
          warnings.push({ kind: "unknown_state_ref", message: `${sceneId}: @${state.ref} en continuidad no existe.`, scene_id: sceneId });
        }
      }
      // props no se validan aquí (no están en opts)
    }

    return { ...scene, id: sceneId, order_index: idx, beats: normalizedBeats };
  });

  // Validar duraciones
  const totalSeconds = normalizedScenes.reduce((sum, s) => sum + s.duration_seconds, 0);
  const target = script.target_duration_seconds;
  const diff = Math.abs(totalSeconds - target);
  const tolerance = target * 0.1;

  if (diff > tolerance) {
    errors.push({
      kind: "duration_mismatch",
      message: `Duración total ${totalSeconds} s vs. objetivo ${target} s (tolerancia ±${tolerance.toFixed(0)} s).`,
      blocking: false,
    });
  }

  // Validar que el protagonista aparece pronto
  if (protagonist) {
    const protagonistChar = characters.find((c) => c.name === protagonist);
    if (protagonistChar) {
      let timeToProtagonist = 0;
      let found = false;
      for (const scene of normalizedScenes) {
        if (scene.character_ids.includes(protagonistChar.id)) {
          found = true;
          break;
        }
        timeToProtagonist += scene.duration_seconds;
      }
      if (found) {
        const threshold = target * 0.15;
        if (timeToProtagonist > threshold) {
          warnings.push({
            kind: "protagonist_late",
            message: `El protagonista (${protagonist}) aparece a los ${timeToProtagonist} s (>${threshold.toFixed(0)} s, el 15 % del episodio). Debería aparecer antes.`,
          });
        }
      } else {
        warnings.push({
          kind: "protagonist_missing",
          message: `El protagonista (${protagonist}) no aparece en ninguna escena del episodio.`,
        });
      }
    }
  }

  // Número de escenas según duración (regla general: ~12-18 s por escena en micro-drama vertical)
  const maxScenes = Math.ceil(target / 12);
  if (normalizedScenes.length > maxScenes) {
    warnings.push({
      kind: "too_many_scenes",
      message: `${normalizedScenes.length} escenas en ${target} s: puede sentirse apresurado (máximo recomendado ~${maxScenes} escenas).`,
    });
  }

  const normalized: EpisodeScript = {
    ...script,
    scenes: normalizedScenes,
    // Preservar editor_report, approved_at, updated_at y status del original
  };

  return {
    valid: errors.filter((e) => e.blocking).length === 0,
    errors,
    warnings,
    normalized: errors.filter((e) => e.blocking).length === 0 ? normalized : null,
  };
}

/**
 * Renderiza el guion a texto legible (para StoryNode.script, versión derivada).
 */
export function renderScript(script: EpisodeScript, characters: Character[]): string {
  const name = (alias: string) => {
    if (alias === "narrador") return "Narrador";
    return characters.find((c) => c.alias === alias)?.name ?? alias;
  };

  const lines: string[] = [];
  lines.push(`# ${script.logline}`);
  lines.push("");
  lines.push(`**Gancho:** ${script.hook}`);
  lines.push(`**Objetivo del protagonista:** ${script.protagonist_goal}`);
  lines.push(`**Duración objetivo:** ${script.target_duration_seconds} s`);
  lines.push("");

  for (const scene of script.scenes) {
    lines.push(`## ${scene.id}. ${scene.heading}`);
    lines.push("");
    lines.push(`**Objetivo:** ${scene.objective}`);
    lines.push(`**Conflicto:** ${scene.conflict}`);
    lines.push(`**Cambio:** ${scene.change}`);
    lines.push(`**Duración:** ${scene.duration_seconds} s`);
    if (scene.on_screen_text) {
      lines.push(`**Rótulo:** ${scene.on_screen_text}`);
    }
    if (scene.music) {
      lines.push(`**Música:** ${scene.music.function} (${scene.music.mood}, intensidad ${scene.music.intensity}/5)`);
    }
    lines.push("");
    lines.push(`**El espectador sabe antes:** ${scene.audience_before}`);
    lines.push(`**El espectador sabe después:** ${scene.audience_after}`);
    if (scene.mysteries && scene.mysteries.length > 0) {
      lines.push(`**Misterios intencionados:** ${scene.mysteries.join("; ")}`);
    }
    lines.push("");

    for (const beat of scene.beats) {
      lines.push(`### ${beat.id} (${beat.seconds} s)`);
      lines.push(beat.action);
      if (beat.dialogue && beat.dialogue.length > 0) {
        for (const d of beat.dialogue) {
          const speaker = name(d.speaker);
          const delivery = d.delivery ? ` *(${d.delivery})*` : "";
          const onScreen = d.on_screen ? "" : " *(voz en off)*";
          const fx = d.voice_fx ? ` *(${VOICE_FX_LABEL[d.voice_fx].toLowerCase()})*` : "";
          lines.push(`- **${speaker}${onScreen}${fx}${delivery}:** "${d.text}"`);
        }
      }
      if (beat.purpose) {
        lines.push(`  *Propósito:* ${beat.purpose}`);
      }
      lines.push("");
    }
  }

  lines.push(`**Gancho final:** ${script.ending_hook}`);
  lines.push("");
  lines.push(`---`);
  lines.push(`Estado: ${script.status === "approved" ? "✅ Aprobado" : script.status === "in_review" ? "🔄 En revisión" : "📝 Borrador"}`);
  if (script.approved_at) {
    lines.push(`Aprobado: ${new Date(script.approved_at).toLocaleString("es-ES")}`);
  }

  return lines.join("\n");
}
