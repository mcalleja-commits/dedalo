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
evaluados, el mejor seleccionado) y llama a **`propose_cover`** (gratis) con el concepto elegido, por
partes y **en español**:

- `scene`: qué se ve (acción, pose, momento, encuadre);
- `characters`: qué personajes salen, con qué vestuario y cómo;
- `place_light`: lugar, hora, luz y paleta;
- `title_design`: dónde va el título y con qué tipografía;
- `why`: por qué funciona para la serie (el gancho), sin revelar el giro;

más el PROMPT FINAL, el NEGATIVE PROMPT y las referencias (`character_refs`, `location_ids`,
`prop_ids`). La tool guarda la propuesta y te devuelve el resumen: **cópialo tal cual** en tu respuesta.
El prompt en inglés no va al chat salvo que el usuario lo pida.

Cierra con `present_options`: «Generar así (~$X)» · «Cambiar algo» · «Otra idea». **No generes en el
mismo turno**: espera a la respuesta. Si el usuario quiere cambiar una parte (otro personaje, otra luz,
otro momento, otro título), rehaz solo esa parte, vuelve a llamar a `propose_cover` y enséñale el resumen
nuevo. «Otra idea» es otro concepto entero.

## Generación

`generate_cover` genera **la última propuesta guardada**, tal cual la vio el usuario: no le pases
título, concepto ni prompt (los toma de la propuesta). Se bloquea si no hay propuesta, si se propuso en
el mismo turno o si el último mensaje del usuario no confirma el importe.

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
