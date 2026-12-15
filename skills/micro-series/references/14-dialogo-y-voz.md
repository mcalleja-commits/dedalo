# Diálogo y voz

Léela junto con `09-planificacion-clips.md` (punto 3, que aquí se desarrolla) antes de escribir el
habla de un clip, y junto con `03-personajes.md` antes de dar de alta la voz de un personaje o el
narrador.

## Objetivo

Que cada clip con habla suene como **una sola persona hablando**, con lip-sync solo donde toca, y que
la serie sepa resolver esa voz con el modelo elegido: generándola desde el texto o, cuando se puede,
con la voz real del personaje.

## 1. Un hablante por clip

Un clip tiene como máximo **un personaje hablando** (ver `09-planificacion-clips.md`, punto 3): el
modelo de vídeo solo sincroniza labios de una cara a la vez, y dos voces en el mismo clip salen
desincronizadas o mezcladas. Si una escena tiene una conversación, se rueda en plano/contraplano: un
clip por réplica.

La voz en off (narración) es la excepción: puede sonar sobre cualquier plano, hable o no alguien en
pantalla, porque no necesita sincronizarse con ninguna boca.

## 2. Las líneas del clip (`lines`)

Cada intervención hablada de un clip se anota en `lines` (en `plan_shots` y `update_shot`), en el
orden en que se oye. Cada línea tiene:

| Campo | Qué poner |
|---|---|
| `kind` | `"dialogue"` si se ve hablar a un personaje en pantalla, `"narration"` si es voz en off |
| `character` | Nombre exacto del personaje que habla. Vacío en `narration` sin voz atribuida (narrador genérico) |
| `text` | El texto exacto que se oye, en `series.language` (ver punto 9) |

El habla va **solo** aquí, nunca también en el texto de `description` (punto 6 de
`09-planificacion-clips.md`): `description` es acción, encuadre y luz; `lines` es la única fuente del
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

Con esto, un clip de 8 s admite ≈20 palabras de diálogo o ≈16 de voz en off. Si un parlamento no cabe,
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

## 5. El narrador es un personaje

En Dedalo no existe una "voz de serie" aparte: la voz en off, si la serie la usa, es un `Character`
más, con `kind: "narrator"` (por ejemplo, con `alias: "narrador"`). Créalo igual que a cualquier
personaje la primera vez que la historia necesite voz en off, con `create_character`.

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

Cada clip tiene un campo `audio_mode` (por defecto `"model"`):

- **`"model"`** (por defecto): no se adjunta ninguna referencia de audio. El modelo genera su propia
  voz, música y ambiente a partir del texto: el prompt compilado describe la voz de cada personaje que
  habla con las palabras de su ficha (`voice.description`). Úsalo salvo que tengas un motivo concreto
  para lo contrario.
- **`"references"`**: el backend adjunta la referencia real de voz (`sample_url` o `voice_ids`) de
  **cada** personaje que habla en ese clip —incluido el narrador, cuando es él quien narra—, siempre
  que el modelo de vídeo elegido admita referencias de voz **y** todos los que hablan tengan una voz
  utilizable para el proveedor de ese modelo.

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
| `description` | Acción, encuadre y luz, con `@alias` para los elementos. Nunca diálogo, nunca una etiqueta de modelo |
| `camera_motion` | El movimiento de cámara |
| `lines` | Las intervenciones habladas (único sitio para el diálogo/voz en off) |
| `requires_lip_sync` | Si el encuadre muestra la cara con claridad |
| `audio_mode` | `"model"` o `"references"` (punto 7) |
| `wardrobe` | Qué vestuario lleva cada personaje en el clip |

**Lo que monta el compilador**, en este orden exacto, para el modelo elegido:

1. **Cabecera de identificación**: una línea por cada `@alias` que aparece por primera vez
   (`"${tag} is ${Nombre}"`) y, si se adjunta una voz real (punto 7), la asociación voz-personaje.
2. **Tu `description`**, con cada `@alias` sustituido por `Nombre from TAG` la primera vez que aparece
   y solo `TAG` las siguientes veces.
3. **La cámara** (`camera_motion`), como frase propia, después de la descripción.
4. **El bloque de diálogo/voz en off**, construido a partir de `lines`.
5. **Una línea de idioma** (de `series.language`) y la restricción de audio ("No other speech or
   music.") cuando hay `lines`.
6. **El pie de consistencia** (identidad, vestuario, no reproducir la hoja de referencia).

**Nunca hagas tú**:

- Escribir `Image 1`, `<IMAGE_0>`, `@Image1` ni `Audio 1`: son etiquetas internas del compilador, cada
  modelo usa una convención distinta y las asigna él, no tú.
- Poner el texto del diálogo dentro de `description`: solo va en `lines`, o quedaría duplicado.
- Describir la voz en `description` cuando `audio_mode` es `"references"`: si la referencia real se
  adjunta, no hace falta describirla con palabras; si no se puede adjuntar, el compilador ya cae a
  describirla con las palabras de la ficha (`voice.description`), tú no tienes que repetirlo.
- Restatear el idioma en `description` ("en español", "in English"…): la línea de idioma la añade el
  compilador a partir de `series.language`.

**Ejemplo** — entrada tuya:

```
description: "@maria observa a @max mientras enciende la lámpara."
camera_motion: "Lento acercamiento."
lines: [{ kind: "dialogue", character: "Max", text: "Ya casi está." }]
requires_lip_sync: true
audio_mode: "model"
```

Salida compilada (modelo xAI directo, en inglés — es lo que espera el proveedor):

```
<IMAGE_0> is Maria. <IMAGE_1> is Max. Maria from <IMAGE_0> watches Max from <IMAGE_1> as he turns on
the lamp. Slow push-in. Max says: "Ya casi está." Natural dialogue in Spanish from Spain. No other
speech or music. Preserve each character's identity, clothing and appearance from their reference
images. Do not reproduce the reference sheet layout or its white background.
```

El payload exacto (prompt compilado + parámetros + referencias) que se envió o se enviaría para
cualquier clip se puede ver siempre en la sección «Debug · payload» del editor de ese clip, y por
adelantado con `dry_run` en `generate_shot`/`generate_episode` — nunca hace falta adivinarlo.

## Errores típicos

- Dos personajes hablando en el mismo clip.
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
