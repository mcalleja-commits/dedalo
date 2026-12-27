/**
 * Paso 7 · Producción y `set_cover` del paso 8 (la propuesta y la generación de la portada están en
 * `cover.ts`). Ver `references/07-produccion.md` y `references/08-portada.md`.
 */
import { z } from "zod";
import { estimateMontageAudioUsd } from "@/lib/music/prompts";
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
      "list_video_models. Se aplican a los clips que se generen a partir de ahora.",
    schema: z.object({
      provider: z.string(),
      model: z.string(),
      resolution: z.string(),
      aspect_ratio: z.string(),
      soundtrack_enabled: z.boolean(),
      soundtrack_description: z.string().optional().describe("estilo de música, p.ej. 'cuerdas tensas y graves, thriller'"),
    }),
    async run(i, ctx) {
      const sid = needSeries(ctx);
      const caps = await listAllProviderCapabilities().catch(() => EMPTY_CAPS);
      const provCaps = caps.video.find((p) => p && p.provider === i.provider);
      const modelCaps = provCaps?.models.find((m) => m.model === i.model);
      const model_limits: ModelLimits | null = modelCaps
        ? {
            min_duration_seconds: modelCaps.durations.min,
            max_duration_seconds: modelCaps.durations.max,
            resolutions: modelCaps.resolutions,
            aspect_ratios: modelCaps.ratios,
            native_audio: !!modelCaps.supports_audio,
            cost_per_second: modelCaps.cost_per_second ?? null,
          }
        : null;
      const s = await ctx.repo.updateSeries(sid, {
        aspect_ratio: i.aspect_ratio,
        production_settings: {
          provider: i.provider, model: i.model, model_limits, resolution: i.resolution, aspect_ratio: i.aspect_ratio,
          soundtrack: { enabled: i.soundtrack_enabled, description: i.soundtrack_description ?? null },
        },
      });
      ctx.emit({ type: "patch", seriesId: sid });
      const limitsNote = model_limits ? ` (${model_limits.min_duration_seconds}-${model_limits.max_duration_seconds}s/clip)` : " (límites del modelo no encontrados en el catálogo: pídele al usuario que revise list_video_models)";
      return `Ajustes de producción guardados para "${s.title}": ${i.provider}/${i.model}${limitsNote}, ${i.resolution}, ${i.aspect_ratio}, música ${i.soundtrack_enabled ? "activada" : "desactivada"}.`;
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

        // Generar el episodio en lote termina con el montaje final (música y ambientes de pago, 27-12-2026).
        const montageUsd = pendingClips > 1 && series?.music_spec?.approved_at ? estimateMontageAudioUsd(pendingSeconds + generatedSeconds) : 0;
        pendingUsd += montageUsd;
        totalPending += pendingUsd;
        totalGenerated += generatedUsd;

        const parts = [`· ${node.code} (${node.title ?? "sin título"}):`];
        if (pendingClips) parts.push(`${pendingClips} plano(s) pendientes, ${pendingSeconds}s, ~$${pendingUsd.toFixed(3)}${montageUsd ? ` (incluye el montaje final: música y ambientes ~$${montageUsd.toFixed(3)})` : ""}`);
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
