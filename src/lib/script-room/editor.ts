/**
 * Editor de guion "a ciegas": lee SOLO el guion (sin la biblia de la serie) y devuelve un informe de
 * comprensión. Dice qué entiende un espectador nuevo y marca cada "¿por qué pasa esto?" sin respuesta.
 * Ver docs/estudio-cinematografico.md, departamento 3 (Editor de guion), y la referencia del skill
 * 06c-editor-de-guion.md (prompt de sistema del editor).
 */
import type { EpisodeScript, ScriptEditorReport, ScriptFinding, Character } from "@/lib/types";
import { runOneShot } from "@/lib/director/llm";
import { scriptHash, renderScript } from "./validator";
import { readSkillReference } from "@/lib/skills/loader";

function parseJsonObject(text: string): Record<string, unknown> | null {
  const match = /\{[^]*\}/.exec(text);
  if (!match) return null;
  try {
    return JSON.parse(match[0]) as Record<string, unknown>;
  } catch {
    return null;
  }
}

const OUTPUT_FORMAT = `
Responde SOLO con un objeto JSON, sin texto alrededor:
{
  "verdict": "approve" | "revise",
  "viewer_summary": "qué ha entendido un espectador que ve el episodio sin saber nada de la serie (en español, 2-3 frases)",
  "confusions": ["pregunta sin respuesta que se hace el espectador", ...],
  "findings": [
    {
      "severity": "blocker" | "warning",
      "scene_id": "S1" o null,
      "beat_id": "S1.B2" o null,
      "kind": "comprension" | "motivacion" | "causalidad" | "ritmo" | "gancho" | "personaje" | "continuidad" | ...,
      "message": "qué falta o qué no se entiende",
      "fix": "cómo arreglarlo (qué campo cambiar y con qué)"
    }
  ]
}

Mensajes y arreglos en español. No repitas el mismo problema. Si el guion funciona: verdict "approve", confusions y findings vacíos.
blocker = el espectador no entenderá lo que pasa; warning = riesgo o mejora.
`;

const FALLBACK_RULES =
  "Eres un editor de guion. Lees el guion de un episodio de una micro-serie vertical SIN la biblia de la serie, " +
  "como lo vería un espectador nuevo. Dices qué has entendido, qué preguntas te quedan sin responder (confusiones, no " +
  "misterios intencionados), y marcas cada problema: personajes sin nombre, objetos cuya función no queda clara, " +
  "motivaciones sin causa, saltos de causalidad, ritmo que no engancha en los primeros 3 s, protagonista que tarda " +
  "en aparecer, escenas sin cambio, mitología excesiva. blocker = no se entiende; warning = riesgo. Si todo funciona: " +
  "approve.";

function parseEditorReport(text: string, hash: string): ScriptEditorReport | null {
  const obj = parseJsonObject(text);
  if (!obj) return null;

  const verdict = obj.verdict === "approve" ? "approve" : "revise";
  const viewerSummary = typeof obj.viewer_summary === "string" ? obj.viewer_summary.trim() : "";
  const confusions = Array.isArray(obj.confusions) ? (obj.confusions as unknown[]).filter((c) => typeof c === "string").map((c) => String(c).trim()) : [];
  const findings: ScriptFinding[] = [];

  if (Array.isArray(obj.findings)) {
    for (const f of obj.findings as Array<Record<string, unknown>>) {
      const message = typeof f?.message === "string" ? f.message.trim() : "";
      if (!message) continue;
      findings.push({
        severity: f.severity === "blocker" ? "blocker" : "warning",
        scene_id: typeof f.scene_id === "string" && f.scene_id ? f.scene_id : null,
        beat_id: typeof f.beat_id === "string" && f.beat_id ? f.beat_id : null,
        kind: typeof f.kind === "string" ? f.kind : "other",
        message,
        fix: typeof f.fix === "string" && f.fix.trim() ? f.fix.trim() : null,
      });
    }
  }

  if (!viewerSummary) return null;

  return {
    hash,
    verdict,
    viewer_summary: viewerSummary,
    confusions,
    findings,
    checked_at: new Date().toISOString(),
  };
}

/**
 * Revisa el guion con el editor a ciegas. Devuelve null si está desactivado, no hay LLM o falla la llamada.
 */
export async function reviewEpisodeScript(opts: {
  script: EpisodeScript;
  characters: Character[];
  skillId: string;
}): Promise<ScriptEditorReport | null> {
  if ((process.env.DEDALO_SCENE_QA ?? "").toLowerCase() === "off") return null;
  if (!["bedrock", "anthropic"].includes((process.env.DEDALO_LLM || "demo").toLowerCase())) return null;

  const { script, characters, skillId } = opts;
  const hash = scriptHash(script);

  // Si ya hay un informe con este hash, devolverlo
  if (script.editor_report?.hash === hash) {
    return script.editor_report;
  }

  let rules = FALLBACK_RULES;
  try {
    rules = await readSkillReference(skillId, "references/06c-editor-de-guion.md");
  } catch {
    // Sin la referencia del skill se revisa con las reglas mínimas.
  }

  const scriptText = renderScript(script, characters);

  const context = [
    `Eres el editor de guion descrito arriba. Lees el guion de un episodio SIN la biblia de la serie, como un espectador nuevo.`,
    ``,
    `GUION DEL EPISODIO (lo único que tienes):`,
    `"""`,
    scriptText,
    `"""`,
    ``,
    `Responde con tu informe.`,
  ].join("\n");

  try {
    const out = await runOneShot({
      system: `${rules}\n\n---\n${OUTPUT_FORMAT}`,
      content: [{ type: "text", text: context }],
      maxTokens: 8000,
      effort: "medium",
    });

    if (!out) return null;

    const report = parseEditorReport(out.text, hash);
    if (!report) {
      console.warn(`[script-room/editor] respuesta sin formato válido (stop=${out.stopReason}): ${out.text.slice(0, 600)}`);
      return null;
    }

    return { ...report, model: out.model, cost_usd: out.costUsd };
  } catch (err) {
    console.error(`[script-room/editor] error al revisar guion:`, err);
    return null;
  }
}
