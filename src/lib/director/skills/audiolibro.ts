/**
 * Skill de contenido: AUDIOLIBRO (solo audio, sin video ni imagen)
 * Define las fases activas, qué produce una escena, placeholder del chat y regla de decisiones.
 */

import type { ContentSkill } from "./serie";

const DECISION_RULE = `**Regla de decisiones con pausa**:
- Una decisión se presenta AL FINAL de un nodo (el oyente elige antes de continuar).
- El audio se PAUSA hasta que elige: no hay contenido tras las opciones en ese nodo.
- Para decisiones a mitad de escena: parte el nodo en dos (antes + después de la decisión).`;

export const AUDIOLIBRO_SKILL: ContentSkill = {
  type: "audiolibro",
  label: "Audiolibro",
  phases: ["guion", "audio"],
  sceneOutput: "Un nodo = una escena con solo audio (narración + diálogos + efectos). Sin imagen ni vídeo.",
  chatPlaceholder: "Describe la historia del audiolibro o pide cambios en el guion…",
  decisionRule: DECISION_RULE,

  systemPromptFragment: `
## Skill activa: Audiolibro

Estás trabajando en un **audiolibro** (historia contada solo con audio).

### Producción audiovisual
- Cada escena (nodo) tiene **solo audio**: narración (voz en off), diálogos de personajes y efectos de sonido opcionales.
- NO uses \`plan_shots\` (no hay planos visuales).
- Escribe el guion con acotaciones de interpretación (tono, pausas, énfasis).
- La voz en off (narrador) usa TextToSpeech; los diálogos también.

### Regla de decisiones con pausa
${DECISION_RULE}

### Clasificación por edad
Propón una clasificación por edad (age_rating) a partir del contenido:
- "7+" (infantil), "12+" (juvenil), "16+" (temas maduros), "18+" (contenido explícito).
Usa la tool \`set_age_rating\` para fijarla.
`,
};
