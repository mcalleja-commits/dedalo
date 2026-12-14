# Paso 8 · Portada

## Objetivo

Crear el **key art** oficial de la serie: la imagen que la identifica en el catálogo, en el enlace
compartido y en redes. Aplica aquí, para Dedalo, el método **obligatorio** de
`08-portada-prompt-maestro.md` — léelo entero antes de proponer nada: ahí está el encargo creativo
completo (análisis, concepto, consistencia visual, dirección artística, diseño del título, formato y
proceso de al menos 5 conceptos). Esta página solo dice **qué material lees, qué le enseñas al
usuario y qué le pasas a `generate_cover`**.

## Material que analizas

No generas la portada a ciegas ni ves tú mismo las hojas de referencia (son imágenes; tú trabajas con
las fichas de texto). Antes de proponer nada, reúne con las tools que ya conoces:

- `get_series_overview`: guion completo, sinopsis, secreto, pistas, verdad final y finales de la
  serie — para entender qué puede sugerir la portada sin revelarlo.
- Fichas de personajes, localizaciones y objetos: descripción, prompt bloqueado, vestuarios
  (`wardrobe_variants`), rasgo distintivo… Esto es lo que te dice qué elementos existen y cómo son;
  las hojas de imagen (`sheet_url`) son la referencia VISUAL que recibirá el modelo, no algo que tú
  veas.
- `series.visual_style` (o `visual_style_spec`): paleta, luz, textura, estilo de animación/ilustración/
  imagen real — la portada debe respetarlo.
- `series.language`: el idioma en el que debe leerse el título.

## Título

Usa `series.title` tal cual, con su ortografía exacta, en `series.language`. Si todavía no hay un
título definitivo, el prompt maestro te pide proponer uno: hazlo, pregúntale al usuario con
`present_options` (el que propones · "otro título") y guárdalo con `update_series` **antes** de
llamar a `generate_cover` (el título entra en la imagen: no se puede cambiar después sin regenerarla).

## Cómo lo presentas al usuario

Antes de generar nada, sigue el proceso creativo interno del prompt maestro (al menos 5 conceptos,
evaluados, el mejor seleccionado) y enséñale el resultado **en español** y en este orden:

1. **TÍTULO**
2. **CONCEPTO CREATIVO** (nombre + descripción breve de la idea visual)
3. **JUSTIFICACIÓN CREATIVA** (por qué representa la esencia de la serie, en 1-2 frases)
4. **REFERENCIAS UTILIZADAS** (qué personajes/localizaciones/objetos, y qué hoja de cada uno)
5. El **coste** de generarla.

El PROMPT FINAL (inglés, exhaustivo) y el NEGATIVE PROMPT son para la tool, no para el chat: no los
vuelques ahí salvo que el usuario los pida explícitamente — dile que puede inspeccionarlos en el
payload del trabajo (debug) si le interesa.

Cierra con `present_options`: «Genera esta portada (~$X)» · «Otra propuesta» · «Quiero cambiar algo».

## Generación

`generate_cover` solo se ejecuta cuando el usuario confirma ese importe en su ÚLTIMO mensaje (la tool
lo comprueba y bloquea si no es así, igual que `generate_shot`/`generate_episode`). Pásale:

- `title_text`, `concept_name`, `prompt` (el PROMPT FINAL) y `negative_prompt`.
- `character_refs` (con `wardrobe_variant_name` si el concepto pide un vestuario concreto),
  `location_ids`, `prop_ids`: solo los elementos que de verdad sirven al concepto — no hace falta
  meterlos todos.

Si algún elemento elegido no tiene todavía hoja o imagen con URL pública, la tool lo avisa y lo omite
en vez de inventar una cara o un lugar: cuéntaselo al usuario y ofrece generar antes esa hoja, o seguir
sin esa referencia.

Después: `wait_for_jobs` → enséñasela con `![…](url)` (regla de `13-seguimiento-trabajos.md`) →
`present_options`: «Me gusta» · «Otra variante» · «Quiero cambiar algo». Al aprobarla, guárdala con
`set_cover`.

## Errores típicos

- **No poner el título dentro de la imagen**, o ponerlo como un texto añadido en vez de una tipografía
  diseñada: el título va integrado en la propia portada, con personalidad gráfica propia.
- Escribir mal el título (acentos, mayúsculas o signos distintos a `series.title`).
- Revelar la verdad final o el giro de la serie en la imagen.
- Aspecto de collage: personajes recortados y pegados sobre un fondo en vez de una composición única.
- Inventar o "mejorar" el diseño de un personaje, localización u objeto en vez de respetar su hoja.
- Una composición genérica (un personaje posando de frente) en vez de un concepto con algo que contar.
- Dar la portada por buena sin que el usuario la haya visto y confirmado.

## Cierre del paso

Con la portada aprobada, el asistente está completo. Díselo al usuario y propón empezar la
producción del episodio 1 (`09-planificacion-clips.md`).
