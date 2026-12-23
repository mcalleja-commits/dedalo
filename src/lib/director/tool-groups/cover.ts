/**
 * Portada de la serie: `propose_cover` (gratis) guarda y enseña la propuesta por partes, y
 * `generate_cover` (de pago) genera exactamente esa propuesta, en un turno posterior (petición del
 * usuario del 23-12-2026: el Director pedía generar sin contar de qué se componía la portada).
 * `set_cover` sigue en production.ts. Ver `skills/micro-series/references/08-portada.md`.
 */
import { z } from "zod";
import type { CoverProposal } from "@/lib/types";
import { buildCoverJob, COVER_COST_USD } from "@/lib/cover";
import { seriesVisualStyleText } from "@/lib/production";
import { def, needSeries, budgetCap, isConfirmationMessage, type ToolDef } from "./shared";
import { appendJobsMarker } from "../jobs-marker";

export const COVER_TOOLS: ToolDef[] = [
  def({
    name: "propose_cover",
    description:
      "Gratis. Presenta al usuario la PROPUESTA de portada antes de generarla y la guarda: de qué se " +
      "compone, por partes (qué se ve, personajes y vestuario, lugar y luz, título, por qué funciona), más " +
      "el PROMPT FINAL y el NEGATIVE PROMPT que se usarán tal cual (método de `08-portada-prompt-maestro.md`). " +
      "OBLIGATORIA antes de `generate_cover`, que solo genera la última propuesta y solo después de que el " +
      "usuario conteste. Para cambiar una parte, vuelve a llamarla con esa parte cambiada.",
    schema: z.object({
      title_text: z.string().describe("título exacto de la serie, tal cual debe leerse en la portada"),
      concept_name: z.string().describe("nombre corto del concepto creativo elegido"),
      scene: z.string().describe("ESPAÑOL, 1-2 frases: qué se ve (acción, pose, momento, encuadre)"),
      characters: z.string().describe("ESPAÑOL: qué personajes salen, con qué vestuario y cómo (o «ninguno»)"),
      place_light: z.string().describe("ESPAÑOL: lugar, hora y luz, paleta"),
      title_design: z.string().describe("ESPAÑOL: dónde va el título y con qué tipografía y estilo"),
      why: z.string().describe("ESPAÑOL, 1-2 frases: por qué funciona para la serie (el gancho), sin revelar el giro"),
      prompt: z.string().min(1).describe("PROMPT FINAL en inglés: exhaustivo, preciso y autónomo"),
      negative_prompt: z.string().optional().describe("NEGATIVE PROMPT"),
      character_refs: z
        .array(z.object({ character_id: z.string(), wardrobe_variant_name: z.string().optional() }))
        .optional()
        .describe("personajes cuyas hojas sirven de referencia, en orden"),
      location_ids: z.array(z.string()).optional(),
      prop_ids: z.array(z.string()).optional(),
    }),
    async run(i, ctx) {
      const sid = needSeries(ctx);
      const series = await ctx.repo.getSeries(sid);
      if (!series) return "No hay serie activa.";
      const [characters, locations, props] = await Promise.all([
        ctx.repo.listCharacters(sid),
        ctx.repo.listLocations(sid),
        ctx.repo.listProps(sid),
      ]);
      const missing: string[] = [];
      const refNames: string[] = [];
      for (const r of i.character_refs ?? []) {
        const c = characters.find((x) => x.id === r.character_id);
        if (!c) missing.push(`personaje ${r.character_id}`);
        else refNames.push(`${c.name}${r.wardrobe_variant_name ? ` (vestuario «${r.wardrobe_variant_name}»)` : ""}`);
      }
      for (const id of i.location_ids ?? []) {
        const l = locations.find((x) => x.id === id);
        if (!l) missing.push(`localización ${id}`);
        else refNames.push(l.name);
      }
      for (const id of i.prop_ids ?? []) {
        const p = props.find((x) => x.id === id);
        if (!p) missing.push(`objeto ${id}`);
        else refNames.push(p.name);
      }
      if (missing.length) return `❌ No existen: ${missing.join(", ")}. Corrige los ids y vuelve a proponer.`;

      const proposal: CoverProposal = {
        title_text: i.title_text,
        concept_name: i.concept_name,
        summary: { scene: i.scene, characters: i.characters, place_light: i.place_light, title_design: i.title_design, why: i.why },
        prompt: i.prompt,
        negative_prompt: i.negative_prompt ?? null,
        character_refs: i.character_refs ?? [],
        location_ids: i.location_ids ?? [],
        prop_ids: i.prop_ids ?? [],
        cost_usd: COVER_COST_USD,
        proposed_at: new Date().toISOString(),
        proposed_after_user_text: ctx.lastUserText ?? null,
        used_at: null,
      };
      await ctx.repo.updateSeries(sid, { wizard: { ...(series.wizard ?? { steps: {} }), cover_proposal: proposal } });
      ctx.emit({ type: "patch", seriesId: sid });

      const card = coverProposalText(proposal, refNames);
      return (
        `Propuesta de portada guardada. Enséñasela al usuario AHORA, copiando este bloque tal cual en tu ` +
        `respuesta (no lo resumas ni añadas el prompt en inglés):\n\n${card}\n\n` +
        `Después cierra con present_options: «Generar así (~$${COVER_COST_USD.toFixed(2)})» · «Cambiar algo» ` +
        `(que diga qué parte: personajes, lugar y luz, momento o título) · «Otra idea». No llames a ` +
        `generate_cover en este turno: espera a su respuesta. Si pide un cambio, vuelve a llamar a ` +
        `propose_cover con esa parte cambiada y el resto igual.`
      );
    },
  }),

  def({
    name: "generate_cover",
    description:
      "💰 Genera la PORTADA (key art vertical 9:16, 4K, con el título integrado como tipografía diseñada) " +
      "a partir de la ÚLTIMA propuesta guardada con `propose_cover`, tal cual se le enseñó al usuario. " +
      "Antes: `propose_cover` (gratis) y esperar a que el usuario conteste. Solo cuando confirme el coste " +
      "en su último mensaje; sin propuesta, o en el mismo turno en que se propuso, se bloquea. Desde el " +
      "Director no hace falta pasar título, concepto ni prompt: los toma de la propuesta.",
    schema: z.object({
      title_text: z.string().optional().describe("solo desde la UI: el Director usa la propuesta de propose_cover"),
      concept_name: z.string().optional().describe("solo desde la UI: el Director usa la propuesta de propose_cover"),
      prompt: z.string().optional().describe("solo desde la UI: el Director usa la propuesta de propose_cover"),
      negative_prompt: z.string().optional().describe("NEGATIVE PROMPT: qué evitar (caras alteradas, tipografía ilegible, errores ortográficos, collage, etc.)"),
      character_refs: z
        .array(z.object({
          character_id: z.string(),
          wardrobe_variant_name: z.string().optional().describe("nombre del vestuario de wardrobe_variants a usar; si se omite, la hoja por defecto"),
        }))
        .optional()
        .describe("personajes cuyas hojas sirven de referencia, en el orden en que deben citarse"),
      location_ids: z.array(z.string()).optional().describe("localizaciones cuyas hojas sirven de referencia"),
      prop_ids: z.array(z.string()).optional().describe("objetos cuyas hojas sirven de referencia"),
      force: z.boolean().optional().describe("rehace la portada aunque ya exista una"),
    }),
    async run(i, ctx) {
      const sid = needSeries(ctx);
      if (COVER_COST_USD > budgetCap()) return `⚠️ Coste ($${COVER_COST_USD.toFixed(3)}) supera el cap ($${budgetCap()}).`;
      const series = await ctx.repo.getSeries(sid);
      if (!series) return "No hay serie activa.";
      if (series.cover_url && !i.force) return "La serie ya tiene portada. Usa force:true para rehacerla.";

      // Confirmación fresca del gasto (mismo criterio que `runGenerateStructured` en shots.ts): el
      // Director solo puede llamar a esta tool si el ÚLTIMO mensaje del usuario es de verdad una
      // confirmación de ESTE coste, no una aprobación arrastrada de turnos atrás. La UI (actor "user")
      // no pasa por aquí: cada clic en el botón es una llamada fresca.
      if (ctx.actor === "director" && !isConfirmationMessage(ctx.lastUserText, COVER_COST_USD)) {
        return (
          `⚠️ No voy a generar la portada todavía: el último mensaje del usuario no es una confirmación ` +
          `explícita de este gasto (~$${COVER_COST_USD.toFixed(3)}). Enséñale primero la propuesta con ` +
          `propose_cover (de qué se compone, por partes, y el coste) y espera a que la confirme con claridad.`
        );
      }

      // El Director solo genera lo que le enseñó al usuario (`propose_cover`) y después de que conteste.
      const proposal = series.wizard?.cover_proposal ?? null;
      if (ctx.actor === "director") {
        if (!proposal || proposal.used_at) {
          return (
            "⚠️ No voy a generar la portada: antes hay que enseñarle al usuario de qué se compone. Llama a " +
            "propose_cover (gratis) con el concepto por partes y el prompt, enséñale el resumen y espera su respuesta."
          );
        }
        if ((proposal.proposed_after_user_text ?? null) === (ctx.lastUserText ?? null)) {
          return (
            "⚠️ Acabas de proponer la portada en este mismo turno: el usuario todavía no la ha visto. Enséñale " +
            "el resumen de propose_cover con sus opciones y espera a que conteste antes de generarla."
          );
        }
      }
      const src = {
        title_text: (ctx.actor === "director" ? proposal?.title_text : i.title_text ?? proposal?.title_text) ?? "",
        concept_name: (ctx.actor === "director" ? proposal?.concept_name : i.concept_name ?? proposal?.concept_name) ?? "",
        prompt: (ctx.actor === "director" ? proposal?.prompt : i.prompt ?? proposal?.prompt) ?? "",
        negative_prompt: (ctx.actor === "director" ? proposal?.negative_prompt : i.negative_prompt ?? proposal?.negative_prompt) ?? undefined,
        character_refs: (ctx.actor === "director" ? proposal?.character_refs : i.character_refs ?? proposal?.character_refs) ?? [],
        location_ids: (ctx.actor === "director" ? proposal?.location_ids : i.location_ids ?? proposal?.location_ids) ?? [],
        prop_ids: (ctx.actor === "director" ? proposal?.prop_ids : i.prop_ids ?? proposal?.prop_ids) ?? [],
      };
      if (!src.title_text || !src.prompt) return "❌ Falta la propuesta de portada (título y prompt): usa propose_cover.";

      const [characters, locations, props] = await Promise.all([
        ctx.repo.listCharacters(sid),
        ctx.repo.listLocations(sid),
        ctx.repo.listProps(sid),
      ]);

      const built = buildCoverJob({
        seriesTitle: series.title,
        titleText: src.title_text,
        conceptName: src.concept_name,
        prompt: src.prompt,
        negativePrompt: src.negative_prompt,
        seriesStyle: seriesVisualStyleText(series),
        characterRefs: src.character_refs,
        locationIds: src.location_ids,
        propIds: src.prop_ids,
        characters,
        locations,
        props,
      });

      const job = await ctx.repo.createJob({
        series_id: sid,
        kind: "image",
        provider: "wiroai",
        model: "wiroai_dynamic",
        label: built.label,
        target: { entity: "cover" },
        cost_usd: built.cost_usd,
        payload: built.payload,
      });
      // Arranca el motor si está parado (best-effort: el job ya está guardado y el motor lo recoge igual).
      await import("@/lib/jobs/engine").then(({ getEngine }) => getEngine().kick()).catch(() => {});
      if (proposal && !proposal.used_at) {
        await ctx.repo.updateSeries(sid, { wizard: { ...(series.wizard ?? { steps: {} }), cover_proposal: { ...proposal, used_at: new Date().toISOString() } } });
      }
      ctx.emit({ type: "patch", seriesId: sid });
      const warnBlock = built.warnings.length ? `\n\n⚠️ Avisos:\n- ${built.warnings.join("\n- ")}` : "";
      return appendJobsMarker(
        `✅ Portada "${src.concept_name}" encolada (job ${job.id}, coste ~$${built.cost_usd.toFixed(3)}, ` +
          `${built.references.length} referencia(s)). Síguela con wait_for_jobs; cuando esté lista, ` +
          `ENSÉÑALA con \`![…](url)\` en tu texto ANTES de las opciones de aprobarla (no le pongas \`image_url\` ` +
          `a esas opciones: la tarjeta recorta a 16:9). Pide confirmación antes de guardarla con set_cover.${warnBlock}`,
        { job_ids: [job.id] },
      );
    },
  }),
];

/** Resumen de la propuesta de portada, por partes, tal cual se le enseña al usuario. */
export function coverProposalText(p: CoverProposal, refNames: string[]): string {
  return [
    `**Portada · «${p.concept_name}»**`,
    `- **Qué se ve:** ${p.summary.scene}`,
    `- **Personajes y vestuario:** ${p.summary.characters}`,
    `- **Lugar y luz:** ${p.summary.place_light}`,
    `- **Título:** «${p.title_text}» · ${p.summary.title_design}`,
    `- **Por qué funciona:** ${p.summary.why}`,
    `- **Referencias:** ${refNames.length ? refNames.join(", ") : "ninguna"}`,
    `- **Coste:** ~$${p.cost_usd.toFixed(2)}`,
  ].join("\n");
}
