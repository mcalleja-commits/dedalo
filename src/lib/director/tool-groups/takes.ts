/**
 * Revisión de rodaje: QA de los clips generados (tool review_take).
 */
import { z } from "zod";
import { reviewTake, storyboardReviewPlan, takeReviewReport } from "@/lib/clip-qa";
import { def, needSeries, type ToolContext, type ToolDef } from "./shared";

/**
 * Tool `review_take`: revisa un clip GENERADO frente al guion del plano (extracción de fotogramas, detección
 * de defectos de movimiento, revisión con modelo de visión). Devuelve veredicto ("ok", "retake",
 * "accept_with_notes"), hallazgos y, en el 3.º intento fallido, diagnóstico. Guarda la revisión en
 * `Shot.take_reviews` (última al final del array). Máximo 3 intentos por plano; al 3.º fallido, decisión
 * del usuario.
 *
 * IMPORTANTE: esta tool NO regenera el clip; solo lo revisa. Si el veredicto es "retake", usa generate_shot
 * con el mismo shot_id para regenerar (cuenta como siguiente intento).
 */
const review_take = def({
  name: "review_take",
  description: "Revisa un clip GENERADO frente al guion del plano: extrae fotogramas, detecta defectos de movimiento (saltos, congelaciones) y compara con el guion mediante un modelo de visión. Devuelve veredicto (ok/retake/accept_with_notes) y hallazgos. Guarda la revisión en el plano. Al 3.º intento fallido, añade diagnóstico (causa probable y qué cambiar). Coste: ~2-5 ¢ por revisión (modelo de visión con fotogramas).",
  schema: z.object({
    shot_id: z.string().describe("id del plano cuyo clip generado se revisa"),
  }),
  async run(input, ctx: ToolContext): Promise<string> {
    const seriesId = needSeries(ctx);
    const shots = await ctx.repo.listShots(seriesId);
    const shot = shots.find((s) => s.id === input.shot_id);
    if (!shot) return `❌ Plano ${input.shot_id} no existe.`;
    if (!shot.clip_video_url) {
      return `❌ El plano aún no tiene clip generado: genera primero con generate_shot.`;
    }

    // Una toma = un clip distinto. Revisar otra vez el MISMO clip sustituye su revisión (mismo intento).
    const allReviews = shot.take_reviews ?? [];
    const prevReviews = allReviews.filter((r) => r.clip_url !== shot.clip_video_url);
    const attempt = new Set(prevReviews.map((r) => r.clip_url)).size + 1;
    if (attempt > 3) {
      return `❌ Este plano ya va por su ${attempt}.ª toma y el máximo son 3. No propongas otra regeneración igual: enseña al usuario el diagnóstico de la 3.ª toma y que decida (cambios mayores en guion, referencias o duración, o aceptar la toma con notas).`;
    }

    // Revisión del clip (extracción, defectos, visión).
    const [series, characters, locations, props, nodes, lines] = await Promise.all([
      ctx.repo.getSeries(seriesId),
      ctx.repo.listCharacters(seriesId),
      ctx.repo.listLocations(seriesId),
      ctx.repo.listProps(seriesId),
      ctx.repo.listNodes(seriesId),
      ctx.repo.listLines(shot.node_id),
    ]);
    if (!series) return `❌ Serie ${seriesId} no encontrada.`;
    const graph = { series, characters, locations, props, nodes, shots, lines, variables: [], seasons: [], choices: [], character_refs: {} };
    const shotLines = lines.filter((l) => l.shot_id === shot.id).sort((a, b) => a.order_index - b.order_index);
    const review = await reviewTake({
      clipUrl: shot.clip_video_url,
      shot,
      lines: shotLines,
      graph,
      attempt,
    });

    // Guarda la revisión en el plano (última al final).
    const updated = { ...shot, take_reviews: [...prevReviews, review] };
    await ctx.repo.updateShot(updated.id, { take_reviews: updated.take_reviews });

    // Resultado.
    const verdictLabel = review.verdict === "ok" ? "✓ OK" : review.verdict === "retake" ? "✗ Retake" : "~ Aceptable con notas";
    const findingsText = review.findings.length
      ? review.findings.map((f) => `${f.severity === "blocker" ? "🔴" : "⚠️"} ${f.message}${f.at_seconds ? ` (${f.at_seconds.toFixed(1)} s)` : ""}`).join("\n")
      : "Sin hallazgos.";
    // Storyboard visual: informe punto por punto (✔/✘) contra el fotograma aprobado y el estado del plano.
    const report = takeReviewReport(review, shot);
    const diagnosisText = review.diagnosis ? `\n\n**Diagnóstico:** ${review.diagnosis}` : "";
    const nextSteps =
      review.verdict === "ok"
        ? "El clip cumple el guion. Puedes montar el episodio."
        : review.verdict === "retake"
          ? attempt < 3
            ? "Corrige en el plano lo que explica el fallo (update_shot) y PROPÓN al usuario regenerarlo con su coste (generate_shot con regenerate:true solo con su OK). Nunca regeneres por tu cuenta."
            : "3.ª toma fallida: enseña al usuario el diagnóstico y que decida (cambios mayores en guion, referencias o duración, o aceptar con notas). No propongas una 4.ª toma igual."
          : "El clip es usable pero tiene advertencias: cuéntaselas al usuario y que decida si lo acepta o se regenera.";

    const title = `**Revisión de toma ${attempt}/3** · Plano «${shot.description?.slice(0, 50) ?? shot.id}»`;
    const cost = `**Coste de la revisión:** $${review.cost_usd?.toFixed(3) ?? "0.000"}`;
    if (report) {
      return `${title}\n\n${report}${diagnosisText}\n\n${cost}\n\n${nextSteps} Enséñale al usuario el informe tal cual (✔/✘) y las correcciones.`;
    }
    // Storyboard activo pero sin respuesta del revisor de visión (modo demo o fallo): se dice, no se inventa.
    const noChecklist = storyboardReviewPlan(shot, graph)
      ? "\n\n⚠️ La revisión por puntos del storyboard no se pudo hacer (sin respuesta del modelo de visión): solo van las comprobaciones fijas."
      : "";
    return `${title}\n\n**Veredicto:** ${verdictLabel}\n\n**Hallazgos:**\n${findingsText}${noChecklist}${diagnosisText}\n\n${cost}\n\n${nextSteps}`;
  },
});

export const TAKE_TOOLS: ToolDef[] = [review_take];
