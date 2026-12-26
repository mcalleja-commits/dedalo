# Paso 7 · Producción

## Objetivo

Fijar los **ajustes técnicos de toda la serie** antes de planificar clips: modelo de vídeo, calidad,
ratio y banda sonora. Los ajustes se guardan en la serie (`set_production_settings`) y son los que
`plan_shots` **estampa en cada clip nuevo**. Desde que se crea, el PLANO es el único dueño de su
proveedor/modelo/resolución/ratio: cambiar después los ajustes de la serie no toca los clips ya
planificados (solo los que se planifiquen a partir de ahí). Si el usuario quiere cambiar el modelo de
un clip concreto, se edita ESE clip (`update_shot` o desde su editor en el grafo).

Este paso va **antes** de planificar los clips porque el modelo decide cuánto puede durar cada clip.

## Qué preguntar (una cosa por turno)

### 1. Modelo de vídeo

Llama a `list_video_models` y presenta los modelos disponibles con `present_options`. Para cada uno,
resume en una línea lo que importa al usuario: calidad, **duración máxima por clip**, si genera audio
y diálogo, y precio por segundo. Recomienda uno y ponlo primero.

La lista sale de la **fuente configurada**, que la tool devuelve en `source`:
- `json`: lista blanca curada (proveedores Grok, Wiro y OpenRouter). Ofrece **solo** esos modelos, sin
  añadir ninguno de memoria. El que tiene `provider_default` es el modelo por defecto de su proveedor:
  Grok Imagine Video 1.5, Seedance 2.5 Reference (Wiro) y Seedance 2.5 (OpenRouter). Recomienda primero
  los `verified` (probados en Dedalo). Si la serie tiene personajes que hablan, pesa `references`: cuántas
  imágenes y voces admite. Avisa si `r2v` es false: Dedalo aún no le envía las referencias, solo texto y
  primer fotograma. Si un modelo tiene `notes` relevantes, cuéntalas; por ejemplo, OpenRouter rechaza
  fichas con caras realistas.
- `vulcano`: catálogo en vivo. Ahí las duraciones y resoluciones son genéricas: dilo si el usuario
  pregunta por límites.

Guarda también los **límites del modelo elegido** (duración mínima y máxima, resoluciones y ratios
admitidos, si genera audio): la planificación de clips los necesita. **No los supongas: léelos
siempre de la tool.**

### 2. Calidad

Las resoluciones que admita el modelo (p. ej. 480p, 720p, 1080p). Explica el compromiso: más calidad,
más coste y más tiempo de generación. Para validar la serie, recomienda **720p**.

### 3. Ratio

- **9:16** vertical: el formato del microdrama para móvil. Recomendado por defecto.
- **16:9** horizontal: para pantallas grandes o YouTube.
- **1:1** cuadrado: para feeds.

Si ya hay clips generados con otro ratio, avisa: cambiarlo obliga a regenerarlos.

### 4. Banda sonora

Pregunta si quiere **banda sonora** y de qué estilo (p. ej. *"cuerdas tensas y graves, estilo
thriller"*; si no lo describe, se deduce del tono de la serie).

**La banda sonora nunca va dentro de los clips.** Un clip solo lleva **diálogo y efectos de sonido**
(ambiente, golpes, pasos), nada más: el backend añade siempre «No background music.» a cada prompt de
clip y no hay forma de pedir música en un clip. La música se compone en el **montaje del episodio**
(kit musical y Eleven Music, ver `17-musica.md`), con ducking bajo la voz. Si un clip trajera música
propia, se sumaría a la del montaje y no se podría bajar, porque va mezclada con el diálogo.

La música que suena **dentro** de la escena (un bardo, una radio) va en el `sound` del plano, como un
efecto más.

## El modo de cada clip

Cada clip tiene un **modo** (`generation_mode`). Solo hay dos:

| Modo | Qué hace | Cuándo |
|---|---|---|
| **Omni Reference** (`r2v`) | **Ancla los elementos** del clip (las hojas de personajes, la localización y los objetos, y las voces si `audio_mode: "references"`) para mantener la consistencia. | **Siempre, por defecto.** No hace falta indicarlo |
| **Start & end frame** (`first_last`) | Lo mismo que Omni Reference (**las referencias van siempre**) más una **imagen de inicio** y una **imagen final** que fija el usuario: el modelo rellena el movimiento entre las dos, en vez de decidir él cómo empieza y cómo termina. | Solo si el usuario lo pide (una transformación, un movimiento exacto entre dos poses) y el modelo lo admite |

- **Start & end frame solo existe en algunos modelos**: `list_video_models` lo indica en
  `clip_modes` (sale `first_last` si lo admite). Hoy: Grok 1.5, todos los de OpenRouter salvo
  Seedance 2.0 Mini y, en Wiro, Kling 4.0 Reference y Kling 4.5 Preview. Los Seedance Reference de
  Wiro, MiniMax H3, HappyWan, Wan 3.0, Kling 4.0 Flash y MAGI-2, no.
- En **Start & end frame las referencias se envían igual** que en Omni Reference (hojas de personajes,
  localización, objetos y voces si `audio_mode: "references"`): el modo solo añade las dos imágenes,
  así que la consistencia y las voces se mantienen. Las imágenes las elige el usuario en el editor del
  clip (URL o subida) o tú con `update_shot` (`start_frame_url`, `end_frame_url`, `generation_mode: "first_last"`).
  En un clip encadenado (`continue`), si no hay imagen de inicio, se usa el último fotograma del
  anterior; la final es siempre obligatoria. Sin ellas, la generación se para y te dice qué falta.
- **`start_frame_url` es el primer fotograma del clip en los dos modos** (va a Vulcano como `image`).
  En Omni Reference encadenado lo fija solo el sistema con el último fotograma del clip anterior: no
  lo toques. En Start & end frame es la imagen de inicio elegida, y `end_frame_url` la final (va como
  `last_frame`).
- Cuesta lo mismo que Omni Reference (el vídeo por segundo) y nunca compone fotograma.

## Cómo se genera cada clip en Omni Reference (para que lo expliques si te preguntan)

1. **Fotograma inicial**, según la relación con el clip anterior (`transition`, ver
   `09-planificacion-clips.md`):
   - **Encadenado** (`continue`): el **último fotograma del clip anterior**.
   - **Corte** (`cut`): **ninguno**. El modelo compone el plano desde las referencias (hojas y voces)
     que se le adjuntan con su etiqueta. Solo con un modelo que **no** admite referencias se compone
     antes un fotograma con Nano Banana a partir de las hojas, que es la única forma de anclarlo.
2. **Animación.** El modelo de vídeo genera el clip con el guion (acción, cámara, diálogo, sonido) y
   las referencias.
3. **Montaje.** Cuando están todos los clips del episodio, se concatenan en el vídeo del episodio.

### Continuidad de escena (siempre)

El prompt de cada clip lleva el decorado de su escena (distribución, luz, inventario cerrado), la cámara
del plano situada en la habitación y qué se ve delante y detrás desde ella, y el estado de cada personaje y
objeto. Además van las fichas, la localización y los objetos, y en un corte el último fotograma real del plano
anterior como referencia de continuidad. Sin estado o sin cámara, el plano no se rueda
(`references/20-continuidad-de-escena.md`).

### Lo que hay que saber de Grok Imagine Video 1.5 (vía Vulcano)

- Admite **referencias de imagen** (hojas de personajes, lugar y objetos) y **voces de su propio
  catálogo** (hasta 3 por clip, `voice_ids.xai` de cada personaje; no acepta audio propio).
- Genera audio nativo (diálogo con lip-sync, ambiente y música si se le pide).
- Admite Start & end frame.

## Coste

- El vídeo se paga **por segundo** generado, al precio real del modelo en el catálogo de Vulcano (p. ej.
  Grok Video 1.5: 0,08 $/s; 1.5 Lite: 0,02 $/s). Solo los cortes con un modelo sin referencias
  llevan además un fotograma compuesto con Nano Banana (0,0336 $); los encadenados, los cortes con
  referencias y Start & end frame no lo necesitan.
- Di el precio por segundo del modelo al proponerlo: es lo que más pesa en el coste de la serie.
- Estos ajustes son el **punto de partida de toda la serie**: `plan_shots` los copia en cada clip al
  crearlo. Si el usuario quiere que un clip concreto use otro modelo, resolución o ratio, se fija en
  ESE clip (`update_shot` o desde su editor en el grafo); el episodio ya no tiene ajustes propios.
- Aquí no se genera vídeo: la producción llega en la Fase B, después de validar el storyboard y ver el
  coste total (`references/12-validacion-storyboard.md`). Cuando llegue, los clips/episodios se
  encargan y NO se esperan a que acaben: `references/13-seguimiento-trabajos.md`.

## Cierre del paso

Resume los ajustes en una línea (*"Grok 1.5 · 720p · 9:16 · con música de cuerdas tensas"*) y
pregunta: «Me gusta, seguimos» · «Quiero cambiar algo». Al confirmar, pasa a la portada.
