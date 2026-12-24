/**
 * Muestra de voz de un personaje (incluido el narrador): ElevenLabs **Voice Design** vía Vulcano, que
 * CREA la voz desde una descripción y devuelve 3 previews TEMPORALES (nunca se guarda en ElevenLabs:
 * la cuenta de empresa tiene slots limitados). Ver `references/03-personajes.md` (checklist de la
 * descripción) y `references/14-dialogo-y-voz.md` (cómo se usa `sample_url` como referencia real en
 * R2V). Sin coste (Vulcano reporta 0 $), así que no hay puerta de confirmación de precio como en
 * `elements.ts`; `dry_run` solo evita la llamada real.
 */
import { z } from "zod";
import { randomUUID } from "crypto";
import { def, needSeries, outcomeToText, type ToolDef, type ToolContext, type ToolOutcome } from "./shared";
import { buildAssetKey, putPublicObject } from "@/lib/storage";
import { buildVoiceReference } from "@/lib/voice-reference";
import {
  validateVoicePrompt,
  validateVoiceSampleText,
  findAudioEffectWords,
  withCleanRecording,
  mapVoiceDesignPreviews,
  mergeVoiceDesign,
  mergeVoiceChoice,
  previewArrayIndex,
  voicePickOptions,
} from "@/lib/voice-design";
import { rankXaiVoices } from "@/lib/voice-xai-match";
import { resolveCharacterGender } from "@/lib/character-gender";
import { getXaiVoicesLive } from "@/lib/voices-xai-live";

const DESIGN_VOICE_SCHEMA = z.object({
  character_id: z.string(),
  voice_prompt: z
    .string()
    .describe(
      "Descripción de la voz EN INGLÉS, lo más detallada posible, a partir de la ficha estructurada del personaje (voice.description): " +
        "sexo, edad aparente, timbre, ritmo, energía, emoción de base, e idioma + acento/variedad regional SIEMPRE " +
        '(p. ej. "a middle-aged woman with a strong Galician accent from Galicia, Spain, speaking Spanish, warm and calm tone, ' +
        'slightly hoarse, speaking at a measured pace"). 30-1000 caracteres. Describe a la PERSONA, nunca la grabación: ' +
        "sin radio, teléfono, walkie, locutor, vintage, crackle, reverb… (la voz suena así en TODA la serie). La época va en la " +
        'forma de hablar ("old-fashioned, formal mid-century diction"), no en el sonido.',
    ),
  allow_audio_effect: z
    .boolean()
    .optional()
    .describe(
      "Solo si el USUARIO pide expresamente que este personaje suene SIEMPRE con efecto (p. ej. una IA que solo habla por radio). " +
        "Por defecto la voz se pide limpia, de estudio.",
    ),
  sample_text: z
    .string()
    .describe(
      "Texto EN PERSONAJE, en el idioma de la serie (series.language), 100-1000 caracteres (límite de Vulcano), SIN etiquetas v3 " +
        "entre corchetes (Voice Design no las interpreta, las leería en voz alta).",
    ),
  dry_run: z.boolean().optional().describe("true para ver qué se enviaría sin llamar a Vulcano (sin coste real; úsalo para comprobar antes de generar)."),
});

async function runDesignCharacterVoice(
  i: z.infer<typeof DESIGN_VOICE_SCHEMA>,
  ctx: ToolContext,
): Promise<ToolOutcome> {
  const sid = needSeries(ctx);
  const chars = await ctx.repo.listCharacters(sid);
  const c = chars.find((x) => x.id === i.character_id);
  if (!c) return { status: "error", message: `No existe el personaje ${i.character_id}.` };

  const promptCheck = validateVoicePrompt(i.voice_prompt);
  if (!promptCheck.ok) return { status: "error", message: promptCheck.error };
  // La muestra elegida es la voz del personaje en TODA la serie: nada de voces «de radio» (24-12-2026).
  const effectWords = i.allow_audio_effect ? [] : findAudioEffectWords(i.voice_prompt);
  if (effectWords.length) {
    return {
      status: "error",
      message:
        `voice_prompt describe una grabación con efecto (${effectWords.join(", ")}): la voz saldría como de radio o ` +
        "antigua y así sonaría el personaje en toda la serie. Reescríbelo describiendo solo a la persona (sexo, edad, " +
        "timbre, ritmo, acento); la época va en la forma de hablar, no en el sonido. Solo si el usuario pide expresamente " +
        "que suene siempre con ese efecto, usa allow_audio_effect:true.",
    };
  }
  const designPrompt = i.allow_audio_effect ? i.voice_prompt : withCleanRecording(i.voice_prompt);
  const textCheck = validateVoiceSampleText(i.sample_text);
  if (!textCheck.ok) return { status: "error", message: textCheck.error };

  if (i.dry_run) {
    return {
      status: "ok",
      message:
        `(dry_run) Se llamaría a ElevenLabs Voice Design vía Vulcano con voice_prompt="${i.voice_prompt}" ` +
        `y sample_text="${i.sample_text}" (${i.sample_text.length} caracteres). Sin coste. Llama sin dry_run para generar las 3 previews reales.`,
    };
  }

  // Importación perezosa: mismo motivo que `createElementImageJob` en `shared.ts` (evita acoplar
  // esta tool a providers/vulcano.ts en cada arranque de los tool-groups).
  const { designVoice } = await import("@/lib/providers/vulcano");
  let result;
  try {
    result = await designVoice({ prompt: designPrompt, text: i.sample_text });
  } catch (e) {
    return { status: "error", message: `Vulcano no pudo diseñar la voz: ${(e as Error).message}` };
  }

  const previews = mapVoiceDesignPreviews(result);
  if (previews.length === 0) {
    return { status: "error", message: "Vulcano no devolvió ninguna muestra de voz (Voice Design). Inténtalo de nuevo." };
  }

  const voice = mergeVoiceDesign(c.voice, { prompt: i.voice_prompt, text: i.sample_text, previews, createdAt: new Date().toISOString() });
  await ctx.repo.updateCharacter(c.id, { voice });
  ctx.emit({ type: "patch", seriesId: sid });

  // La tarjeta con las 3 muestras (reproductor + «Elegir») la pinta la propia tool: no depende de que
  // el modelo copie los enlaces en su texto (a veces no lo hacía y el usuario no veía nada).
  const pick = voicePickOptions(c.name, previews.map((p) => p.url));
  ctx.emit({ type: "options", question: pick.question, options: pick.options });

  // Los enlaces se quedan en el resultado: `chat-reconstruct.ts` los usa para repintar la tarjeta al recargar.
  const links = previews.map((p, idx) => `[Muestra ${idx + 1} de ${c.name}](${p.url})`).join("\n");
  return {
    status: "ok",
    message:
      `ElevenLabs ha diseñado ${previews.length} muestras de voz para ${c.name} (Voice Design vía Vulcano, sin coste):\n\n${links}\n\n` +
      `YA están en el chat: el usuario ve una tarjeta con las ${previews.length} muestras (reproductor + botón «Elegir»), ` +
      `«Otras 3 muestras de ${c.name}» y «Ajustar la voz de ${c.name}». NO repitas los enlaces ni llames a present_options ` +
      `para esto: termina el turno con UNA frase corta (p. ej. «Escúchalas y elige la que mejor le pegue a ${c.name}»). ` +
      `Cuando responda «Muestra N de ${c.name}», llama a choose_character_voice con preview N (las URLs son temporales: ` +
      `nunca las uses como sample_url). «Otras 3» → design_character_voice de nuevo (mismo voice_prompt, sample_text nuevo); ` +
      `«Ajustar» → pregúntale qué cambiar de la voz.`,
  };
}

const CHOOSE_VOICE_SCHEMA = z.object({
  character_id: z.string(),
  preview: z.union([z.literal(1), z.literal(2), z.literal(3)]).describe("Cuál de las 3 muestras temporales de voice.design.previews elige el usuario: 1, 2 o 3."),
});

async function runChooseCharacterVoice(
  i: z.infer<typeof CHOOSE_VOICE_SCHEMA>,
  ctx: ToolContext,
): Promise<ToolOutcome> {
  const sid = needSeries(ctx);
  const chars = await ctx.repo.listCharacters(sid);
  const c = chars.find((x) => x.id === i.character_id);
  if (!c) return { status: "error", message: `No existe el personaje ${i.character_id}.` };

  const previews = c.voice?.design?.previews ?? [];
  const chosen = previews[previewArrayIndex(i.preview)];
  if (!chosen) {
    return {
      status: "error",
      message: `${c.name} no tiene ninguna muestra "${i.preview}" pendiente de elegir. Genera primero unas previews con design_character_voice.`,
    };
  }

  let buf: Buffer;
  try {
    const res = await fetch(chosen.url);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    buf = Buffer.from(await res.arrayBuffer());
  } catch {
    return { status: "error", message: "La muestra temporal ha caducado: pide otras 3." };
  }

  const key = buildAssetKey(sid, "voices", `${randomUUID()}.mp3`);
  const url = await putPublicObject(key, buf, "audio/mpeg");

  let voice = mergeVoiceChoice(c.voice, { preview: i.preview, sampleUrl: url, generatedAt: new Date().toISOString() });
  // Recorte de ≤ 8 s para usarlo como referencia en vídeo (Seedance suma como mucho ~30 s de audio por
  // plano). Si falla, se rellena más tarde al generar el clip (ensureVoiceReference en jobs/submit).
  try {
    voice = { ...voice, ...(await buildVoiceReference(sid, url, buf)) };
  } catch (err) {
    console.error(`[voice] no se pudo recortar la muestra de ${c.name}:`, err);
  }
  await ctx.repo.updateCharacter(c.id, { voice });
  ctx.emit({ type: "patch", seriesId: sid });

  return {
    status: "ok",
    message:
      `Voz de ${c.name} fijada a la muestra ${i.preview}: [Voz de ${c.name}](${url}). Ahora, en este mismo turno y sin preguntar, elige TÚ ` +
      `su voz de Grok con list_provider_voices + set_character_provider_voice y díselo en una frase (Seedance usa esta muestra; ` +
      `Grok necesita una voz de su catálogo; el personaje lleva siempre las dos).`,
  };
}

const LIST_PROVIDER_VOICES_SCHEMA = z.object({
  provider: z.enum(["xai"]).describe('Hoy solo "xai" (Grok) tiene catálogo propio de voces de referencia.'),
  character_id: z
    .string()
    .optional()
    .describe("Si se da, se ordenan por cercanía a su voz y se filtra por su sexo (`character.gender`, o inferido de toda su ficha si falta; se puede forzar con `gender`)."),
  gender: z.enum(["male", "female"]).optional().describe("Fuerza el sexo si el del personaje falta o se quiere forzar, o sin `character_id`."),
  top_n: z.number().optional().describe("Cuántas candidatas devolver (por defecto 6)."),
});

async function runListProviderVoices(
  i: z.infer<typeof LIST_PROVIDER_VOICES_SCHEMA>,
  ctx: ToolContext,
): Promise<ToolOutcome> {
  const sid = needSeries(ctx);
  const series = await ctx.repo.getSeries(sid);
  let description: string | null = null;
  let currentVoiceId: string | null = null;
  let characterLabel = "";
  let resolvedGender: "male" | "female" | null = i.gender ?? null;
  // Voces ya asignadas a OTROS personajes de la serie: se marcan para no repetirlas (dos personajes
  // con la misma voz no se distinguen en un plano compartido).
  const usedBy = new Map<string, string>();
  const chars = await ctx.repo.listCharacters(sid);
  for (const other of chars) {
    const vid = other.id !== i.character_id ? other.voice?.voice_ids?.[i.provider] : null;
    if (vid && !usedBy.has(vid)) usedBy.set(vid, other.name);
  }
  if (i.character_id) {
    const c = chars.find((x) => x.id === i.character_id);
    if (!c) return { status: "error", message: `No existe el personaje ${i.character_id}.` };
    description = c.voice?.description ?? c.description ?? null;
    currentVoiceId = c.voice?.voice_ids?.[i.provider] ?? null;
    characterLabel = ` para ${c.name}`;
    resolvedGender = i.gender ?? resolveCharacterGender(c);
  }

  // Catálogo vivo desde Vulcano + análisis estático (con fallback al estático si Vulcano no responde).
  const live = await getXaiVoicesLive();
  const ranked = rankXaiVoices({ gender: resolvedGender, description, language: series?.language, topN: i.top_n ?? 6, voices: live.voices });
  const lines = ranked.map(({ voice, reason }) => {
    const preview = voice.previewUrl(series?.language);
    const marker =
      voice.voice_id === currentVoiceId
        ? " (ya elegida)"
        : usedBy.has(voice.voice_id)
          ? ` (ya la usa ${usedBy.get(voice.voice_id)}: evítala)`
          : "";
    const fallbackNote = preview.isSpanishFallback ? " [muestra en español; aún no hay preview en el idioma de la serie]" : "";
    return `- ${voice.voice_id} (${voice.name})${marker}: ${reason} Preview: ${preview.url}${fallbackNote}`;
  });

  return {
    status: "ok",
    message:
      `Candidatas de voz de Grok${characterLabel} (sexo: ${resolvedGender ?? "desconocido, sin filtrar"}, catálogo vivo desde Vulcano):\n` +
      `${lines.join("\n")}\n\n` +
      (live.unclassified.length
        ? `Voces nuevas de xAI aún sin analizar (sin sexo ni muestra): ${live.unclassified.map((v) => v.voice_id).join(", ")}.\n\n`
        : "") +
      `Elige TÚ la que mejor encaje con set_character_provider_voice (sin preguntar) y explícaselo en una frase; el usuario puede cambiarla en la ficha. ` +
      `No repitas una voz que ya use otro personaje de la serie salvo que no quede otra del mismo sexo.`,
    data: {
      candidates: ranked.map(({ voice, score, reason }) => ({
        voice_id: voice.voice_id,
        name: voice.name,
        gender: voice.gender,
        pitch: voice.pitch,
        expressiveness: voice.expressiveness,
        pace: voice.pace,
        energy: voice.energy,
        score,
        reason,
        preview_url: voice.previewUrl(series?.language).url,
      })),
    },
  };
}

const SET_PROVIDER_VOICE_SCHEMA = z.object({
  character_id: z.string(),
  provider: z.enum(["xai"]),
  voice_id: z.string().describe("voice_id del catálogo de src/lib/voices-xai.ts (ver list_provider_voices)"),
});

async function runSetCharacterProviderVoice(
  i: z.infer<typeof SET_PROVIDER_VOICE_SCHEMA>,
  ctx: ToolContext,
): Promise<ToolOutcome> {
  const sid = needSeries(ctx);
  const chars = await ctx.repo.listCharacters(sid);
  const c = chars.find((x) => x.id === i.character_id);
  if (!c) return { status: "error", message: `No existe el personaje ${i.character_id}.` };

  // Catálogo vivo desde Vulcano + análisis estático (con fallback al estático si Vulcano no responde).
  const live = await getXaiVoicesLive();
  const entry = live.voices.find((v) => v.voice_id === i.voice_id);
  const newVoice = live.unclassified.find((v) => v.voice_id === i.voice_id);
  if (!entry && !newVoice) {
    return { status: "error", message: `"${i.voice_id}" no está en el catálogo de voces de Grok. Consulta list_provider_voices para ver las disponibles.` };
  }

  const voice = { ...(c.voice ?? {}), voice_ids: { ...(c.voice?.voice_ids ?? {}), [i.provider]: i.voice_id } };
  await ctx.repo.updateCharacter(c.id, { voice });
  ctx.emit({ type: "patch", seriesId: sid });

  return {
    status: "ok",
    message: entry
      ? `Voz de Grok de ${c.name} fijada a "${entry.name}" (tono ${entry.pitch}, ritmo ${entry.pace}, expresividad ${entry.expressiveness}, energía ${entry.energy}).`
      : `Voz de Grok de ${c.name} fijada a "${newVoice!.name}" (voz nueva de xAI, aún sin analizar).`,
  };
}

const SHOW_SAMPLES_SCHEMA = z.object({ character_id: z.string() });

/** Vuelve a enseñar la tarjeta de las muestras YA generadas (sin llamar a Vulcano). */
async function runShowVoiceSamples(i: z.infer<typeof SHOW_SAMPLES_SCHEMA>, ctx: ToolContext): Promise<ToolOutcome> {
  const sid = needSeries(ctx);
  const c = (await ctx.repo.listCharacters(sid)).find((x) => x.id === i.character_id);
  if (!c) return { status: "error", message: `No existe el personaje ${i.character_id}.` };
  const previews = c.voice?.design?.previews ?? [];
  if (previews.length === 0) {
    return { status: "error", message: `${c.name} no tiene muestras pendientes: genera 3 con design_character_voice.` };
  }
  const pick = voicePickOptions(c.name, previews.map((p) => p.url));
  ctx.emit({ type: "options", question: pick.question, options: pick.options });
  const links = previews.map((p, idx) => `[Muestra ${idx + 1} de ${c.name}](${p.url})`).join("\n");
  return {
    status: "ok",
    message:
      `Tarjeta con las ${previews.length} muestras de ${c.name} mostrada otra vez en el chat:\n\n${links}\n\n` +
      `NO repitas los enlaces: termina el turno con UNA frase corta. Si al elegir una choose_character_voice dice que ` +
      `ha caducado, ofrece generar otras 3.`,
  };
}

export const VOICE_TOOLS: ToolDef[] = [
  def({
    name: "design_character_voice",
    description:
      "Diseña (o rediseña) la MUESTRA DE VOZ de un personaje — también del narrador — con ElevenLabs " +
      "Voice Design vía Vulcano: CREA la voz desde `voice_prompt` (descripción EN INGLÉS) y devuelve 3 " +
      "previews TEMPORALES a partir de `sample_text` (EN PERSONAJE, en el idioma de la serie). Nunca se " +
      "guarda en ElevenLabs. Lee `references/03-personajes.md` antes de la primera. Sin coste real " +
      "(Vulcano reporta 0 $), síncrona: no hace falta `wait_for_jobs`. Guarda las 3 previews en " +
      "`voice.design.previews`; el usuario elige una con `choose_character_voice`, que la copia a " +
      "nuestro S3 de forma permanente en `voice.sample_url` (referencia real de voz para R2V como Seedance 2.5).",
    schema: DESIGN_VOICE_SCHEMA,
    async run(i, ctx) {
      return outcomeToText(await runDesignCharacterVoice(i, ctx), "design_character_voice");
    },
    async runStructured(i, ctx) {
      return runDesignCharacterVoice(i, ctx);
    },
  }),

  def({
    name: "show_voice_samples",
    description:
      "Vuelve a enseñar en el chat la tarjeta (reproductor + «Elegir») con las 3 muestras YA generadas de un " +
      "personaje (`voice.design.previews`), sin generar nada ni coste. Úsala cuando el usuario pida ver/oír otra vez " +
      "las muestras. NUNCA pegues los enlaces de las muestras en tu texto: usa esta tool.",
    schema: SHOW_SAMPLES_SCHEMA,
    async run(i, ctx) {
      return outcomeToText(await runShowVoiceSamples(i, ctx), "show_voice_samples");
    },
    async runStructured(i, ctx) {
      return runShowVoiceSamples(i, ctx);
    },
  }),

  def({
    name: "choose_character_voice",
    description:
      "Elige una de las 3 previews TEMPORALES de `voice.design.previews` (1, 2 o 3) tras `design_character_voice`: " +
      "descarga su audio y lo sube a nuestro S3 de forma permanente en `voice.sample_url` (las previews caducan, " +
      "nunca sirven como referencia final). Gratis, sin confirmación. Si la URL temporal ya caducó, devuelve un " +
      "error claro para pedir otras 3.",
    schema: CHOOSE_VOICE_SCHEMA,
    async run(i, ctx) {
      return outcomeToText(await runChooseCharacterVoice(i, ctx), "choose_character_voice");
    },
    async runStructured(i, ctx) {
      return runChooseCharacterVoice(i, ctx);
    },
  }),

  def({
    name: "list_provider_voices",
    description:
      "Lista las voces de catálogo de un proveedor R2V (hoy solo `xai`/Grok, que SOLO acepta voces de su " +
      "propio catálogo como referencia, nunca audio propio). Sin `character_id`, da las 28 ordenadas por " +
      "defecto; con él, las ordena por cercanía a `voice.description` del personaje y filtra por su sexo " +
      "(inferido, o el de `gender`). Úsala justo después de `choose_character_voice` para elegir también " +
      "la voz de Grok de ese personaje (ver `references/14-dialogo-y-voz.md`). Gratis, sin coste.",
    schema: LIST_PROVIDER_VOICES_SCHEMA,
    async run(i, ctx) {
      return outcomeToText(await runListProviderVoices(i, ctx), "list_provider_voices");
    },
    async runStructured(i, ctx) {
      return runListProviderVoices(i, ctx);
    },
  }),

  def({
    name: "set_character_provider_voice",
    description:
      "Fija la voz de catálogo de un proveedor R2V para un personaje (hoy `xai`/Grok): valida que `voice_id` " +
      "exista en el catálogo y la guarda en `voice.voice_ids.xai`, sin tocar el resto de la voz (descripción, " +
      "muestra de ElevenLabs…). Gratis, sin coste ni confirmación.",
    schema: SET_PROVIDER_VOICE_SCHEMA,
    async run(i, ctx) {
      return outcomeToText(await runSetCharacterProviderVoice(i, ctx), "set_character_provider_voice");
    },
    async runStructured(i, ctx) {
      return runSetCharacterProviderVoice(i, ctx);
    },
  }),
];
