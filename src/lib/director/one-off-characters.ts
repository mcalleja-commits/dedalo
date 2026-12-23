// Sin dependencias: lo usa `plan_shots` (tool-groups/shots.ts) y lo prueban los tests sin cargar el SDK de MCP.

/**
 * Personajes SIN ficha, por número de planos (regla del 23-12-2026): quien sale en VARIOS planos necesita
 * ficha (su cara y su voz tienen que ser iguales en todos); quien sale en uno solo es puntual (un guardia,
 * el camarero): se describe con palabras en ese plano, sin `@`, y habla con la voz del modelo.
 * `appearances`: nombre → números de clip (1, 2…) donde aparece en `characters` o habla.
 */
export function oneOffCharacterWarnings(appearances: Map<string, Set<number>>): string[] {
  const out: string[] = [];
  const recurring = [...appearances].filter(([, s]) => s.size >= 2);
  const oneOff = [...appearances].filter(([, s]) => s.size === 1);
  for (const [name, s] of recurring) {
    out.push(
      `«${name}» sale en ${s.size} planos (clips ${[...s].sort((a, b) => a - b).join(", ")}) y no tiene ficha: créala ` +
        `(create_character, con su hoja y su voz si habla) y vuelve a asignarlo con @ en esos planos antes de generar; ` +
        `sin ficha, el modelo le pone otra cara y otra voz en cada clip.`,
    );
  }
  if (oneOff.length) {
    out.push(
      `ℹ️ Personajes puntuales, sin ficha y en un solo plano (no es un error, no hace falta crearlos): ` +
        `${oneOff.map(([n, s]) => `${n} (clip ${[...s][0]})`).join(", ")}. Descríbelos con palabras en la descripción de su plano, sin @ ` +
        `(aspecto, ropa, sitio en el cuadro); si hablan, con la voz del modelo.`,
    );
  }
  return out;
}
