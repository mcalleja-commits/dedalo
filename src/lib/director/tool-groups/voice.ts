/**
 * Muestra de voz de un personaje (incluido el narrador): ElevenLabs `eleven_v3` vía Vulcano. Ver
 * `references/03-personajes.md` (checklist de la descripción) y `references/14-dialogo-y-voz.md`
 * (cómo se usa `sample_url` como referencia real en R2V). Método común con `elements.ts` (puerta de
 * coste de dos pasos), pero el coste depende de la longitud del texto, no es fijo.
 */
import { z } from "zod";
import { def, needSeries, budgetCap, outcomeToText, type ToolDef, type ToolContext, type ToolOutcome } from "./shared";
import { VOICES, voiceLabel } from "@/lib/voices";
import {
  ELEVEN_V3_ENGINE,
  estimateVoiceSampleCostUsd,
  validateSampleText,
  pickDefaultVoiceId,
  composeDefaultSampleText,
  decideVoiceSampleAction,
  voiceGenderMismatch,
} from "@/lib/voice-sample";
import { findXaiVoice } from "@/lib/voices-xai";
import { rankXaiVoices } from "@/lib/voice-xai-match";
import { resolveCharacterGender } from "@/lib/character-gender";

const GENERATE_VOICE_SCHEMA = z.object({
  character_id: z.string(),
  voice_id: z
    .string()
    .optional()
    .describe(
      "id ElevenLabs del catálogo (src/lib/voices.ts); si se omite, se elige solo respetando el sexo del personaje y puntuando por " +
        "la descripción de voz. Si se da uno de otro sexo, se rechaza salvo force_voice:true.",
    ),
  sample_text: z
    .string()
    .optional()
    .describe(
      "150-300 caracteres, EN PERSONAJE, en el idioma de la serie, empezando por etiquetas v3 entre corchetes que codifiquen " +
        'acento y tono, p. ej. "[Galician accent from Galicia, Spain] [tired, restrained] …". Si se omite, se reusa el de la última muestra del personaje (o uno genérico si no hay).',
    ),
  dry_run: z.boolean().optional().describe("true para comprobar sin gastar ni encolar nada: devuelve el coste y la opción de generar."),
  user_confirmed_cost: z.boolean().optional().describe("true cuando el usuario ya vio el coste y pidió generar"),
  force_voice: z
    .boolean()
    .optional()
    .describe("true para usar `voice_id` aunque su sexo de catálogo no coincida con el del personaje (p. ej. una voz distorsionada a propósito). Por defecto se bloquea ese caso."),
});

async function runGenerateCharacterVoice(
  i: z.infer<typeof GENERATE_VOICE_SCHEMA>,
  ctx: ToolContext,
): Promise<ToolOutcome> {
  const sid = needSeries(ctx);
  const chars = await ctx.repo.listCharacters(sid);
  const c = chars.find((x) => x.id === i.character_id);
  if (!c) return { status: "error", message: `No existe el personaje ${i.character_id}.` };

  const voiceId = i.voice_id ?? pickDefaultVoiceId(c);
  if (!VOICES.some((v) => v.id === voiceId)) {
    return {
      status: "error",
      message: `"${voiceId}" no está en el catálogo de voces de ElevenLabs. Elige uno de: ${VOICES.map((v) => `${v.id} (${v.label})`).join(", ")}.`,
    };
  }
  // Solo se comprueba cuando `voice_id` viene explícito: el auto-elegido (`pickDefaultVoiceId`) ya
  // respeta el sexo del personaje por construcción, nunca puede contradecirlo.
  if (i.voice_id && !i.force_voice) {
    const gender = resolveCharacterGender(c);
    if (voiceGenderMismatch(voiceId, gender)) {
      return {
        status: "error",
        message:
          `"${voiceLabel(voiceId)}" es una voz ${VOICES.find((v) => v.id === voiceId)?.gender === "male" ? "masculina" : "femenina"}, pero ${c.name} ` +
          `es ${gender === "male" ? "un personaje masculino" : "un personaje femenino"}. Elige una voz de su sexo (omite voice_id para que se elija sola), ` +
          `o pasa force_voice:true si es intencional.`,
      };
    }
  }
  // Sin texto explícito (botón «Regenerar voz» del estudio) se reusa el de la última muestra —el que
  // escribió el Director, con sus etiquetas de acento— para que manual y Director suenen igual.
  const savedText = c.voice?.sample_text?.trim();
  const sampleText = i.sample_text?.trim() || savedText || composeDefaultSampleText(c);
  const validated = validateSampleText(sampleText);
  if (!validated.ok) return { status: "error", message: validated.error };

  const cost = estimateVoiceSampleCostUsd(sampleText);
  const decision = decideVoiceSampleAction({
    costUsd: cost,
    budgetCapUsd: budgetCap(),
    dryRun: i.dry_run,
    requiresUserConfirmation: ctx.actor === "user",
    confirmed: i.user_confirmed_cost === true,
  });

  if (decision.kind === "blocked") {
    return { status: "blocked", code: "budget_cap", message: `Coste ($${cost.toFixed(3)}) supera el cap de presupuesto ($${decision.cap}).` };
  }
  if (decision.kind === "confirm") {
    return {
      status: "needs_confirmation",
      code: "ready",
      message: `Voz elegida: ${voiceLabel(voiceId)}. Muestra (${sampleText.length} caracteres): "${sampleText}".`,
      cost_usd: cost,
      options: [
        {
          id: "confirm",
          label: c.voice?.sample_url ? "Regenerar voz" : "Generar voz",
          input_patch: { character_id: c.id, voice_id: voiceId, sample_text: sampleText, dry_run: false, user_confirmed_cost: true },
        },
      ],
    };
  }

  const job = await ctx.repo.createJob({
    series_id: sid,
    kind: "audio",
    provider: "vulcano",
    model: "elevenlabs",
    label: `Voz de ${c.name}`,
    cost_usd: cost,
    target: { entity: "character", id: c.id, field: "voice_sample_url" },
    payload: { prompt: sampleText, voiceId, engine: ELEVEN_V3_ENGINE },
  });
  // Importación perezosa: mismo motivo que `createElementImageJob` en `shared.ts` (evita ciclos
  // estáticos entre `tool-groups/*` y `jobs/engine.ts`).
  const { getEngine } = await import("@/lib/jobs/engine");
  getEngine().kick();
  ctx.emit({ type: "patch", seriesId: sid });

  return {
    status: "ok",
    message: `Muestra de voz de ${c.name} encolada (job ${job.id}, coste ~$${cost.toFixed(3)}). Síguela con wait_for_jobs y enséñasela al usuario como [Voz de ${c.name}](url) para que la escuche en el reproductor del chat antes de decidir.`,
    cost_usd: cost,
    data: { job_ids: [job.id] },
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
  if (i.character_id) {
    const chars = await ctx.repo.listCharacters(sid);
    const c = chars.find((x) => x.id === i.character_id);
    if (!c) return { status: "error", message: `No existe el personaje ${i.character_id}.` };
    description = c.voice?.description ?? c.description ?? null;
    currentVoiceId = c.voice?.voice_ids?.[i.provider] ?? null;
    characterLabel = ` para ${c.name}`;
    resolvedGender = i.gender ?? resolveCharacterGender(c);
  }

  const ranked = rankXaiVoices({ gender: resolvedGender, description, language: series?.language, topN: i.top_n ?? 6 });
  const lines = ranked.map(({ voice, reason }) => {
    const preview = voice.previewUrl(series?.language);
    const marker = voice.voice_id === currentVoiceId ? " (ya elegida)" : "";
    const fallbackNote = preview.isSpanishFallback ? " [muestra en español; aún no hay preview en el idioma de la serie]" : "";
    return `- ${voice.voice_id} (${voice.name})${marker}: ${reason} Preview: ${preview.url}${fallbackNote}`;
  });

  return {
    status: "ok",
    message:
      `Candidatas de voz de Grok${characterLabel} (sexo: ${resolvedGender ?? "desconocido, sin filtrar"}):\n` +
      `${lines.join("\n")}\n\nElige una con set_character_provider_voice.`,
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

  const entry = findXaiVoice(i.voice_id);
  if (!entry) {
    return { status: "error", message: `"${i.voice_id}" no está en el catálogo de voces de Grok. Consulta list_provider_voices para ver las disponibles.` };
  }

  const voice = { ...(c.voice ?? {}), voice_ids: { ...(c.voice?.voice_ids ?? {}), [i.provider]: i.voice_id } };
  await ctx.repo.updateCharacter(c.id, { voice });
  ctx.emit({ type: "patch", seriesId: sid });

  return {
    status: "ok",
    message: `Voz de Grok de ${c.name} fijada a "${entry.name}" (tono ${entry.pitch}, ritmo ${entry.pace}, expresividad ${entry.expressiveness}, energía ${entry.energy}).`,
  };
}

export const VOICE_TOOLS: ToolDef[] = [
  def({
    name: "generate_character_voice",
    description:
      "💰 Genera (o regenera) la MUESTRA DE VOZ de un personaje — también del narrador — con ElevenLabs " +
      "`eleven_v3` vía Vulcano, a partir de un texto corto EN PERSONAJE con etiquetas v3 de acento y tono. " +
      "`voice_id` es OPCIONAL: si lo omites, se elige solo (respetando SIEMPRE el sexo del personaje, " +
      "`gender`, y puntuando por la descripción de voz contra el catálogo de src/lib/voices.ts); si lo das " +
      "tú y es de un sexo distinto al del personaje, se rechaza salvo `force_voice:true`. Lee " +
      "`references/03-personajes.md` antes de la primera. Cuesta dinero real (precio por caracteres): " +
      "pide aprobación. La muestra queda en `voice.sample_url` y sirve de referencia real de voz para " +
      "modelos R2V como Seedance 2.5.",
    schema: GENERATE_VOICE_SCHEMA,
    async run(i, ctx) {
      return outcomeToText(await runGenerateCharacterVoice(i, ctx), "generate_character_voice");
    },
    async runStructured(i, ctx) {
      return runGenerateCharacterVoice(i, ctx);
    },
  }),

  def({
    name: "list_provider_voices",
    description:
      "Lista las voces de catálogo de un proveedor R2V (hoy solo `xai`/Grok, que SOLO acepta voces de su " +
      "propio catálogo como referencia, nunca audio propio). Sin `character_id`, da las 28 ordenadas por " +
      "defecto; con él, las ordena por cercanía a `voice.description` del personaje y filtra por su sexo " +
      "(inferido, o el de `gender`). Úsala justo después de `generate_character_voice` para elegir también " +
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
