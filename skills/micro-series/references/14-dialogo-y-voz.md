# Diálogo y voz

Léela junto con `09-planificacion-clips.md` (punto 3, que aquí se desarrolla) antes de escribir el
habla de un clip, y junto con `03-personajes.md` antes de dar de alta la voz de un personaje o el
narrador.

## Objetivo

Que en cada clip con habla cada personaje suene con **su** voz y en su turno, con lip-sync solo donde
toca, y que la serie sepa resolver esas voces con el modelo elegido: generándolas desde el texto o,
cuando se puede, con la voz real de cada personaje.

## 1. Cuántos hablantes por clip

Un clip puede tener **varios personajes hablando por turnos**, todos en el mismo plano, si se cumplen
las tres condiciones:

1. **`audio_mode: "references"`** y un modelo que admita referencias de voz (Grok, Seedance 2.5 por
   Wiro u OpenRouter). Cada voz va atada a su personaje, así que el modelo sabe quién dice qué.
   Probado con 3 personajes en el mismo plano, cada uno en su turno.
2. **Todos los que hablan salen en el encuadre**: un plano medio o de conjunto donde se les ve la cara.
3. **No pasas del límite de voces del modelo**: Grok admite 3 voces por clip; Seedance, ~30 s de audio
   de referencia sumando todas (cada recorte dura ≤ 8 s, así que caben 3). Si te pasas, el compilador
   bloquea el clip y pide dividirlo o cambiar de modelo.

Cada réplica va **escrita en el plano donde se dice**: en `timeline[].dialogue` de ese plano,
`{character, text}`, literal y en el orden en que se oye. El texto de **todas** las réplicas tiene que
caber en la duración del clip (punto 3), con ~0,5 s de pausa entre turnos.

En una **escena montada** (por defecto) varios personajes hablan en el mismo clip, pero **cada frase en
su plano** (plano y contraplano): una frase por plano, en el plano de quien la dice. El compilador la
escribe en ese plano tal cual (28-12-2026: nunca la deduce de los verbos de la acción). Un plano en el
que alguien habla sin su frase hace que el modelo invente lo que dice: Muse copia palabras de la muestra
de voz. Lo que sigue sobre hablantes por clip es para **plano a plano**.

Usa **un solo hablante** por clip cuando:

- La escena solo muestra a un personaje (un monólogo, un primer plano).
- Una réplica concreta pide **su primer plano** por peso dramático (ver `09-planificacion-clips.md`,
  «Un clip = un plano»). El resto de la conversación va en un plano de dos, con varios hablantes.
- El clip va en `audio_mode: "model"`: sin voces de referencia, el modelo genera las voces a partir
  del texto y es fácil que las mezcle o que no sincronice la boca correcta.

La voz en off (narración) puede sonar sobre cualquier plano, hable o no alguien en pantalla, porque no
necesita sincronizarse con ninguna boca.

### Que hable quien debe, en su turno

Los fallos típicos con varios personajes: dos bocas moviéndose para una sola voz, voces cruzadas, o un
personaje que dice también la réplica del otro. Para evitarlos:

- **Cada hablante en un sitio fijo y distinto del encuadre**, escrito en la descripción (*"@dani a la
  izquierda, de pie; @lucia a la derecha, sentada"*). El modelo ata mejor voz y boca cuando cada
  personaje tiene su sitio.
- **Como mucho 2 hablantes** en una conversación importante; 3 solo en planos de conjunto, aunque el
  modelo admita más voces.
- **Nunca dos hablantes muy parecidos** (mismo sexo, pelo y ropa) en el mismo clip: el modelo los
  confunde.
- En cada tramo, **quién habla y quién escucha** («@shen habla; @rai escucha con los puños apretados»),
  con las bocas visibles (perfil o tres cuartos). Un primer plano aparte solo para la réplica clave.
- Con varios hablantes, **siempre `audio_mode: "references"`**.
- **Réplicas cortas**: cada una cabe holgada en su turno (punto 3). Una réplica larga que no cabe se
  come el turno del siguiente.

El compilador hace el resto solo (punto 10):

- ata cada réplica a la cara y a la voz de quien la dice;
- le da su turno en segundos;
- fija el orden de los turnos;
- pide que quien no habla tenga la boca cerrada.

## 2. Las líneas del clip (`lines`)

El diálogo de un clip se anota en el `dialogue` del plano donde se dice (`timeline[].dialogue`, en
`plan_shots` y `update_shot`); Dedalo lo guarda como las líneas del clip, cada una con su plano. La voz
en off va en `lines`. En plano a plano con un solo tramo, el diálogo también puede ir en `lines`. Cada
línea tiene:

| Campo | Qué poner |
|---|---|
| `kind` | `"dialogue"` si se ve hablar a un personaje en pantalla, `"narration"` si es voz en off |
| `character` | Nombre exacto del personaje que habla. En `narration`, el narrador (si lo dejas vacío, se asigna el narrador de la serie) |
| `text` | El texto exacto que se oye, en `series.language` (ver punto 9) |

El habla va **solo** aquí, nunca también en el texto de `description` (punto 6 de
`09-planificacion-clips.md`): `description` es solo la escena; `lines` es la única fuente del
diálogo y la narración. Escribirlo en los dos sitios lo duplicaría — ver la sección siguiente, «Qué
escribes tú y qué monta el compilador».

Ejemplo de un clip con diálogo:

```
lines: [{ kind: "dialogue", character: "Valeria", text: "¿Doce años… y me lo dices ahora?" }]
```

Ejemplo de un clip con voz en off del narrador:

```
lines: [{ kind: "narration", character: "Narrador", text: "Nadie en el pueblo recordaba la última vez que nevó en agosto." }]
```

## 3. Cuánto texto cabe en un clip

El presupuesto de palabras por segundo está fijado en el `manifest.json` de la skill
(`shot_rules`), con estos valores reales:

| Regla | Valor |
|---|---|
| `words_per_second_dialogue` | 2,5 palabras/segundo |
| `words_per_second_voiceover` | 2 palabras/segundo |
| `chain_hold_seconds` | 1 segundo sin habla al principio de un clip encadenado (la pausa de enganche) |
| `max_chain_length` | 4 clips encadenados como máximo seguidos |
| `episode_duration_tolerance` | ±15 % sobre la duración acordada del episodio |

**El último segundo del clip va sin habla.** El compilador cierra la última frase 1 s antes del final y
se lo pide así al modelo de vídeo. Si la frase no cabe con ese margen, avisa: alarga el clip, adelanta el
tramo o acorta la frase. Una voz pausada (un robot, alguien con miedo, un susurro) habla más despacio que
2,5 palabras/s: dale holgura. Caso real: E1 de «El arca de los creadores», «Procedo a detener» y «…el
Arconte VOSS, viene» de Oren se cortaban con el final de sus clips de 8 s, porque acababan en el último
fotograma. Que el último tramo del clip sea una reacción en silencio.

Con esto, un clip de 8 s admite ≈17 palabras de diálogo (7 s hablados) o ≈14 de voz en off. Si un parlamento no cabe,
**no lo recortes**: añade más clips del mismo personaje (otro ángulo, o encadenado). Recortar el texto
es el último recurso, nunca el primero.

## 4. Lip-sync: es del plano, no del diálogo

`requires_lip_sync: true` se marca cuando el **encuadre** de ese clip muestra una cara con claridad en
primer plano o plano medio **y** el texto hace que ese personaje hable en pantalla. No es automático
por tener diálogo: un mismo parlamento en un plano general, de espaldas, o con la cara fuera de cuadro
no lleva lip-sync (el modelo no tiene boca que sincronizar; se trataría como voz atribuida sin
sincronía, o mejor, como voz en off).

- Diálogo con lip-sync: cara visible + llaves `{…}` en el texto + `requires_lip_sync: true`.
- Voz en off: sin llaves, vale sobre cualquier plano, `requires_lip_sync` no aplica (déjalo en `false`).
- **Que se vea la boca moverse.** El compilador ya pide que quien habla en cuadro abra y mueva la boca,
  pero la interpretación que escribes puede más: «en voz baja», «entre dientes», «con media sonrisa» o
  «labios apretados» en el tramo en que habla hacen que diga la frase con la boca cerrada (20-12-2026,
  primer plano de Ofión). En ese tramo escribe que **mueve los labios** (*"le dice su amenaza moviendo
  despacio los labios, con media sonrisa fría"*). Si no, el compilador avisa.

## 5. El narrador es un personaje

En Dedalo no existe una "voz de serie" aparte: la voz en off, si la serie la usa, es un `Character`
más, con `kind: "narrator"` (por ejemplo, con `alias: "narrador"`). **Créalo en el paso de personajes**,
en cuanto veas que el guion tiene voz en off o narrador (no esperes a planificar los clips): con
`create_character`, y dale su voz en ese mismo turno (`design_character_voice`). El usuario lo
confirma eligiendo la muestra; dile que puede cambiar la voz cuando quiera desde la ficha.

En `lines`, una narración sin `character` (o con «Narrador») se asigna sola al narrador de la serie. Si
la serie no tiene narrador, `plan_shots`/`update_shot` avisan y el QA lo marca: sin personaje no hay voz
de referencia y el modelo se inventa una voz distinta en cada clip.

Un personaje `narrator`:

- **No tiene retrato ni hoja de referencia**: nunca se le ve, así que no hace falta fijar su cara.
  `generate_character_portrait`/`generate_character_sheet` no se usan con él.
- **Nunca se adjunta como referencia visual** en ningún clip (no va en `characters` del plano salvo
  que, excepcionalmente, también aparezca en pantalla como personaje con cuerpo).
- Sí tiene **nombre**, **personalidad/descripción** (opcional, pero ayuda a dirigir el tono: irónico,
  nostálgico, clínico…) y, sobre todo, **voz** (punto 6). Recibe su muestra de voz real
  (`design_character_voice` + `choose_character_voice`) justo después de crearse, sin esperar a nada
  más (no tiene hojas).

Si la serie no lleva voz en off, no hace falta crear ningún narrador.

## 5b. Frases por radio, teléfono, walkie… (`voice_fx`)

La voz del personaje (su muestra) es **siempre limpia**, de estudio: es su voz en toda la serie. Pero si en
una escena una frase se oye **a través de un aparato o de una pared**, márcala con `voice_fx` en esa frase
(en el guion, `dialogue[].voice_fx`, y en `lines[].voice_fx` de `plan_shots`/`update_shot`):

| `voice_fx` | Cuándo |
|---|---|
| `radio` | radio de dos vías, torre de control, cabina de un avión |
| `phone` | llamada de teléfono (se oye a la otra persona) |
| `walkie` | walkie-talkie |
| `megaphone` | megáfono, altavoz de un estadio, megafonía |
| `intercom` | interfono, portero automático |
| `muffled` | se oye a través de una pared o una puerta cerrada |

- Es de la **frase**, no del personaje: Jack habla normal en cabina y, cuando la torre le contesta por
  radio, SOLO esas frases de la torre llevan `voice_fx: "radio"`.
- Quien habla en cuadro por el aparato suele sonar normal (se le oye en la habitación); lo filtrado es la
  voz del otro lado. Si el que vemos es el que escucha, la frase del otro va con efecto.
- En el **clip**, el compilador pide ese sonido solo para esa frase. En la **voz en off** del montaje, el
  render aplica un filtro de radio/teléfono a esa pista al montar.
- **Quien habla por radio y no sale en cuadro** (el compañero de escuadrilla, la torre): su frase va en
  `lines` como voz en off (`kind: "narration"`, su personaje, `voice_fx: "radio"`) y con **`beat`**: el
  plano de `timeline` (0 = el primero) en el que se oye. Elige un plano en el que nadie hable en cuadro y
  respeta el orden de la conversación: si Jack contesta en el plano 2, el aviso de la radio va en el 1. El
  montaje la coloca dentro de ese plano; sin `beat`, la pone en los planos callados del clip, en orden.
  Ejemplo: `lines: [{kind: "narration", character: "Tommy Brooks", text: "¡Callahan, dos cazas en las
  seis!", voice_fx: "radio", beat: 0}]` y la respuesta de Jack en `timeline[1].dialogue`.
- Nunca pongas el efecto en la ficha ni en `voice_prompt` del personaje (ver `03-personajes.md`).
- El usuario también puede cambiarlo en el detalle del clip («Cómo se oye»). En una frase del clip, el
  clip queda para rehacer; en una voz en off, basta con volver a montar.

## 5c. Cómo suena la voz en off y cómo se pronuncian los nombres

- **Motor de la voz en off (narrador, compañero por radio, torre…)**: `generate_montage_audio` clona la
  muestra de la ficha del personaje en CADA frase con **ElevenLabs Voice Clone v4 por Wiro** (~0,005 $ por
  frase). No crea ni guarda voces en nuestra cuenta de ElevenLabs. **Nunca XTTS-v2**: sonaba lento y
  arrastrado, con acento inglés («Callahán» aunque ponía «Cálajan»), y el usuario lo descartó el 01-01-2027.
  Una voz en off grabada con otro motor se rehace sola al volver a montar (céntimos, con el coste confirmado).
- **Nombres extranjeros**: si la serie tiene nombres que en español se leen mal (un apellido inglés, un
  topónimo), crea el diccionario de la serie con `update_series {pronunciations: [{word: "Callahan", say:
  "Cálajan"}]}` **antes de montar**. `say` se escribe como debe sonar en español, con tilde donde va el
  acento. Lo usan la voz en off y el diálogo que se pide al clip; los subtítulos siguen con la grafía
  original. Si lo añades después, las voces en off afectadas se rehacen solas al montar. Pregunta al
  usuario cómo quiere que suene un nombre cuando dudes (Callahan: «Cálajan», con el acento en la primera a).
- **Tras montar, escucha o haz escuchar la voz en off**: si suena rara (acento, ritmo lento, palabra mal
  dicha), no la des por buena. Díselo al usuario y rehaz esa frase con `generate_montage_audio {redo_ids}`.

## 6. La voz vive solo en la ficha del personaje

No hay una voz a nivel de serie. **Todo** personaje —incluido el narrador— puede llevar un campo
`voice` en su ficha (`create_character`/`update_character`):

| Campo | Qué poner |
|---|---|
| `description` | Cómo suena, lo más detallado posible: sexo, edad, tono, timbre, ritmo, energía, **idioma + acento/variedad regional** (siempre), muletillas, emoción de base y cómo cambia bajo presión. **Rellénalo siempre**, aunque no haya ninguna referencia de audio real: es lo que describe la voz cuando el clip se genera en modo `"model"` (punto 7). Checklist completa en `03-personajes.md` |
| `sample_url` | La muestra de audio real de esa voz (nuestro S3, permanente), elegida con `choose_character_voice` entre las 3 previews que devuelve `design_character_voice` (ElevenLabs Voice Design vía Vulcano, crea la voz desde la descripción; nunca se guarda en ElevenLabs). Ver `03-personajes.md` |
| `reference_url` | Recorte automático de ≤ 8 s de `sample_url` (cortado en una pausa), que es lo que se envía como referencia de voz al vídeo: Seedance admite como mucho ~30 s de audio SUMANDO todas las voces del plano. Lo crea `choose_character_voice`, y si falta se rellena solo al generar el clip. No lo toques ni lo enseñes como muestra |
| `design` | Las 3 previews TEMPORALES de la última llamada a `design_character_voice` (`prompt` en inglés, `text`, `previews`, `chosen_index`) |
| `voice_ids` | Un identificador de voz de catálogo por proveedor (`{ "xai": "...", "wiro": "..." }`); lo fijas tú con `set_character_provider_voice` (ver abajo) |

`sample_url` sirve si el modelo elegido para ese clip sabe usar una referencia de voz real por URL
(p. ej. Seedance 2.5); `description` siempre es útil, porque el modelo la lee como parte del prompt
compilado aunque no soporte referencias.

**Grok (xAI) es distinto: NO acepta `sample_url` ni audio propio como referencia, solo una voz de SU
catálogo** (28 voces reales, obtenidas en vivo desde Vulcano con `/api/voices/xai` y fallback al
análisis estático si Vulcano no responde; `list_provider_voices` usa el catálogo vivo), en
`voice_ids.xai`. **Haz SIEMPRE las dos cosas para cada personaje, sea cual sea el modelo de vídeo:**
la muestra de ElevenLabs (`design_character_voice` + `choose_character_voice`, la usa Seedance) y la
voz de Grok (la usa Grok). Así se puede cambiar de modelo en cualquier momento sin rehacer voces.

Justo después de aprobar la muestra de ElevenLabs de un personaje (o del narrador):

1. `list_provider_voices` (`provider: "xai"`, `character_id`): filtra por `Character.gender`
   (ponlo siempre al crear el personaje, ver `03-personajes.md`) y ordena por cercanía a
   `voice.description` dentro de ese sexo, con descriptores (tono, ritmo, expresividad, energía) y
   preview para escuchar.
2. Elige la más parecida y dile al usuario en una frase por qué.
3. `set_character_provider_voice` (`provider: "xai"`, `voice_id`): la guarda en `voice_ids.xai`.
4. El usuario puede probar otras candidatas y cambiarla desde la ficha del personaje («Voz en Grok»,
   lista completa del catálogo rankeada con las top 3 marcadas como «Recomendada»).

El catálogo de Grok no tiene acentos regionales: su síntesis solo distingue `es-ES`/`es-MX`, así que
un acento como "gallego" o "andaluz" no se puede reproducir con Grok (sí con Seedance 2.5, que usa la
muestra real). Dilo al usuario si el acento de la ficha es importante para la serie.

Describe la voz del personaje **con las mismas palabras** en todos los clips en los que habla, igual
que su rostro o su vestuario (ver `03-personajes.md`).

## 7. `audio_mode`: cómo se resuelve la voz de cada clip

Cada clip tiene un campo `audio_mode`. **Las voces van SIEMPRE por referencia** (decisión del usuario,
27-12-2026: «no debemos usar las voces de los modelos, siempre por referencia, ya que tenemos las voces en
el personaje»). `plan_shots` pone `"references"` en todos los clips aunque pidas otra cosa, y un clip sin
modo se trata igual. Así cada personaje suena igual en todos los clips. Si alguien que habla no tiene voz,
diséñala antes de generar (`design_character_voice`; que el usuario elija la muestra).

- **`"references"`** (siempre): el backend adjunta la referencia real de voz (`sample_url` o `voice_ids`) de
  **cada** personaje que habla en ese clip —incluido el narrador, cuando es él quien narra—, siempre
  que el modelo de vídeo elegido admita referencias de voz **y** todos los que hablan tengan una voz
  utilizable para el proveedor de ese modelo.
- **`"model"`**: no se adjunta ninguna referencia de audio; el modelo inventa la voz y cambia de un clip a
  otro. **No lo uses nunca por iniciativa propia**: solo si el usuario lo pide expresamente para un clip.

Si cualquiera de esas dos condiciones falla, `generate_shot`/`generate_episode` no generan en silencio
ni deciden por su cuenta: vuelven pidiendo confirmación, con opciones como "generar describiendo la voz
con texto" (cae a `"model"` solo para esa generación), "cambiar este clip a voz por modelo"
(`audio_mode: "model"`) o cancelar para añadir antes la voz que falta. Preséntaselas siempre al
usuario tal cual: nunca decidas en su lugar generar sin la referencia.

## 8. Antes de generar un episodio

Pasa siempre `get_series_checklist` antes de pedir el coste de un episodio. El informe incluye
`planos.voz_sin_referencia`: los clips con `audio_mode: "references"` cuyos hablantes (narrador
incluido) no tienen voz utilizable para el modelo elegido, o cuyo modelo no admite referencias de voz
en absoluto.

Si esa lista no está vacía:

1. Dilo al usuario (qué clips y qué personaje les falta la voz).
2. Ofrécele elegir entre **añadir la voz que falta** a la ficha del personaje (`update_character`, con
   `sample_url` o `voice_ids`) o **cambiar esos clips a `audio_mode: "model"`** (`update_shot`).
3. Nunca generes el episodio ignorando el aviso: ni "por probar" ni asumiendo que `"model"` vale de
   todas formas sin decírselo antes.

Ver también `checklists/antes-de-generar-episodio.md`.

## 9. Idioma del diálogo

El diálogo y la narración se escriben y se generan siempre en **el idioma de la serie**
(`series.language`), que el usuario confirma de forma explícita en el paso 1 (`01-idea-y-guion.md`, con
`set_series_format_and_language`) y el paso 6 (`06-episodios.md`) solo recuerda; se puede cambiar más
tarde con `update_series`. No asumas español ni ningún otro idioma por defecto en esta fase: usa
siempre el que tenga guardado la serie. Si todavía no está fijado/confirmado, resuélvelo antes de
escribir ninguna línea.

## 10. Qué escribes tú y qué monta el compilador

Tú escribes la intención narrativa; el compilador (`src/lib/r2v/compiler.ts`) la traduce de forma
determinista al formato exacto que pide cada modelo. No invadas su terreno ni el tuyo.

**Lo que escribes tú** (en `plan_shots`/`update_shot`):

| Campo | Qué es |
|---|---|
| `description` | Solo la descripción de la escena (encuadre, quién, dónde, qué hace, luz), con `@alias` para los elementos. Nunca estilo, movimiento de cámara, diálogo ni etiquetas de modelo |
| `camera_motion` | El movimiento de cámara, en inglés, del catálogo `10b-catalogo-movimientos.md` |
| `lines` | Las intervenciones habladas (único sitio para el diálogo/voz en off) |
| `requires_lip_sync` | Si el encuadre muestra la cara con claridad |
| `audio_mode` | Omítelo: siempre `"references"` (punto 7) |
| `wardrobe` | Qué vestuario lleva cada personaje en el clip |
| `last_frame_context` | «Así termina»: cómo queda el último fotograma (ver `09-planificacion-clips.md`, relación A) |
| `timeline` | 2-4 tramos en segundos; la frase de cada personaje cae en el tramo en que escribes que habla («@x le contesta») |
| `sound` | Ambiente y efectos (sin música) |

**Lo que monta el compilador**, en este orden exacto y por secciones con título (REFERENCES, VISUAL
STYLE, CAMERA, START STATE, SCENE, TIMELINE, END STATE, DIALOGUE o VOICE-OVER, SOUND, CONSTRAINTS),
para el modelo elegido:

1. **Cabecera de identificación**: una línea por cada `@alias` que aparece por primera vez
   (`"${tag} is ${Nombre}: …"`, con lo que debe conservar de ella) y, si se adjunta una voz real
   (punto 7), la asociación voz-personaje. A un clip no se le habla de personajes que no salen en él.
2. **El estilo visual** guardado de la serie (`set_visual_style`).
3. **La cámara** (`camera_motion`), como frase propia, justo detrás del estilo: es donde el modelo la
   obedece (al final la ignora).
4. En un continue, **el estado inicial**: dónde acabó el clip anterior (su último fotograma real
   comprobado o su «así termina») y que nadie entra ni aparece dos veces; y la pose mantenida un
   segundo si el clip lleva el fotograma del anterior.
5. **El recuento**: qué personajes salen, una sola vez cada uno.
6. **Tu `description`**, con cada `@alias` sustituido por `Nombre from TAG` la primera vez que aparece
   y solo `TAG` las siguientes veces.
7. **El bloque de diálogo/voz en off**, construido a partir de `lines`. Cada réplica va atada a la cara
   (`the person from TAG`) y a la voz (`with the voice of AUDIO`) de quien la dice. Si hay varias, cada
   una lleva su turno en segundos (~2,5 palabras/s), alineado con el tramo de `timeline` en que
   escribiste que habla. Antes van tus tramos (TIMELINE) y tu «así termina» (END STATE).
8. **Una línea de idioma** (de `series.language`), el orden de los turnos y quién no habla (con la boca
   cerrada); la narración, como voz en off que nadie en pantalla vocaliza. Cierra con «No other
   speech.»
9. **SOUND**: tu `sound` y siempre «No background music.» (la música va en el montaje).
10. **CONSTRAINTS**: toma única, sin texto en pantalla, misma cara y ropa de principio a fin, y lo que
    el estilo pide evitar.

**Nunca hagas tú**:

- Escribir `Image 1`, `<IMAGE_0>`, `@Image1` ni `Audio 1`: son etiquetas internas del compilador, cada
  modelo usa una convención distinta y las asigna él, no tú.
- Poner el texto del diálogo dentro de `description`: solo va en `lines`, o quedaría duplicado.
- Describir la voz en `description` cuando `audio_mode` es `"references"`: si la referencia real se
  adjunta, no hace falta describirla con palabras; si no se puede adjuntar, el compilador ya cae a
  describirla con las palabras de la ficha (`voice.description`), tú no tienes que repetirlo.
- Restatear el idioma en `description` ("en español", "in English"…): la línea de idioma la añade el
  compilador a partir de `series.language`.
- Escribir en `description` el estilo o el movimiento de cámara: van en `set_visual_style` y
  `camera_motion`. La descripción es solo la escena que ve el usuario, con su encuadre.

**Ejemplo** — entrada tuya:

```
description: "Plano medio de conjunto: @maria, a la izquierda, observa a @max mientras enciende la lámpara de la mesa."
camera_motion: "Camera: dolly in. Movement: move the camera physically forward in a straight line toward the main subject. Speed: slow and gentle. End: stop on a stable framing."
lines: [{ kind: "dialogue", character: "Max", text: "Ya casi está." }]
requires_lip_sync: true
audio_mode: "model"   (en este ejemplo antiguo; hoy, por defecto, "references")
```

Salida compilada (modelo xAI directo, en inglés — es lo que espera el proveedor; serie con estilo
guardado «Cálido drama realista, luz de tungsteno»):

```
<IMAGE_0> is Maria. <IMAGE_1> is Max. Visual style of the whole series, mandatory in every frame:
Cálido drama realista, luz de tungsteno. Camera: dolly in. Movement: move the camera physically
forward in a straight line toward the main subject. Speed: slow and gentle. End: stop on a stable
framing. The characters in this shot are exactly 2: Maria and Max. Each of them appears only once:
never show the same person twice. Plano medio de conjunto: Maria from <IMAGE_0>, a la izquierda,
observa a Max from <IMAGE_1> mientras enciende la lámpara de la mesa. Max (the person from <IMAGE_1>) says: "Ya casi
está." Natural dialogue in Spanish from Spain. Only Max speaks in this clip. Maria does not speak at
any point and keeps their mouth closed. No other speech. Preserve each character's and location's
identity, clothing and appearance from their reference images. Do not reproduce the reference sheet
layout or its white background. Keep the series visual style above in every frame, also in shots
without characters; never switch to another look. No background music.
```

El payload exacto (prompt compilado + parámetros + referencias) que se envió o se enviaría para
cualquier clip se puede ver siempre en la sección «Debug · payload» del editor de ese clip, y por
adelantado con `dry_run` en `generate_shot`/`generate_episode` — nunca hace falta adivinarlo.

## Errores típicos

- Varios hablantes en un clip con `audio_mode: "model"`, o con alguno de ellos fuera del encuadre.
- Más hablantes por clip de las voces que admite el modelo (punto 1).
- Marcar `requires_lip_sync: true` en un plano general o de espaldas, donde no hay cara que sincronizar.
- Crear un narrador con retrato o intentar adjuntarlo como referencia visual de un clip.
- Dejar `voice.description` vacío "porque no hay audio real": siempre ayuda, incluso sin referencia.
- Poner `audio_mode: "references"` sin comprobar antes `planos.voz_sin_referencia` en la checklist.
- Generar el episodio decidiendo en silencio pasar a voz por modelo porque falta una referencia, en vez
  de preguntar al usuario.
- Recortar un parlamento para que quepa en el clip en vez de añadir otro clip.
- Escribir el diálogo en un idioma distinto al guardado en `series.language`.
- Escribir en `description` una etiqueta de modelo (`Image 1`, `<IMAGE_0>`, `@Image1`, `Audio 1`): esas
  las asigna el compilador, nunca tú.
- Poner el texto del diálogo en `description` además de en `lines` (quedaría duplicado).
- Restatear el idioma o describir la voz en `description` cuando ya lo resuelve el compilador (punto 10).
- Hablantes sin un sitio fijo en el encuadre, o dos hablantes muy parecidos en el mismo clip: el modelo
  cruza voces y bocas.
- Una réplica que da por hecho algo que no se ve («la última manzana» con un plato lleno): la
  descripción debe cuadrar con lo que se dice (`09-planificacion-clips.md`, punto 6).
