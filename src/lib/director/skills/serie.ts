/**
 * Skill de contenido: SERIE (microdrama vertical interactivo/lineal)
 * Define las fases activas, qué produce una escena, placeholder del chat y regla de decisiones.
 */

export interface ContentSkill {
  type: "serie" | "cuento" | "audiolibro";
  label: string;
  phases: string[];
  sceneOutput: string;
  chatPlaceholder: string;
  decisionRule: string;
  systemPromptFragment: string;
}

const DECISION_RULE = `**Regla de decisiones con pausa (§8 del planteamiento)**:
- Una decisión se presenta AL FINAL de un nodo (el espectador elige antes de seguir).
- La historia se CONGELA hasta que elige: no hay contenido tras las opciones en ese nodo.
- Para decisiones a mitad de escena: parte el nodo en dos (antes de la decisión + después).
- Usa \`decision_cue: 'end'\` (por defecto) o un timestamp si necesitas pausar antes del final.`;

export const SERIE_SKILL: ContentSkill = {
  type: "serie",
  label: "Serie vertical",
  phases: ["guion", "producción", "montaje"],
  sceneOutput: "Un nodo = una escena con múltiples planos/clips (plan_shots). Cada plano: fotograma → ImageToVideo → clip final.",
  chatPlaceholder: "Describe la historia, los personajes o pide un cambio en el guion…",
  decisionRule: DECISION_RULE,

  systemPromptFragment: `
## Skill activa: Serie vertical (microdrama interactivo/lineal 9:16)

Estás trabajando en una **serie vertical** (microdrama).

### Producción audiovisual
- Cada escena (nodo) se descompone en **múltiples planos** con \`plan_shots\`.
- Cada plano: fotograma fijo (TextToImage) → animación (ImageToVideo) → clip final.
- Usa tipos de plano cinematográficos: close_up, wide, two_shot, over_shoulder, POV…
- Duración típica por plano: 3-7 segundos. Una escena puede tener de 3 a 10 planos.

### Regla de decisiones con pausa
${DECISION_RULE}

### Clasificación por edad
Propón una clasificación por edad (age_rating) a partir del contenido del guion:
- "7+" (infantil/familiar), "12+" (adolescente, violencia leve), "16+" (temas maduros, violencia/sexo moderado), "18+" (contenido explícito).
Usa la tool \`set_age_rating\` para fijarla una vez definida la historia.
`,
};
