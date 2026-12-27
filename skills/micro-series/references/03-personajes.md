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

### Quién necesita ficha y quién no

**Ficha solo para quien sale en más de un plano.** Su cara, su ropa y su voz tienen que ser iguales en
todos los clips, y eso solo lo da la ficha (hoja de referencia y muestra de voz). Quien sale en **un solo
plano** es un personaje puntual: el guardia de la puerta, el camarero, un espectador que grita. No crees
su ficha. Se describe con palabras en la descripción de su plano, sin `@`: aspecto, ropa y sitio en el
cuadro («un guardia corpulento con armadura de bronce, a la derecha de la puerta»). Si habla, lo hace con
la voz que ponga el modelo, porque no tiene que coincidir con ningún otro clip.

- Cuenta planos, no escenas: alguien que sale en dos planos de la misma escena ya necesita ficha.
- Si al planificar resulta que un puntual vuelve a salir en otro plano o en otro episodio, crea su ficha
  antes de generar y ponle `@` en todos sus planos. `plan_shots` avisa: «X sale en N planos y no tiene
  ficha».
- Al revés, un personaje con ficha que solo sale en un plano no es un error. Si ya existe, úsalo.

## La ficha del personaje

| Campo | Qué poner |
|---|---|
| **Nombre** | Como se le llamará en todos los clips (es su `@nombre`) |
| **Sexo** (`gender`) | **Obligatorio, fíjalo siempre** (`"male"`/`"female"`), también en el narrador: es la autoridad para elegir su voz de catálogo (Grok/xai, ver más abajo). Sin él, se infiere de la ficha y puede fallar o quedar ambiguo |
| **Rol** | Protagonista, antagonista, secundario… y su función en la trama |
| **Edad** | Concreta o un rango estrecho ("late 20s") |
| **Personalidad y deseo** | En una frase. Sirve para dirigir su actuación en los clips |
| **Rostro** | Forma, tono y textura de piel, color de ojos, expresión habitual y **un rasgo distintivo** (cicatriz, lunar, pecas, un diente torcido) |
| **Pelo** | Color, largo, textura y peinado. Barba o bigote si los hay |
| **Complexión** | **Altura en cifras** («About 1.80 m», «2.1 m tall», «70 cm») y constitución. El compilador la lee para la línea de alturas de cada escena: sin cifra, el modelo no sabe su tamaño junto a los demás (un autómata de 2,1 m salía como un enano) |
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
| `description` | Cómo suena, lo más detallada posible. Rellénalo **siempre**, aunque no haya audio real: describe la voz cuando el clip la genera el modelo a partir del texto |
| `sample_url` | La URL (nuestro S3, permanente) de la muestra de voz elegida, fijada por `choose_character_voice` (ver abajo) |
| `design` | Las 3 previews TEMPORALES de la última llamada a `design_character_voice` (`prompt`, `text`, `previews`, `chosen_index`); no las escribas a mano |
| `voice_ids` | Un id de voz de catálogo por proveedor; hoy solo `xai` (Grok), lo fijas tú con `set_character_provider_voice` |
| `sample_text` / `engine` | El texto exacto y el motor (`voice_design`) de la muestra elegida. Los fija `choose_character_voice`, no los escribas a mano |

`description` siempre cuenta, se use o no una referencia real. Detalle completo (incluido `audio_mode`
por clip) en `references/14-dialogo-y-voz.md`.

**`description` tiene que ser lo más detallada posible, SIEMPRE con el acento o variedad regional**
("español de Galicia, acento gallego suave, entonación cantarina", no solo "español"). Úsala como
checklist, no hace falta que cada frase sea larga:

| Rasgo | Qué anotar |
|---|---|
| Sexo | — |
| Edad aparente | — |
| Registro/tono | Grave, medio o agudo |
| Timbre y textura | Cálido, metálico, rasposo, aterciopelado… |
| Ritmo y velocidad | Pausado, atropellado, con silencios… |
| Energía | Contenida, expansiva, apagada… |
| Idioma + acento/variedad regional | **Obligatorio**: español de México, inglés con acento escocés, catalán de Barcelona… |
| Muletillas o forma de hablar | Repite palabras, interrumpe, usa diminutivos… |
| Emoción de base | El tono que lleva por defecto (irónico, cálido, cansado…) |
| Cómo cambia bajo presión | Se acelera, baja la voz, tartamudea… |

### Muestra de voz (`design_character_voice` + `choose_character_voice`)

En cuanto las hojas de referencia del personaje estén hechas **y aprobadas** (o, si es el narrador,
nada más crearlo — no tiene hojas que esperar), dale también su muestra de voz real. Son dos tools:
`design_character_voice` CREA la voz desde una descripción con ElevenLabs Voice Design (vía Vulcano) y
devuelve 3 previews TEMPORALES; `choose_character_voice` copia la que elija el usuario a nuestro S3 de
forma permanente. **Nunca se guarda la voz en ElevenLabs** (la cuenta de empresa tiene slots
limitados): no hay `name` ni una segunda llamada que la fije — solo nos quedamos con el audio elegido.

**El botón «Generar voz»/«Regenerar voz» de la ficha del personaje te lo pide por chat** con el texto
«Genera la muestra de voz de `<nombre>`» o «Regenera la muestra de voz de `<nombre>`» (igual si lo
escribe el usuario a mano): en cualquiera de los dos casos, sigue este sub-paso SOLO para ese
personaje, sin repasar el resto de su ficha salvo que algo falte (p. ej. `voice.description` vacía —
complétala primero, preguntando si hace falta).

1. Si falta `voice.description`, resuélvela antes (ver la ficha más arriba); no diseñes una voz a ciegas.
2. Escribe `voice_prompt` EN INGLÉS a partir de `voice.description`: sexo, edad aparente, timbre,
   ritmo, energía, emoción de base e idioma + acento/variedad regional SIEMPRE (p. ej. "a middle-aged
   woman with a strong Galician accent from Galicia, Spain, speaking Spanish, warm and calm tone,
   slightly hoarse, speaking at a measured pace"). 30-1000 caracteres.
   **Describe a la PERSONA, nunca la grabación.** La muestra elegida es su voz en TODA la serie: tiene que
   ser natural y limpia, de estudio. Nada de radio, teléfono, walkie, locutor/announcer, noticiario,
   vintage, crackle, estática, lo-fi, reverb ni eco: Voice Design reproduce también el sonido que sugiere la
   descripción y salen voces «de radio» (le pasaba a los personajes de época). La época va en la FORMA DE
   HABLAR ("old-fashioned, formal mid-century American diction"), no en el sonido. La tool rechaza esas
   palabras y añade sola la petición de grabación limpia. Solo si el usuario pide expresamente que un
   personaje suene SIEMPRE con efecto (una IA que solo habla por radio), usa `allow_audio_effect: true`.
   Si un clip concreto necesita que se oiga por radio o teléfono, eso es de ese clip (sonido del plano o
   montaje), no de la voz del personaje.
3. Escribe un `sample_text` NUEVO cada vez (100-1000 caracteres, **en personaje**, en `series.language`,
   nunca el mismo texto que la vez anterior), **sin etiquetas v3 entre corchetes** (Voice Design no las
   interpreta, las leería en voz alta tal cual).
4. Llama a `design_character_voice` (sin coste real: Vulcano reporta 0 $, así que no hace falta pedir
   aprobación de precio). Es síncrona — no uses `wait_for_jobs`.
5. La propia tool pinta en el chat la tarjeta de elección: las 3 muestras con su reproductor y un botón
   «Elegir» cada una, más «Otras 3 muestras de X» y «Ajustar la voz de X». **No repitas los enlaces ni
   llames a `present_options`**: termina el turno con una frase corta. Si pide oírlas otra vez, usa
   `show_voice_samples` (vuelve a pintar la tarjeta, sin coste); nunca pegues las URLs en tu texto.
6. Cuando responda «Muestra N de X», llama a `choose_character_voice` con ese número (`preview: 1|2|3`): copia esa
   muestra a nuestro S3 de forma permanente en `voice.sample_url` (las URLs de las previews caducan).
   «Otras 3» = vuelve a `design_character_voice` (mismo `voice_prompt`, un `sample_text` nuevo); «Ajustar
   la descripción» = cambia `voice.description`, reescribe `voice_prompt` y vuelve a diseñar. La voz ya
   elegida anteriormente (si la había) no se pierde hasta que el usuario elija una de las nuevas.
7. En cuanto elija la muestra, elige TÚ también la voz de Grok en ese mismo turno, sin preguntar (ver
   «Voz de Grok (xai)», abajo): Seedance usa esta muestra como referencia, pero Grok necesita una voz
   de SU catálogo. Las dos son obligatorias siempre, aunque la serie use Grok.

El narrador recibe su voz justo después de crearse, con el mismo método (sin retrato ni hoja que
esperar).

### Voz de Grok (xai)

Grok (`grok-imagine-video-1.5`) no admite audio propio como referencia: **solo** una voz de su
catálogo (28 voces reales de xAI, obtenidas en vivo desde Vulcano con `/api/voices/xai` y fallback al
análisis estático si Vulcano no responde; `list_provider_voices` usa el catálogo vivo). **Cada
personaje lleva SIEMPRE las dos voces, sea cual sea el modelo de vídeo:** primero la muestra de
ElevenLabs (la usa Seedance) y luego la voz de Grok (la usa Grok). Nunca te saltes la muestra aunque
la serie use Grok: así se puede cambiar de modelo sin rehacer voces.

Justo después de que el usuario elija la muestra de ElevenLabs (`choose_character_voice`), sin
preguntarle, en el mismo turno:

1. `list_provider_voices` con `provider: "xai"` y `character_id`: filtra por el `gender` del
   personaje (o lo infiere de la ficha si no lo pusiste, con riesgo de equivocarse: mejor fijarlo
   siempre), ordena por cercanía a `voice.description` dentro de ese sexo y da sus descriptores
   (tono, ritmo, expresividad, energía) y la URL de una preview para escuchar cada una.
2. Elige la que mejor encaje y explícaselo al usuario en una frase («Para Lucía, "Carina": tono agudo
   y expresivo, como pide su descripción»).
3. `set_character_provider_voice` con el `voice_id` elegido: queda en `voice.voice_ids.xai`, sin tocar
   el resto de la voz. Gratis, sin confirmación.
4. Dile al usuario que puede probar otras candidatas y cambiarla él mismo desde la ficha del
   personaje, en el bloque «Voz en Grok» (lista completa del catálogo rankeada con las top 3
   marcadas como «Recomendada»).

El acento no se puede reproducir en Grok (su catálogo no tiene acentos regionales, solo
`language: "es-ES"` o `"es-MX"` en la síntesis): si el acento de la ficha importa de verdad, dilo al
usuario y recuerda que Seedance 2.5 sí lo conserva, porque usa la muestra real (`sample_url`) en vez
de una voz de catálogo.

### El narrador, como personaje

Si el guion tiene voz en off o narrador, **créalo en este paso**, junto al resto de personajes y sin
que el usuario lo pida: `create_character` con `kind: "narrator"` (por ejemplo `alias: "narrador"`),
`gender` y una `voice.description` acorde al tono de la serie, y en el mismo turno su muestra de voz
(`design_character_voice`). Díselo al usuario en una frase («El guion tiene voz en off: he creado el
Narrador; elige su voz entre estas tres») y que confirme eligiendo una muestra. Puede cambiarla luego
desde la ficha. Un narrador:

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
   de referencia**. Por defecto (`DEDALO_SHEET_NEUTRAL=1`) pide pose neutra, manos vacías y SIN
   accesorios de estado (coronas, armas, objetos de trama o yelmos que se quitan): esos objetos
   van como Prop o como continuity_states en el plano, nunca en la hoja neutra. La capa, el manto o la
   capucha SÍ se conservan: son vestuario fijo (si un plano la quita, va en continuity_states). Si la ficha del
   personaje menciona alguno, la tool avisa al Director. Con `DEDALO_SHEET_NEUTRAL=0` se mantiene el
   comportamiento anterior. Prompt:

> A professional character reference sheet of the same character shown in the reference image, on a
> plain white background. Two rows: the top row contains four equally sized head close-ups side by
> side — front view, left profile, right profile and back of the head. The bottom row contains three
> equally sized full-body shots side by side: full-body front view, full-body three-quarter view and
> full-body back view. Reproduce every detail exactly across all panels: facial structure, skin tone,
> natural imperfections, pore texture, hair color, texture and hairstyle, eye color with realistic iris
> detail, natural moisture and reflections in the eyes. Neutral standing pose, arms relaxed at sides,
> hands empty and visible, no props, no weapons, no headgear (crowns, helmets), no held objects. Keep
> the complete base outfit exactly as in the reference image, including any cape, cloak or hood worn
> over the clothes, identical in every view. Soft, neutral studio lighting, flat and
> even across all panels, no shadows, no color casts and no background elements. Every panel must be
> perfectly consistent in character, scale and lighting. Shot on a Hasselblad X2D 100C,
> photorealistic, ultra-sharp micro-detail, RAW photography quality, character design sheet,
> turnaround sheet, model sheet, orthographic reference.

   En un estilo no fotorrealista, quita la cámara (*Hasselblad… RAW photography*) y la textura de poros,
   y pide el mismo *turnaround sheet* en el medium de la serie. `generate_character_sheet` ya lo hace
   solo cuando el estilo guardado de la serie es dibujado, y añade el estilo de la serie al final.

3. **Guardar** la hoja como referencia del personaje. Desde ese momento es el elemento `@Rafi`.
4. Si tiene **vestuarios alternativos**, una hoja más por cada uno (ver abajo).

Una hoja bien hecha muestra **el mismo rostro, el mismo atuendo y la misma luz desde todos los ángulos**.
Si un panel sale distinto (otra cara, otra prenda), regenera la hoja antes de usarla. La hoja **no** debe
llevar objetos de trama: sin coronas, armas, capas, yelmos ni nada que el personaje se quite o use solo en
ciertos planos. Esos objetos van como Prop o como estados de continuidad (`continuity_states`) en cada plano.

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
- Describir la voz sin acento ni variedad regional ("español" a secas): siempre hay que concretar cuál.
- Olvidar generar la muestra de voz real (`design_character_voice` + `choose_character_voice`) tras
  aprobar las hojas, o tras crear el narrador.
- Olvidar elegir la voz de Grok (`list_provider_voices` + `set_character_provider_voice`) tras
  aprobar la muestra: sin ella, los clips con Grok y `audio_mode: "references"` no tienen voz utilizable.
