/**
 * Construye el timeline de montaje por defecto desde los planos generados del episodio.
 *
 * Funciones puras (testeables sin BD): desde planos + guion estructurado → EpisodeMontage.
 * - Clips en orden, in=0 / out=duración real o planificada.
 * - Rótulos desde script_doc.scenes[].on_screen_text o Shot.on_screen_text, en el primer plano
 *   de cada escena, ~2.5-3.5 s.
 * - Subtítulos desde DialogueLine, repartidos por timeline del plano/beat o proporcional al nº
 *   de palabras.
 * - Narración desde líneas kind=narration o speaker=narrador, sin asset aún.
 * - Ambiente por escena desde script_doc.scenes[].ambience.
 * - Música por escena desde script_doc.scenes[].music (prompt base; el cue/asset lo hace el
 *   agente de música).
 */

import type {
  Shot,
  DialogueLine,
  EpisodeMontage,
  MontageClip,
  MontageTitle,
  MontageSubtitle,
  MontageNarration,
  MontageAmbience,
  MontageMusic,
  EpisodeScript,
  ScriptScene,
  ProductionSettings,
  Job,
  MusicKit,
  MontageMusicSection,
} from "@/lib/types";
import { nanoid } from "nanoid";
import { musicSectionStyles } from "@/lib/music/prompts";

/** Información de un clip para construir el timeline. */
export interface ClipInfo {
  shot: Shot;
  duration: number; // duración real del clip generado, o la planificada si no existe
  /** false = el clip generado no trae pista de audio (se medirá); null/undefined = no se sabe. */
  has_audio?: boolean | null;
}

/** Resultado de construir el timeline por defecto. */
export interface BuildTimelineResult {
  montage: EpisodeMontage;
  warnings: string[];
}

/** Timing de una línea hablada (usado para subtítulos y narración). */
interface LineTimestamp {
  line_id: string;
  /** Plano al que pertenece la línea. */
  shot_id: string;
  speaker: string;
  text: string;
  kind: "dialogue" | "narration";
  from: number;
  to: number;
}

/**
 * Construye el timeline de montaje por defecto desde los planos del episodio.
 *
 * @param clips     Información de los clips (shot + duración real o planificada)
 * @param lines     Líneas de diálogo/narración del episodio (DialogueLine)
 * @param script    Guion estructurado (si existe; null para episodios antiguos)
 * @param settings  Ajustes de producción (para saber dónde va la narración)
 * @param jobs      Jobs de generación (para detectar narración ya incrustada en clips)
 */
export function buildDefaultTimeline(
  clips: ClipInfo[],
  lines: DialogueLine[],
  script: EpisodeScript | null,
  settings?: ProductionSettings | null,
  jobs?: Job[] | null,
  kit?: MusicKit | null,
): BuildTimelineResult {
  // «Una sola pista de sonido» (31-12-2026, skill video-motion): el montaje pone el ambiente de cada lugar y la
  // música. Por defecto el clip conserva su audio (voz y efectos del modelo, 01-01-2027); con "scene_mix", o en
  // un plano marcado `clip_fx: "montage"` (trajo música), del clip solo la voz y los efectos los pone el montaje.
  const sceneMix = (settings?.clip_audio ?? "native") === "scene_mix";
  const fxFromMontage = (shot: Shot) => sceneMix || shot.clip_fx === "montage";
  const warnings: string[] = [];
  const montageClips: MontageClip[] = [];
  const titles: MontageTitle[] = [];
  const subtitles: MontageSubtitle[] = [];
  const narration: MontageNarration[] = [];
  const ambience: MontageAmbience[] = [];
  const music: MontageMusic[] = [];

  if (clips.length === 0) {
    warnings.push("No hay clips en el episodio");
    return {
      montage: {
        version: 1,
        clips: [],
        titles: [],
        subtitles: [],
        narration: [],
        ambience: [],
        music: [],
        mix: { ducking: true, loudness_lufs: -14, burn_subtitles: false },
        updated_at: new Date().toISOString(),
      },
      warnings,
    };
  }

  // 1. CLIPS: en orden, recorte por defecto = toda la duración real
  let currentTime = 0;
  const clipTimestamps = new Map<string, { from: number; to: number }>();

  for (const { shot, duration } of clips) {
    montageClips.push({
      shot_id: shot.id,
      in: 0,
      out: duration,
      speed: 1.0,
      gain_db: 0,
      src_url: shot.clip_video_url ?? null,
    });
    clipTimestamps.set(shot.id, { from: currentTime, to: currentTime + duration });
    currentTime += duration;
  }

  // const totalDuration = currentTime; // TODO: usar para validación

  // 2. RÓTULOS: desde script_doc.scenes[].on_screen_text o Shot.on_screen_text
  if (script?.scenes) {
    const shotsWithScene = clips.map((c) => ({ shot: c.shot, scene: script.scenes.find((sc) => sc.id === c.shot.scene_id) }));
    const seenScenes = new Set<string>();

    for (const { shot, scene } of shotsWithScene) {
      if (!scene) {
        // Plano sin escena del guion (planificado antes o a mano): su propio rótulo, si lo tiene.
        const own = shot.on_screen_text?.trim();
        const t = clipTimestamps.get(shot.id);
        if (own && t) titles.push({ id: nanoid(), from: t.from, to: t.from + Math.min(3.0, t.to - t.from), text: own, kind: "place_time", position: "top" });
        continue;
      }
      if (seenScenes.has(scene.id)) continue;
      seenScenes.add(scene.id);

      const text = scene.on_screen_text;
      if (!text) continue;

      const shotTime = clipTimestamps.get(shot.id);
      if (!shotTime) continue;

      // Rótulo ~2.5-3.5 s, ajustado a la duración del primer plano de la escena
      const duration = Math.min(3.0, shotTime.to - shotTime.from);
      titles.push({
        id: nanoid(),
        from: shotTime.from,
        to: shotTime.from + duration,
        text,
        kind: "place_time",
        position: "top",
      });
    }
  } else {
    // Episodios sin guion estructurado: cada plano con `on_screen_text` abre su rótulo al empezar.
    for (const { shot } of clips) {
      const text = shot.on_screen_text?.trim();
      const shotTime = clipTimestamps.get(shot.id);
      if (!text || !shotTime) continue;
      const duration = Math.min(3.0, shotTime.to - shotTime.from);
      titles.push({
        id: nanoid(),
        from: shotTime.from,
        to: shotTime.from + duration,
        text,
        kind: "place_time",
        position: "top",
      });
    }
  }

  // 3. LÍNEAS HABLADAS Y NARRACIÓN: asignar timestamps a cada línea
  const lineTimestamps = assignLineTimestamps(clips, lines, clipTimestamps);

  // Detectar qué líneas de narración ya están incrustadas en clips
  const narrationsInClips = detectEmbeddedNarrations(clips, lines, jobs ?? []);

  // Separar diálogo (subtítulos) de narración según narration_mode
  const narrationMode = settings?.narration_mode ?? "montage";

  for (const line of lineTimestamps) {
    if (line.kind === "narration") {
      // Narración: va en la pista TTS del montaje si narration_mode="montage" Y no está ya en el clip
      const alreadyEmbedded = narrationsInClips.has(line.line_id);
      if (narrationMode === "montage" && !alreadyEmbedded) {
        narration.push({
          id: nanoid(),
          line_id: line.line_id,
          from: line.from,
          to: line.to,
          text: line.text,
          speaker: line.speaker ?? "narrador",
          voice_fx: lines.find((l) => l.id === line.line_id)?.voice_fx ?? null,
          gain_db: 0,
        });
      }
      // Si narration_mode="clip" o alreadyEmbedded, la narración ya va en el clip; no la añadimos aquí
    } else {
      // Diálogo en cuadro: subtítulo
      subtitles.push({
        id: nanoid(),
        line_id: line.line_id,
        shot_id: line.shot_id,
        from: line.from,
        to: line.to,
        text: line.text,
        speaker: line.speaker ?? "desconocido",
      });
    }
  }

  // 4. AMBIENTE: por escena, en bucle continuo
  if (script?.scenes) {
    for (const scene of script.scenes) {
      if (!scene.ambience) continue;

      // Buscar primer y último plano de esta escena
      const sceneShotIds = clips.filter((c) => c.shot.scene_id === scene.id).map((c) => c.shot.id);
      if (sceneShotIds.length === 0) continue;

      const firstTime = clipTimestamps.get(sceneShotIds[0]);
      const lastTime = clipTimestamps.get(sceneShotIds[sceneShotIds.length - 1]);
      if (!firstTime || !lastTime) continue;

      ambience.push({
        id: nanoid(),
        scene_id: scene.id,
        from: firstTime.from,
        to: lastTime.to,
        prompt: scene.ambience,
        kind: "bed",
        // Ambiente de fondo (sobre la referencia de sonoridad del render). Sin el audio del clip debajo, la
        // cama es todo el fondo: va más alta. Con el audio del clip, por debajo de él, pero presente: es lo que
        // une los cortes (el fondo de cada clip cambia en cada uno).
        gain_db: sceneMix ? -6 : -12,
      });
    }
  }

  // 4b. EFECTOS DE PLANO: un clip que llegó sin pista de audio no tiene ni sus golpes ni su ambiente
  //     (el martillazo del plano 1 del E1). Se encarga un efecto con el sonido del plano, al fotograma.
  //     Con `clip_audio` "scene_mix" (TODOS los planos) o en un plano `clip_fx: "montage"`: del clip solo la voz.
  for (const { shot, has_audio } of clips) {
    if (has_audio !== false && !fxFromMontage(shot)) continue;
    const t = clipTimestamps.get(shot.id);
    const prompt = (shot.sound ?? "").trim();
    if (!t) continue;
    if (!prompt) {
      if (has_audio === false) warnings.push(`El clip del plano ${shot.order_index + 1} no trae audio y el plano no describe su sonido: queda sin efectos propios.`);
      continue;
    }
    ambience.push({
      id: nanoid(),
      kind: "shot_sfx",
      shot_id: shot.id,
      scene_id: shot.scene_id ?? null,
      from: t.from,
      to: t.to,
      prompt,
      gain_db: -6,
    });
    if (has_audio === false) warnings.push(`El clip del plano ${shot.order_index + 1} no trae audio: se añade un efecto de sonido propio del plano (se genera con generate_montage_audio).`);
  }

  // 5. MÚSICA (31-12-2026, skill video-motion: «una pista para todo el capítulo, nunca una por plano»): las
  //    escenas seguidas con música forman UNA pista con una sección por escena (plan de composición de Eleven
  //    Music, estilos del cue del kit). La secuencia se corta en un silencio pedido (`silence_before`) o en una
  //    escena sin música. Antes, una pista de 8-10 s por escena con fundidos: la música bajaba en cada corte.
  if (script?.scenes) {
    type Seq = { scenes: ScriptScene[]; from: number; to: number; silence: boolean };
    const seqs: Seq[] = [];
    let cur: Seq | null = null;
    const ordered = script.scenes.slice().sort((a, b) => a.order_index - b.order_index);
    for (const scene of ordered) {
      const ids = clips.filter((c) => c.shot.scene_id === scene.id).map((c) => c.shot.id);
      const first = ids.length ? clipTimestamps.get(ids[0]) : undefined;
      const last = ids.length ? clipTimestamps.get(ids[ids.length - 1]) : undefined;
      if (!scene.music || !first || !last) {
        cur = null;
        continue;
      }
      if (!cur || scene.music.silence_before) {
        cur = { scenes: [], from: first.from, to: last.to, silence: !!scene.music.silence_before };
        seqs.push(cur);
      }
      cur.scenes.push(scene);
      cur.to = last.to;
    }
    for (const seq of seqs) {
      const sceneFrom = (sc: ScriptScene) => {
        const id = clips.find((c) => c.shot.scene_id === sc.id)?.shot.id;
        const t = id ? clipTimestamps.get(id)?.from : undefined;
        return typeof t === "number" ? t : seq.from;
      };
      const sections: MontageMusicSection[] = seq.scenes.map((sc, k) => {
        const start = k === 0 ? seq.from : sceneFrom(sc);
        const end = k + 1 < seq.scenes.length ? sceneFrom(seq.scenes[k + 1]) : seq.to;
        const m = sc.music!;
        return { scene_id: sc.id, duration_seconds: Math.round((end - start) * 10) / 10, styles: musicSectionStyles(kit ?? null, m) };
      });
      // Eleven Music pide secciones de ≥ 3 s: una más corta se suma a la anterior (o a la siguiente).
      const merged: MontageMusicSection[] = [];
      for (const sec of sections) {
        const prev = merged[merged.length - 1];
        if (prev && sec.duration_seconds < 3) prev.duration_seconds = Math.round((prev.duration_seconds + sec.duration_seconds) * 10) / 10;
        else merged.push({ ...sec });
      }
      if (merged.length > 1 && merged[0].duration_seconds < 3) {
        merged[1].duration_seconds = Math.round((merged[1].duration_seconds + merged[0].duration_seconds) * 10) / 10;
        merged.shift();
      }
      const from = seq.silence ? Math.max(0, seq.from - 1.5) : seq.from;
      music.push({
        id: nanoid(),
        cue_id: seq.scenes[0].music!.cue_id ?? null,
        scene_ids: seq.scenes.map((sc) => sc.id),
        from,
        to: seq.to,
        prompt: seq.scenes.map((sc) => buildMusicPrompt(sc)).join(" Then: "),
        sections: merged,
        gain_db: -5, // música de fondo, con ducking suave bajo la voz
        fade_in: 1.5,
        fade_out: 2.0,
      });
    }
  }

  return {
    montage: {
      version: 1,
      clips: montageClips,
      titles,
      subtitles,
      narration,
      ambience,
      music,
      mix: {
        ducking: true,
        loudness_lufs: -14,
        burn_subtitles: false,
      },
      updated_at: new Date().toISOString(),
    },
    warnings,
  };
}

/**
 * Asigna timestamps a cada línea hablada (diálogo y narración) según su plano.
 * Reparte proporcionalmente por número de palabras dentro de cada plano.
 */
function assignLineTimestamps(
  clips: ClipInfo[],
  lines: DialogueLine[],
  clipTimestamps: Map<string, { from: number; to: number }>,
): LineTimestamp[] {
  const result: LineTimestamp[] = [];

  for (const { shot } of clips) {
    // Líneas de este plano
    const shotLines = lines.filter((l) => l.shot_id === shot.id);
    if (shotLines.length === 0) continue;

    const shotTime = clipTimestamps.get(shot.id);
    if (!shotTime) continue;

    // Cada frase con plano asignado (`beat_index`, 30-12-2026) va DENTRO de ese plano del clip: la voz por
    // radio de quien no sale en cuadro no se pisa con el diálogo del clip. Las frases de un mismo plano se
    // reparten su tramo por palabras; las que no tienen plano, el clip entero (lo de siempre).
    const shotDuration = shotTime.to - shotTime.from;
    const beats = shot.timeline ?? [];
    const planned = beats.length ? beats[beats.length - 1].to : shot.duration_seconds || shotDuration;
    const scale = planned > 0 ? shotDuration / planned : 1;
    const groups = new Map<number, DialogueLine[]>();
    // Red de seguridad: una voz en off SIN plano en un clip cuyo diálogo sí lo tiene (la añadió el planificador
    // desde el guion, o el Director no puso `beat`) va a los planos donde nadie habla en cuadro, en orden, en
    // vez de repartirse por todo el clip encima del diálogo. Sin planos callados, el clip entero (lo de antes).
    const placed = new Set(shotLines.filter((l) => typeof l.beat_index === "number").map((l) => l.beat_index as number));
    // `placed` incluye el diálogo en cuadro (cada frase lleva el plano en el que se dice) y las voces en off ya colocadas.
    const quiet = placed.size && beats.length ? beats.map((_, k) => k).filter((k) => !placed.has(k)) : [];
    let nextQuiet = 0;
    for (const l of [...shotLines].sort((a, b) => a.order_index - b.order_index)) {
      let j = typeof l.beat_index === "number" && beats.length ? Math.min(Math.max(0, l.beat_index), beats.length - 1) : -1;
      if (j < 0 && l.kind === "narration" && quiet.length) j = quiet[Math.min(nextQuiet++, quiet.length - 1)];
      groups.set(j, [...(groups.get(j) ?? []), l]);
    }
    for (const [j, group] of groups) {
      const from = j >= 0 ? shotTime.from + beats[j].from * scale : shotTime.from;
      const span = j >= 0 ? (beats[j].to - beats[j].from) * scale : shotDuration;
      const totalWords = group.reduce((sum, l) => sum + l.text.split(/\s+/).length, 0);
      if (totalWords === 0) continue;
      let offset = 0;
      for (const line of group) {
        const duration = (line.text.split(/\s+/).length / totalWords) * span;
        result.push({
          line_id: line.id,
          shot_id: shot.id,
          speaker: line.speaker ?? "desconocido",
          text: line.text,
          kind: line.kind,
          from: from + offset,
          to: from + offset + duration,
        });
        offset += duration;
      }
    }
  }
  result.sort((a, b) => a.from - b.from);

  return result;
}

/**
 * Construye el prompt de música para una escena a partir de su spec de música.
 */
function buildMusicPrompt(scene: ScriptScene): string {
  if (!scene.music) return "";

  const { function: fn, mood, intensity } = scene.music;
  const duration = scene.duration_seconds;

  // Prompt base: función dramática + matiz + intensidad + duración
  return `${fn} music: ${mood}. Intensity ${intensity}/5. Duration: ${duration}s.`;
}

/**
 * Detecta qué líneas de narración ya están incrustadas en los clips generados.
 * Revisa el request_debug del último job de vídeo de cada plano: si el prompt contiene el texto de
 * la línea o "VOICE-OVER", esa línea ya va dentro del clip.
 *
 * @param clips  Información de los clips
 * @param lines  Líneas de diálogo/narración
 * @param jobs   Jobs de generación
 * @returns      Set con los IDs de las líneas de narración ya incrustadas
 */
function detectEmbeddedNarrations(
  clips: ClipInfo[],
  lines: DialogueLine[],
  jobs: Job[],
): Set<string> {
  const embedded = new Set<string>();

  for (const { shot } of clips) {
    // Buscar el último job de vídeo de este plano con request_debug
    const shotJobs = jobs
      .filter((j) => j.shot_id === shot.id && j.kind === "video" && j.request_debug)
      .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());

    if (shotJobs.length === 0) continue;

    const lastJob = shotJobs[0];
    const debug = lastJob.request_debug as Record<string, unknown>;

    // Prompt realmente enviado: `vulcano_request.body.prompt` (transporte Vulcano) o `prompt` (compilado).
    const req = (debug.vulcano_request ?? null) as { body?: { prompt?: unknown } } | null;
    const sentPrompt = String(req?.body?.prompt ?? debug.prompt ?? "");

    if (!sentPrompt) continue;

    // Buscar líneas de narración de este plano
    const shotNarrations = lines.filter((l) => l.shot_id === shot.id && l.kind === "narration");

    for (const line of shotNarrations) {
      // Si el prompt contiene el texto de la línea o "VOICE-OVER", la narración ya va dentro
      if (sentPrompt.includes(line.text) || sentPrompt.includes("VOICE-OVER")) {
        embedded.add(line.id);
      }
    }
  }

  return embedded;
}

/**
 * Al reconstruir el montaje, conserva de la versión anterior el id y el audio ya generado de cada tramo que
 * no ha cambiado (narración: misma línea y texto; ambiente: misma escena y prompt; música: mismas escenas,
 * cue y prompt —el prompt lleva la duración—) y la mezcla. Antes se regeneraban todos los ids: los jobs de
 * audio en curso no encontraban su tramo al terminar y el audio ya pagado se perdía (21-12-2026).
 * Los recortes de clip NO se conservan: cambian las posiciones de todo lo demás (se vuelven a aplicar con
 * update_montage).
 */
export function mergeMontageAssets(next: EpisodeMontage, prev: EpisodeMontage | null | undefined): { montage: EpisodeMontage; kept: number } {
  if (!prev) return { montage: next, kept: 0 };
  let kept = 0;
  const take = <T extends { id: string; asset?: unknown; gain_db?: number | null }>(item: T, old: T | undefined): T => {
    if (!old) return item;
    if (old.asset) kept++;
    return { ...item, id: old.id, asset: old.asset ?? item.asset ?? null, gain_db: old.gain_db ?? item.gain_db };
  };
  const narration = next.narration.map((n) =>
    take(n, prev.narration.find((o) => (n.line_id ? o.line_id === n.line_id : true) && o.text.trim() === n.text.trim())),
  );
  // Ambiente: el mismo tramo si sale de las mismas notas (escena, tipo y texto original); su audio solo
  // vale si se generó con el mismo prompt (el diseño de sonido puede haberlo cambiado).
  const ambience = next.ambience.map((a) => {
    const src = (x: typeof a) => (x.source_text ?? x.prompt).trim();
    const old = prev.ambience.find(
      (o) => (o.scene_id ?? null) === (a.scene_id ?? null) && (o.kind ?? "bed") === (a.kind ?? "bed") && (o.shot_id ?? null) === (a.shot_id ?? null) && src(o) === src(a),
    );
    if (!old) return a;
    const sameAudio = old.prompt === a.prompt && !!old.asset;
    if (sameAudio) kept++;
    return { ...a, id: old.id, asset: sameAudio ? old.asset : null, gain_db: old.gain_db ?? a.gain_db };
  });
  // Efectos añadidos a mano (update_montage.add_sfx): no salen de las escenas, así que se conservan tal
  // cual mientras sigan en el montaje los planos a los que están anclados.
  const inMontage = (id?: string | null) => !!id && next.clips.some((c) => c.shot_id === id);
  for (const o of prev.ambience) {
    if (!o.manual || !inMontage(o.start_anchor?.shot_id) || !inMontage(o.end_anchor?.shot_id)) continue;
    if (o.asset) kept++;
    ambience.push(o);
  }
  const music = next.music.map((m) => {
    const old = prev.music.find(
      (o) => (o.scene_ids ?? []).join(",") === (m.scene_ids ?? []).join(",") && (o.cue_id ?? null) === (m.cue_id ?? null) && o.prompt === m.prompt,
    );
    const merged = take(m, old);
    return old ? { ...merged, fade_in: old.fade_in ?? m.fade_in, fade_out: old.fade_out ?? m.fade_out } : merged;
  });
  // Recortes manuales del mismo plano (p. ej. el plano 25 del E1 cortado a 3 s): se conservan si son del
  // MISMO clip (`src_url`) y caben en él. Un clip regenerado empieza sin recorte: el viejo era de otro vídeo
  // (23-12-2026: el clip 18 pasó de 6 a 8 s y el montaje lo seguía cortando a 6). Sin `src_url` (montajes
  // anteriores) se conserva si cabe, como antes.
  const clips = next.clips.map((c) => {
    const old = prev.clips.find((o) => o.shot_id === c.shot_id);
    if (!old || old.out > c.out + 0.05) return c;
    if (old.src_url && c.src_url && old.src_url !== c.src_url) return c;
    return { ...c, in: old.in, out: old.out, speed: old.speed ?? c.speed, gain_db: old.gain_db ?? c.gain_db, auto_in: old.auto_in ?? null };
  });
  return { montage: { ...next, clips, narration, ambience, music, mix: prev.mix ?? next.mix ?? null }, kept };
}
