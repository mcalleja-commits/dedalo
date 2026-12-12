/**
 * Skill de contenido: CUENTO (historia corta con ilustraciones)
 * Define las fases activas, qué produce una escena, placeholder del chat y regla de decisiones.
 */

import type { ContentSkill } from "./serie";

const DECISION_RULE = `**Regla de decisiones con pausa**:
- Una decisión se presenta AL FINAL de un nodo (el lector elige antes de continuar).
- La narración se PAUSA hasta que elige: no hay contenido tras las opciones en ese nodo.
- Para decisiones a mitad de escena: parte el nodo en dos (antes + después de la decisión).`;

export const CUENTO_SKILL: ContentSkill = {
  type: "cuento",
  label: "Cuento ilustrado",
  phases: ["guion", "ilustración", "audio"],
  sceneOutput: "Un nodo = una escena con 1 ilustración estática + voz en off + subtítulos opcionales. Sin planos múltiples.",
  chatPlaceholder: "Describe el cuento, sus personajes o pide cambios en la historia…",
  decisionRule: DECISION_RULE,

  systemPromptFragment: `
## Skill activa: Cuento ilustrado

Estás trabajando en un **cuento ilustrado** (historia corta con ilustraciones).

### Producción audiovisual
- Cada escena (nodo) tiene **1 ilustración estática** (TextToImage).
- Voz en off con narración (TextToSpeech) que cuenta la escena.
- Subtítulos opcionales que muestran el texto narrado.
- Usa \`plan_shots\` con 1 único plano por escena: el plano contiene el prompt de la ilustración completa.

### Regla de decisiones con pausa
${DECISION_RULE}

### Clasificación por edad
Propón una clasificación por edad (age_rating) a partir del contenido del cuento:
- "3+" (pre-escolar), "7+" (infantil), "12+" (juvenil), "16+" (temas maduros).
Usa la tool \`set_age_rating\` para fijarla.
`,
};
