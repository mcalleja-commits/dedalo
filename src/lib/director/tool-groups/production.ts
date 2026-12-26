/**
 * Paso 7 · Producción y `set_cover` del paso 8 (la propuesta y la generación de la portada están en
 * `cover.ts`). Ver `references/07-produccion.md` y `references/08-portada.md`.
 */
import { z } from "zod";
import type { ModelLimits } from "@/lib/types";
import { hasBuzzyAuth, listAllProviderCapabilities } from "@/lib/providers";
import { getVideoModelSource } from "@/lib/models/video-source";
import { estimateShotCost } from "@/lib/production";
import { def, needSeries, BUZZY_AUTH_LINK, type ToolDef } from "./shared";

type ProviderCaps = Awaited<ReturnType<typeof listAllProviderCapabilities>>;
const EMPTY_CAPS: ProviderCaps = { video_source: getVideoModelSource(), video: [], image: [], audio: [] };

export const PRODUCTION_TOOLS: ToolDef[] = [
  def({
    name: "check_video_setup",
    description:
      "Checklist previo a producir vídeo de un episodio: indica si el proveedor es Buzzy y, si lo es, si " +
      "la cuenta está autenticada. Llámalo ANTES de generate_shot/generate_episode cuando el proveedor sea Buzzy.",
    schema: z.object({ provider: z.enum(["buzzy", "vulcano", "auto"]).optional() }),
    async run(i) {
      const provider = i.provider ?? "auto";
      if (provider === "vulcano") return "Proveedor Vulcano: no requiere login. Puedes generar directamente.";
      const connected = await hasBuzzyAuth();
      if (provider === "buzzy") {
        return connected
          ? "Buzzy está conectado ✅. Puedes generar con generate_shot/generate_episode (provider=buzzy)."
          : `Buzzy NO está conectado. Ofrece al usuario este enlace para autenticarse: ${BUZZY_AUTH_LINK}. Cuando confirme, reintenta. Alternativa sin login: usar Vulcano.`;
      }
      return connected
        ? "Modo auto: usará Buzzy (conectado)."
        : "Modo auto: Buzzy no está conectado, así que usará Vulcano (sin login). Puedes generar directamente.";
    },
  }),

  def({
    name: "list_video_models",
    description:
      "Modelos de vídeo disponibles con sus límites: duración mínima y máxima por clip, resoluciones, " +
      "ratios admitidos, si generan audio nativo, precio por segundo, referencias que admiten y modos de clip (`clip_modes`: r2v = Omni Reference, siempre; first_last = Start & end frame, solo si el modelo lo admite). La lista " +
      "sale de la FUENTE configurada (`source`): `json` = lista blanca curada (Grok, Wiro, OpenRouter; el " +
      "primero de cada proveedor es su modelo por defecto) o `vulcano` = catálogo en vivo. Léelos siempre " +
      "de aquí, no los supongas ni ofrezcas otros: la planificación de clips los necesita. Preséntalos con " +
      "present_options, primero los probados (`verified`) y los que compilan referencias (`r2v`).",
    schema: z.object({}),
    async run() {
      const caps = await listAllProviderCapabilities().catch(() => EMPTY_CAPS);
      const models = caps.video.filter((p): p is NonNullable<typeof p> => !!p).flatMap((prov) =>
        prov.models.map((m, idx) => ({
          provider: prov.provider,
          provider_default: caps.video_source === "json" && idx === 0,
          model: m.model,
          display_name: `${prov.display_name} · ${m.display_name}`,
          min_duration_seconds: m.durations.min,
          max_duration_seconds: m.durations.max,
          resolutions: m.resolutions,
          aspect_ratios: m.ratios,
          native_audio: !!m.supports_audio,
          // Modos del clip: Omni Reference siempre; Start & end frame (`first_last`) solo si el modelo lo admite.
          clip_modes: m.generation_modes.includes("first_last") ? ["r2v", "first_last"] : ["r2v"],
          // Precio real: $/s para modelos base; para routers (sin $/s fiable) el precio de catálogo
          // por clip. estimate_production_cost usa esta MISMA fuente (resolveVideoModelCaps): si aquí
          // sale null, ahí también se marca como "sin precio conocido".
          cost_per_second: m.cost_per_second ?? null,
          catalog_cost: m.catalog_cost ?? null,
          // Solo en la lista blanca: referencias que admite el modelo, si Dedalo ya las compila y si está probado.
          ...(m.references !== undefined
            ? { references: m.references, r2v: !!m.r2v, verified: !!m.verified, notes: m.notes ?? null }
            : {}),
        })),
      );
      const note =
        caps.video_source === "json"
          ? "Fuente: lista blanca (src/config/video-models.json). Ofrece SOLO estos modelos. r2v=false: Dedalo aún no compila sus referencias (irá con texto y, si hay, primer fotograma)."
          : "Fuente: catálogo en vivo de Vulcano (duraciones/resoluciones genéricas: Vulcano no las expone).";
      return JSON.stringify({ source: caps.video_source, note, models }, null, 2);
    },
  }),

  def({
    name: "set_production_settings",
    description:
      "Guarda los ajustes de producción de la serie activa: proveedor, modelo de vídeo, resolución, ratio " +
      "(se sincroniza con el ratio de la serie) y banda sonora (activada y descripción). Léelos antes con " +
      "list_video_models. Se aplican a los clips que se generen a partir de ahora. La primera vez van todos; " +
      "después, lo que no pases se queda como estaba (p. ej. solo generation_order). visual_storyboard \"on\" = " +
      "«fotograma primero» (26-12-2026): cada escena tiene su imagen maestra (decorado) y cada corte su viñeta, que va al vídeo como @Image1 " +
      "con un prompt corto; los \"continue\" parten del último fotograma real del anterior. Va con generation_order \"plan\". " +
      "Por defecto frame_review \"auto\": generate_episode dibuja decorado → viñeta → vídeo en la misma cadena y se aprueban solas, " +
      "sin que el usuario valide nada; \"manual\" solo si el usuario pide revisar los fotogramas antes de rodar.",
    schema: z.object({
      provider: z.string().optional(),
      model: z.string().optional(),
      resolution: z.string().optional(),
      aspect_ratio: z.string().optional(),
      soundtrack_enabled: z.boolean().optional(),
      soundtrack_description: z.string().optional().describe("estilo de música, p.ej. 'cuerdas tensas y graves, thriller'"),
      visual_storyboard: z.enum(["on", "off"]).optional().describe("«Fotograma primero»: on = maestra por escena + viñeta por corte como primer fotograma del vídeo (recomendado)"),
      frame_review: z.enum(["auto", "manual"]).optional().describe("auto (por defecto) = decorados y viñetas se generan y aprueban solos al rodar; manual = el usuario los aprueba en la pestaña Fotogramas antes"),
      video_prompt_style: z.enum(["sections", "compact"]).optional().describe("Forma del prompt del vídeo con fotograma primero: sections (por defecto, por apartados) o compact (pocas líneas seguidas, a lo Buzzy). Solo si el usuario lo pide"),
      generation_order: z
        .enum(["strict", "by_scene", "plan"])
        .optional()
        .describe("Orden de los clips: strict = de uno en uno; by_scene = escenas en paralelo; plan = por dependencias reales: los \"continue\" esperan al vídeo anterior y los cortes van en paralelo (hasta 3 vídeos)"),
    }),
    async run(i, ctx) {
      const sid = needSeries(ctx);
      const prev = (await ctx.repo.getSeries(sid))?.production_settings ?? null;
      const provider = i.provider ?? prev?.provider;
      const model = i.model ?? prev?.model;
      const resolution = i.resolution ?? prev?.resolution;
      const aspectRatio = i.aspect_ratio ?? prev?.aspect_ratio;
      const soundtrackEnabled = i.soundtrack_enabled ?? prev?.soundtrack?.enabled;
      if (!provider || !model || !resolution || !aspectRatio || soundtrackEnabled === undefined) {
        return "⚠️ Faltan ajustes: la primera vez hay que pasar provider, model, resolution, aspect_ratio y soundtrack_enabled (léelos con list_video_models).";
      }
      const sameModel = !!prev && prev.provider === provider && prev.model === model;
      let model_limits: ModelLimits | null = sameModel ? prev?.model_limits ?? null : null;
      if (!sameModel || i.provider || i.model) {
        const caps = await listAllProviderCapabilities().catch(() => EMPTY_CAPS);
        const provCaps = caps.video.find((p) => p && p.provider === provider);
        const modelCaps = provCaps?.models.find((m) => m.model === model);
        model_limits = modelCaps
          ? {
              min_duration_seconds: modelCaps.durations.min,
              max_duration_seconds: modelCaps.durations.max,
              resolutions: modelCaps.resolutions,
              aspect_ratios: modelCaps.ratios,
              native_audio: !!modelCaps.supports_audio,
              cost_per_second: modelCaps.cost_per_second ?? null,
            }
          : null;
      }
      const s = await ctx.repo.updateSeries(sid, {
        aspect_ratio: aspectRatio,
        production_settings: {
          // Los demás ajustes (revisión de toma, fotograma de continuidad…) se conservan.
          ...(prev ?? {}),
          provider, model, model_limits, resolution, aspect_ratio: aspectRatio,
          soundtrack: {
            enabled: soundtrackEnabled,
            description: i.soundtrack_description !== undefined ? i.soundtrack_description : i.soundtrack_enabled === undefined ? prev?.soundtrack?.description ?? null : null,
          },
          ...(i.visual_storyboard ? { visual_storyboard: i.visual_storyboard } : {}),
          ...(i.generation_order ? { generation_order: i.generation_order } : {}),
          ...(i.frame_review ? { frame_review: i.frame_review } : {}),
          ...(i.video_prompt_style ? { video_prompt_style: i.video_prompt_style } : {}),
        },
      });
      ctx.emit({ type: "patch", seriesId: sid });
      const limitsNote = model_limits ? ` (${model_limits.min_duration_seconds}-${model_limits.max_duration_seconds}s/clip)` : " (límites del modelo no encontrados en el catálogo: pídele al usuario que revise list_video_models)";
      const ps = s.production_settings;
      const sbNote = ps?.visual_storyboard === "on" ? `, fotograma primero activado (orden ${ps.generation_order ?? "plan"}, fotogramas ${ps.frame_review === "manual" ? "con revisión manual" : "automáticos"}, prompt ${ps.video_prompt_style === "compact" ? "compacto" : "por apartados"})` : ps?.generation_order ? `, orden ${ps.generation_order}` : "";
      return `Ajustes de producción guardados para "${s.title}": ${provider}/${model}${limitsNote}, ${resolution}, ${aspectRatio}, música ${soundtrackEnabled ? "activada" : "desactivada"}${sbNote}.`;
    },
  }),

  def({
    name: "get_production_settings",
    description: "Devuelve los ajustes de producción guardados de la serie activa (o null si aún no se han fijado). No cambia nada.",
    schema: z.object({}),
    async run(_i, ctx) {
      const sid = needSeries(ctx);
      const s = await ctx.repo.getSeries(sid);
      return JSON.stringify(s?.production_settings ?? null, null, 2);
    },
  }),

  def({
    name: "estimate_production_cost",
    description:
      "Estima el coste REAL de producir uno o varios episodios o toda la serie, con el precio en vivo " +
      "del modelo EFECTIVO de cada plano (el que tenga fijado el propio plano; si está vacío, el de los " +
      "ajustes de producción de la serie). Separa lo YA generado (no suma al total pendiente) de lo pendiente, y si algún plano usa " +
      "un modelo sin precio conocido en el catálogo lo avisa en vez de inventar un coste. Los clips " +
      "encadenados (\"continue\") no suman coste de fotograma. No gasta nada: solo lee y calcula.",
    schema: z.object({
      node_codes: z.array(z.string()).optional().describe("subconjunto de episodios a estimar; si se omite, estima la serie entera"),
    }),
    async run(i, ctx) {
      const sid = needSeries(ctx);
      const series = await ctx.repo.getSeries(sid);
      if (!series) return "No hay serie activa.";
      const allNodes = await ctx.repo.listNodes(sid);
      const allShots = await ctx.repo.listShots(sid);
      const caps = await listAllProviderCapabilities().catch(() => EMPTY_CAPS);

      let nodes = allNodes;
      let scope = "la serie completa";
      if (i.node_codes?.length) {
        const missing = i.node_codes.filter((c) => !allNodes.some((n) => n.code === c));
        if (missing.length) return `No existen estos episodios: ${missing.join(", ")}.`;
        nodes = allNodes.filter((n) => i.node_codes!.includes(n.code));
        scope = `${nodes.length} episodio(s): ${nodes.map((n) => n.code).join(", ")}`;
      }
      if (nodes.length === 0) return "Esta serie todavía no tiene episodios.";

      let totalPending = 0;
      let totalGenerated = 0;
      const unknownPriceModels = new Map<string, { shots: number; seconds: number }>();
      const linesByNode: string[] = [];

      for (const node of nodes) {
        const shots = allShots.filter((s) => s.node_id === node.id).sort((a, b) => a.order_index - b.order_index);
        if (shots.length === 0) {
          linesByNode.push(`· ${node.code} (${node.title ?? "sin título"}): sin planos planificados todavía.`);
          continue;
        }

        let pendingUsd = 0;
        let generatedUsd = 0;
        let pendingSeconds = 0;
        let generatedSeconds = 0;
        let pendingClips = 0;
        let generatedClips = 0;
        const modelsUsed = new Set<string>();

        shots.forEach((shot) => {
          const duration = shot.duration_seconds || 5;
          const isAlreadyGenerated = !!shot.clip_video_url;
          const est = estimateShotCost(shot, { series }, caps);

          const modelLabel = `${est.effective.provider}/${est.effective.model || "(modelo por defecto)"} · ${est.effective.resolution}`;
          modelsUsed.add(modelLabel);

          if (est.unknown_price) {
            const key = `${est.effective.provider}/${est.effective.model || "(modelo por defecto)"}`;
            const prev = unknownPriceModels.get(key) ?? { shots: 0, seconds: 0 };
            unknownPriceModels.set(key, { shots: prev.shots + 1, seconds: prev.seconds + duration });
          }

          const shotCost = (est.video_cost_usd ?? 0) + est.frame_cost_usd; // el fotograma SÍ tiene precio fijo conocido aunque el vídeo no

          if (isAlreadyGenerated) {
            generatedClips++;
            generatedSeconds += duration;
            generatedUsd += shotCost;
          } else {
            pendingClips++;
            pendingSeconds += duration;
            if (!est.unknown_price) pendingUsd += shotCost;
            // si el vídeo no tiene precio conocido, NO se suma al total (se deja fuera y se avisa aparte)
          }
        });

        totalPending += pendingUsd;
        totalGenerated += generatedUsd;

        const parts = [`· ${node.code} (${node.title ?? "sin título"}):`];
        if (pendingClips) parts.push(`${pendingClips} plano(s) pendientes, ${pendingSeconds}s, ~$${pendingUsd.toFixed(3)}`);
        if (generatedClips) parts.push(`${generatedClips} ya generado(s) (${generatedSeconds}s, ~$${generatedUsd.toFixed(3)}, no suma al total pendiente)`);
        parts.push(`modelo(s): ${[...modelsUsed].join(" / ")}`);
        linesByNode.push(parts.join(" "));
      }

      const unknownBlock = unknownPriceModels.size
        ? `\n\n⚠️ Sin precio conocido en el catálogo (excluidos del total pendiente, no inventado): ` +
          [...unknownPriceModels.entries()].map(([m, v]) => `${m} (${v.shots} plano(s), ${v.seconds}s)`).join("; ") +
          `. Revisa list_video_models o pide al usuario que confirme el modelo.`
        : "";

      return (
        `Estimación de coste de producción — ${scope}:\n\n${linesByNode.join("\n")}\n\n` +
        `Total PENDIENTE de generar: ~$${totalPending.toFixed(3)}\n` +
        `Total YA generado (no se suma al pendiente): ~$${totalGenerated.toFixed(3)}` +
        `${unknownBlock}`
      );
    },
  }),

  def({
    name: "set_cover",
    description: "Guarda como portada definitiva de la serie la variante de imagen aprobada por el usuario.",
    schema: z.object({ cover_url: z.string().describe("URL de la variante aprobada") }),
    async run(i, ctx) {
      const sid = needSeries(ctx);
      const s = await ctx.repo.updateSeries(sid, { cover_url: i.cover_url });
      ctx.emit({ type: "patch", seriesId: sid });
      return `Portada guardada para "${s.title}".`;
    },
  }),
];
