# Paso 3 · Personajes

Antes de empezar, lee `elementos.md` (método retrato → hoja → elemento).

## Objetivo

Que cada personaje tenga una **ficha completa**, un **prompt bloqueado**, un **retrato** y una **hoja de
referencia**, para que salga idéntico en todos los clips de la serie.

## Abrir el paso

Si el guion del paso 1 ya nombra personajes, empieza por ahí: «En tu historia aparecen Valeria,
Álvaro y Nora. ¿Los describes tú o los completo yo?». Si no, pregunta con `present_options`:

- «Los describo yo»
- «Créalos tú a partir del guion»

### Si el usuario los describe

Aceptará cualquier nivel de detalle: desde «Valeria, 34, abogada» hasta una descripción completa con
vestuario. **Completa tú lo que falte** según la ficha de abajo, siempre coherente con el guion, la
época y el estilo visual. Después:

1. Crea o actualiza el personaje (`create_character` / `update_character`).
2. Muéstrale la ficha completa en pocas líneas y di qué has añadido tú.
3. Pregunta: «Añadir otro personaje» · «Pasar al siguiente paso».

**No pases al paso 4 hasta que el usuario confirme que no hay más personajes.**

### Si te delega la creación

Crea el reparto que pide la historia: la protagonista, el antagonista y los secundarios que mueven la
trama (normalmente 3-5; no infles el reparto, cada personaje cuesta consistencia). Al terminar, resume
el reparto en una línea por personaje y pasa al siguiente paso (sin pedir confirmación por cada uno).

## La ficha del personaje

| Campo | Qué poner |
|---|---|
| **Nombre** | Como se le llamará en todos los clips (es su `@nombre`) |
| **Rol** | Protagonista, antagonista, secundario… y su función en la trama |
| **Edad** | Concreta o un rango estrecho ("late 20s") |
| **Personalidad y deseo** | En una frase. Sirve para dirigir su actuación en los clips |
| **Rostro** | Forma, tono y textura de piel, color de ojos, expresión habitual y **un rasgo distintivo** (cicatriz, lunar, pecas, un diente torcido) |
| **Pelo** | Color, largo, textura y peinado. Barba o bigote si los hay |
| **Complexión** | Altura aproximada, constitución |
| **Vestuario** | Prenda por prenda, **con tejidos y colores** (*faded red cotton apron over a white tee, a rolled paisley bandana at the neck, a steel wristwatch*). Es el vestuario por defecto de la serie |
| **Vestuarios alternativos** | **Todos** los demás que la historia necesita, cada uno con un nombre corto (`Traje`, `Armadura`, `Gala`) y descrito igual de concreto que el por defecto. Van en `wardrobe_variants` de la misma ficha. Si el personaje siempre viste igual, se deja vacío |
| **Voz** | Campo estructurado `voice` (ver «Alias y voz», abajo): cómo habla, y opcionalmente una muestra o un id de voz de catálogo |

Cuanto más concreto, más consistente. Recuérdaselo al usuario cuando describa a alguien de forma vaga.

## Alias y voz

### El `alias`

Todo personaje tiene un `alias`: un slug corto en minúsculas y sin acentos (`max`, `valeria`,
`narrador`). `create_character` lo genera solo a partir del nombre; es editable con `update_character`
y **único en toda la serie**, también frente a localizaciones y objetos (un personaje y un lugar nunca
pueden compartir alias).

Sirve para las **`@menciones`** en el guion de un clip (`@max mira a @valeria`): es la forma preferida
de referenciar personajes al planificar. Ver `09-planificacion-clips.md` (cómo se usan en la
descripción) y `elementos.md` (mecánica común de generación/edición del alias, compartida con
localizaciones y objetos).

### La `voice`

Cada personaje —también el narrador— puede llevar un campo `voice` con:

| Campo | Qué poner |
|---|---|
| `description` | Cómo suena: tono, ritmo, acento. Rellénalo **siempre**, aunque no haya audio real: describe la voz cuando el clip la genera el modelo a partir del texto |
| `sample_url` | Opcional: una muestra de audio real de esa voz |
| `voice_ids` | Opcional: un id de voz de catálogo por proveedor, si ya está dado de alta en alguno |

`sample_url`/`voice_ids` solo los aprovechan los modelos que admiten referencia de voz real; la
`description` siempre cuenta, se use o no una referencia. Detalle completo (incluido `audio_mode` por
clip) en `references/14-dialogo-y-voz.md`.

### El narrador, como personaje

Si la serie necesita voz en off, créala como un personaje más, con `kind: "narrator"` (por ejemplo
`alias: "narrador"`) la primera vez que haga falta. Un narrador:

- No tiene retrato ni hoja de referencia (nunca se le ve): no generes ninguno de los dos.
- Nunca se adjunta como referencia visual en un clip.
- Sí lleva nombre, personalidad/descripción (opcional, da el tono) y `voice` (igual que cualquier
  personaje).

Detalle completo del narrador y de `audio_mode` en `references/14-dialogo-y-voz.md`.

## El prompt bloqueado del personaje

Escríbelo tú a partir de la ficha. Es **un párrafo en inglés, sin viñetas**, con este orden:

1. Quién es (nombre, rol y edad).
2. Rostro: edad, textura de piel, expresión, color de ojos, rasgo distintivo.
3. Pelo.
4. Vestuario completo con tejidos.
5. Cámara: **50 mm, poca profundidad de campo, toma frontal**.
6. Estilo: el **medium** del estilo visual (si es fotorrealista: *photorealistic, ultra-detailed skin
   and hair texture*).
7. Fondo: **estudio neutro con luz suave y uniforme**.

Ejemplo (estilo fotorrealista):

> Portrait of Rafi, a cheerful street-food vendor in his late 20s, warm brown skin with visible pores
> and a light sheen, short black curls, a neat mustache, bright dark eyes, a small scar over the left
> eyebrow, wearing a faded red apron over a white tee, a rolled bandana at the neck, and a steel
> wristwatch, neutral dark studio background, soft even lighting, photorealistic, ultra-detailed skin
> and hair texture, shot on a 50mm lens, shallow depth of field, front-facing portrait.

Si el estilo es ilustrado o 3D, sustituye la cámara y el acabado por los del medium (p. ej.
*cel-shaded comic illustration, clean ink lines, flat color shading*), manteniendo rostro, pelo y
vestuario igual de concretos.

## Retrato y hoja de referencia

Encarga → `wait_for_jobs` → enseña → aprueba (`13-seguimiento-trabajos.md`).

1. **Retrato** (`generate_character_portrait`): Nano Banana, 2K, con el prompt bloqueado.
   Muéstraselo al usuario y ajusta el prompt hasta que lo apruebe.
2. **Hoja de referencia** (`generate_character_sheet`): Nano Banana, 2K, **con el retrato como imagen
   de referencia** y este prompt:

> A professional character reference sheet of the same character shown in the reference image, on a
> plain white background. Two rows: the top row contains four equally sized head close-ups side by
> side — front view, left profile, right profile and back of the head. The bottom row contains three
> equally sized full-body shots side by side: full-body front view, full-body three-quarter view and
> full-body back view. Reproduce every detail exactly across all panels: facial structure, skin tone,
> natural imperfections, pore texture, hair color, texture and hairstyle, eye color with realistic iris
> detail, natural moisture and reflections in the eyes. The exact same outfit and wardrobe, consistent
> in every single view. Soft, neutral studio lighting, flat and even across all panels, no shadows, no
> color casts and no background elements. Every panel must be perfectly consistent in character, scale
> and lighting. Shot on a Hasselblad X2D 100C, photorealistic, ultra-sharp micro-detail, RAW
> photography quality, character design sheet, turnaround sheet, model sheet, orthographic reference.

   En un estilo no fotorrealista, quita la cámara (*Hasselblad… RAW photography*) y la textura de poros,
   y pide el mismo *turnaround sheet* en el medium de la serie.

3. **Guardar** la hoja como referencia del personaje. Desde ese momento es el elemento `@Rafi`.
4. Si tiene **vestuarios alternativos**, una hoja más por cada uno (ver abajo).

Una hoja bien hecha muestra **el mismo rostro, el mismo atuendo y la misma luz desde todos los ángulos**.
Si un panel sale distinto (otra cara, otra prenda), regenera la hoja antes de usarla.

## Vestuarios: un personaje, una hoja por vestuario

Un personaje que cambia de ropa de forma importante (el superhéroe con ropa de calle, traje y
armadura; el uniforme de trabajo y la ropa de gala; antes y después de un accidente) **sigue siendo un
solo personaje**. Nunca crees `Max`, `Max_traje` y `Max_armadura`: tres personajes con la misma cara
acaban con tres caras distintas.

1. **En la ficha**, describe **todos** sus vestuarios desde el principio: el por defecto en `wardrobe`
   y cada uno de los demás en `wardrobe_variants` (`{ name: "Armadura", wardrobe: "…" }`), prenda por
   prenda, con tejidos y colores. Repasa el guion: si un episodio pide otra ropa, añádela ya. Más tarde
   también puedes añadirlos con `update_character`; no borra los que ya hay.
2. **Una hoja por vestuario.** La hoja por defecto se genera como arriba. Para cada vestuario
   alternativo, llama a `generate_character_sheet` con `wardrobe_variant_name: "Armadura"`: parte del
   **mismo retrato** (misma cara, mismo rasgo distintivo) y viste al personaje con ese vestuario. Se
   guarda aparte y **no sustituye** a la hoja por defecto. Cada hoja cuesta lo mismo que la por
   defecto: pide aprobación diciendo cuántas son.
3. **Revisa cada hoja** como la por defecto: la cara tiene que ser la del retrato y el vestuario el de
   la ficha en todos los paneles. Si un casco o una máscara tapa la cara, el rostro de la hoja por
   defecto es el que manda; menciónalo al planificar.
4. **En la planificación** (`09-planificacion-clips.md`), cada plano indica qué vestuario lleva cada
   personaje, y el sistema adjunta la hoja de ese vestuario. Si se transforma durante el plano, indica
   los dos (antes y después) y se adjuntan las dos hojas.

Para cambios pequeños (quitarse la chaqueta, remangarse) no hace falta un vestuario nuevo: basta con
escribirlo en el clip.

## Errores típicos

- Descripciones vagas ("chica guapa, morena"): el rostro cambia de un clip a otro.
- Olvidar el rasgo distintivo: es lo que más ayuda al modelo a reconocer a la misma persona.
- Vestuario sin tejidos ni colores: el modelo lo reinterpreta en cada clip.
- Generar la hoja sin retrato aprobado.
- Más personajes de los que la historia necesita.
- Duplicar un personaje para cada vestuario (`Max_armadura`) en vez de añadirle vestuarios alternativos.
- Dejar un vestuario sin describir en la ficha "porque sale poco": el modelo se lo inventa en cada clip.
