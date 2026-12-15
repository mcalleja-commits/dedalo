/**
 * Protocolo SSE del Director (v2). Contrato compartido entre el runner (servidor) y el chat (cliente).
 *
 * Un turno del asistente se pinta como una secuencia ordenada de PARTES, igual que en Claude:
 *   texto → paso → paso → texto → opciones…
 * - El texto llega en fragmentos (`text`) y se acumula en la parte de texto abierta. Un `step_start`
 *   cierra la parte de texto en curso; el siguiente `text` abre una nueva.
 * - Los pasos (`step_*`) representan herramientas, con una etiqueta humana en español (nunca el nombre
 *   técnico de la tool ni su JSON de entrada).
 * - El razonamiento del modelo NO se envía: solo el estado `thinking` para mostrar "Pensando…".
 *
 * Los eventos `patch` y `options` los emiten también las tools (`ctx.emit`); no cambian.
 */
import type { FocusView } from "./studio-focus";

/** Estado global del turno, para el indicador del chat. */
export type DirectorStatus =
  | "thinking" // el modelo está razonando (no hay texto ni paso visible todavía)
  | "writing" // está escribiendo texto
  | "working"; // está ejecutando una o más herramientas

/** "styles": cuadrícula de tarjetas verticales con miniatura y nombre (catálogo de estilos visuales). */
export type OptionsVariant = "styles";

/** Una opción de la tarjeta. `audio_url`: reproductor junto a la opción (muestras de voz, ver
 * `design_character_voice`). */
export interface OptionItem {
  label: string;
  description?: string;
  image_url?: string;
  audio_url?: string;
}

export type DirectorEvent =
  /** Primer evento del run: sesión y serie activas, e id del run (para poder cancelarlo). */
  | { type: "session"; sessionId: string; seriesId: string | null; runId: string }
  | { type: "status"; status: DirectorStatus }
  /** Fragmento de texto de la respuesta (markdown). */
  | { type: "text"; text: string }
  /**
   * Empieza un paso. Se emite en cuanto el modelo abre el bloque de la herramienta (antes de terminar de
   * escribir sus argumentos), con una etiqueta provisional ("Planificando los clips…").
   */
  | { type: "step_start"; id: string; label: string }
  /** La etiqueta del paso se concreta cuando ya se conocen los argumentos ("Creando a Valeria"). */
  | { type: "step_update"; id: string; label: string }
  /**
   * Termina el paso. `detail` es un resumen corto y legible del resultado (sin JSON). `label` es la
   * etiqueta final en pasado ("Personaje Valeria creado").
   */
  | { type: "step_end"; id: string; ok: boolean; label: string; detail?: string; durationMs: number }
  /** El Director empieza a trabajar en una sección: el cliente cambia a esa pestaña (`studio-focus.ts`). */
  | { type: "focus"; view: FocusView }
  /** El grafo o la serie cambiaron: el cliente refresca (sin bloquear la lectura del stream). */
  | { type: "patch"; seriesId: string }
  /**
   * Una tool acaba de encolar jobs (imagen/clip/lote): tarjeta de seguimiento en vivo, aparte del
   * paso. El cliente la mantiene actualizada con el polling de `/jobs/changes` (store `jobs`/
   * `batches`), no con más eventos de este stream. Sobrevive a recargar (ver `ChatPart` y
   * `./jobs-marker.ts`).
   */
  | { type: "jobs"; id: string; job_ids: string[]; batch_id?: string | null }
  /** Opciones para el usuario. Terminan el turno. `image_url` opcional (catálogo de estilos, portadas). */
  | { type: "options"; question: string; options: OptionItem[]; variant?: OptionsVariant }
  | { type: "cost"; usd: number }
  /** El usuario paró el turno. Le sigue `done`. */
  | { type: "cancelled" }
  | { type: "error"; message: string }
  | { type: "done"; seriesId: string | null };

/**
 * Forma de un turno ya guardado, tal como lo devuelve `GET /api/series/[id]/chat` para restaurar el hilo
 * con la misma presentación que en vivo.
 */
export type ChatPart =
  | { kind: "text"; text: string }
  | { kind: "step"; id: string; label: string; ok: boolean; detail?: string; durationMs?: number }
  | { kind: "options"; question: string; options: OptionItem[]; variant?: OptionsVariant }
  /** Tarjeta de seguimiento de jobs/lote encolados por el paso anterior (ver `jobs-marker.ts`). */
  | { kind: "jobs"; id: string; job_ids: string[]; batch_id?: string | null };

export interface ChatTurn {
  id: string;
  role: "user" | "assistant" | "system";
  /** Usuario y sistema: un único texto. Asistente: partes en orden. */
  text?: string;
  parts?: ChatPart[];
  created_at?: string;
  /** Solo "system": marca visual (error en rojo si `false`; aviso discreto si `true`/ausente). */
  ok?: boolean;
}
