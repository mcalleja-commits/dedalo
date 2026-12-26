/**
 * Planos que el modelo de vídeo sabe rodar (26-12-2026). Comprobaciones fijas, antes de generar, de lo que los
 * modelos hacen mal aunque el prompt lo pida bien (prueba PRUEBA del E1):
 *
 * - Mirar «por encima de la cámara» o «hacia la cámara»: lo que mira queda detrás de la cámara y el personaje
 *   acaba mirando al objetivo. Bloqueo: hay que elegir una cámara desde la que eso quede en cuadro o a un lado,
 *   o cortar a lo que mira.
 * - Demasiadas acciones en un clip corto: con 3 tramos en 5 s el modelo no respeta los tiempos (a los 2 s aún
 *   tenía el destornillador en la mano). Bloqueo con más de 2 tramos en un clip de hasta 6 s; aviso si un tramo
 *   dura menos de 1,5 s.
 * - Alguien que entra durante el plano junto a otra acción: aviso (que entre por un sitio visible y no haga
 *   nada más, o cortar).
 * - Alguien que entra y tiene que pararse (en el umbral, en la puerta): aviso. El modelo no frena a quien
 *   entra (VOSS siguió hasta la mesa): o el plano acaba cuando aparece, o entra hasta su sitio final.
 * - Encuadre de perfil con una mirada dirigida: aviso. El modelo de imagen no dibuja el perfil hacia el lado
 *   pedido (3 intentos con Elian): tres cuartos y que mire hacia un borde del cuadro.
 *
 * Puro: recibe los planos (sin repo ni red). Lo usa `stateChainFindings` en los episodios con decorados.
 */
import type { Shot } from "@/lib/types";

export interface FeasibilityFinding {
  order: number;
  severity: "blocker" | "warning";
  message: string;
}

/** Duración máxima de un clip «corto» (los de 5–6 s del planificador). */
const SHORT_CLIP_S = 6;
/** Tramo más corto que el modelo respeta. */
const MIN_BEAT_S = 1.5;

const norm = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\s+/g, " ").trim();

/** Mirada hacia la cámara (no negada con «sin»/«no»): «mira por encima de la cámara», «levanta la vista hacia cámara». */
const EYELINE_TO_CAMERA =
  /(?<!sin )(?<!no )\b(mira\w*|mirada|levanta la vista|alza la vista|vuelve la cabeza|gira la cabeza|clava los ojos)\b[^.;:]{0,50}?\b(por encima de (?:la )?camara|hacia (?:la )?camara|a (?:la )?camara|al objetivo|detras de (?:la )?camara|al espectador)/;
/** Hablar a cámara a propósito (cuarta pared): ahí mirar al objetivo es lo que se pide. */
const DIRECT_ADDRESS = /\b(habla a (?:la )?camara|rompe la cuarta pared|se dirige al espectador|mira a camara a proposito)\b/;

/** Primera mención de una mirada a cámara en el texto del plano (o null). */
export function eyelineToCamera(text: string): string | null {
  const t = norm(text);
  if (DIRECT_ADDRESS.test(t)) return null;
  return t.match(EYELINE_TO_CAMERA)?.[0] ?? null;
}

type FeasibilityShot = Pick<Shot, "order_index"> &
  Partial<Pick<Shot, "description" | "timeline" | "duration_seconds" | "state" | "shot_type">>;

/** Parar en seco a quien entra: «se detiene en el umbral», «se queda en la puerta». */
const STOPS_AFTER_ENTERING = /\b(se (?:detiene|para|queda|planta)|detenerse|pararse|quedarse|quieto|inmovil)\b|\bumbral\b/;
/** Mirada dirigida: «mira hacia», «gira la vista», «levanta la cabeza hacia». */
const DIRECTED_GAZE = /\b(mira\w*|mirada|gira la (?:vista|cabeza)|vuelve la (?:vista|cabeza)|levanta la (?:vista|cabeza)) (?:hacia|a la|al) /;

export function feasibilityFindings(shots: FeasibilityShot[]): FeasibilityFinding[] {
  const out: FeasibilityFinding[] = [];
  for (const s of [...shots].sort((a, b) => a.order_index - b.order_index)) {
    const n = s.order_index + 1;
    const beats = (s.timeline ?? []).filter((b) => b.action?.trim());
    const texts = [s.description ?? "", ...beats.map((b) => b.action), ...(s.state?.allowed_changes ?? [])];
    const eye = texts.map(eyelineToCamera).find(Boolean);
    if (eye) {
      out.push({
        order: s.order_index,
        severity: "blocker",
        message:
          `Plano ${n}: la mirada va hacia la cámara («${eye}»). Lo que mira queda detrás de la cámara y el modelo acaba mirando al objetivo. ` +
          "Elige una cámara desde la que eso quede en cuadro o a un lado (que mire hacia un borde del cuadro), o corta a lo que mira.",
      });
    }
    const dur = s.duration_seconds ?? 0;
    if (dur > 0 && dur <= SHORT_CLIP_S && beats.length > 2) {
      out.push({
        order: s.order_index,
        severity: "blocker",
        message:
          `Plano ${n}: ${beats.length} acciones en ${dur} s. El modelo no respeta tiempos tan justos: deja una acción por clip (dos como mucho, ` +
          "contando la frase) y lo demás pásalo a otro plano.",
      });
    } else {
      const short = beats.find((b) => b.to - b.from < MIN_BEAT_S);
      if (short) {
        out.push({
          order: s.order_index,
          severity: "warning",
          message: `Plano ${n}: el tramo ${short.from}-${short.to} s dura menos de ${String(MIN_BEAT_S).replace(".", ",")} s; el modelo no lo respetará: alárgalo o júntalo con otro.`,
        });
      }
    }
    const all = norm(texts.join(" "));
    if (/\bperfil\b/.test(norm(s.shot_type ?? "")) && DIRECTED_GAZE.test(all)) {
      out.push({
        order: s.order_index,
        severity: "warning",
        message:
          `Plano ${n}: encuadre de perfil con una mirada hacia un lado concreto. El modelo de imagen no dibuja el perfil hacia el lado pedido ` +
          "(lo pone de frente o de tres cuartos): usa tres cuartos (framing.side) y que mire hacia un borde del cuadro.",
      });
    }
    const atStart = new Set((s.state?.characters ?? []).map((c) => norm(c.ref).replace(/^@/, "")));
    const entering = (s.state?.end?.characters ?? []).map((c) => c.ref).filter((r) => !atStart.has(norm(r).replace(/^@/, "")));
    if (entering.length && beats.length >= 2) {
      out.push({
        order: s.order_index,
        severity: "warning",
        message:
          `Plano ${n}: ${entering.join(", ")} entra durante el plano y además pasan otras cosas. El fotograma inicial no lo dibuja; ` +
          "que entre por un sitio que se vea desde esta cámara (la puerta del fondo, el borde del cuadro) y que sea lo único que pasa, o corta: " +
          "un plano con la puerta abriéndose y otro con él ya dentro.",
      });
    }
    // Solo lo que dice de quien entra: su posición final y los tramos que lo nombran.
    const enteringKeys = entering.map((r) => norm(r).replace(/^@/, ""));
    const endText = norm([
      ...(s.state?.end?.characters ?? []).filter((c) => enteringKeys.includes(norm(c.ref).replace(/^@/, ""))).map((c) => c.position ?? ""),
      ...beats.filter((b) => enteringKeys.some((k) => norm(b.action).includes(k))).map((b) => b.action),
    ].join(" "));
    if (entering.length && STOPS_AFTER_ENTERING.test(endText)) {
      out.push({
        order: s.order_index,
        severity: "warning",
        message:
          `Plano ${n}: ${entering.join(", ")} entra y tiene que pararse. El modelo de vídeo no frena a quien entra (sigue andando): ` +
          "que el plano acabe cuando aparece en la puerta y corta a otro plano con él ya parado, o deja que entre hasta su sitio final.",
      });
    }
  }
  return out;
}
