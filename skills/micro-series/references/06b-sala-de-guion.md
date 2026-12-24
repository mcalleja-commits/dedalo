# Sala de guion · Escritura del guion estructurado

## Objetivo

Escribir el **guion literario estructurado** del episodio (EpisodeScript): escenas con objetivo, conflicto, cambio, beats, diálogo y lo que sabe el espectador. Es la **fuente de verdad narrativa**: `plan_shots` planifica DESDE este guion y lo exige aprobado. El guion estructurado sustituye al resumen libre: ahora el episodio se escribe beat por beat ANTES de planificar los planos.

Ver docs/estudio-cinematografico.md, departamento 2 (Sala de guion).

## Cuándo se escribe

Después del paso 6 (crear el nodo con `create_episode`) y ANTES de planificar los planos (`plan_shots`). El flujo es:

1. `create_episode` — crea el nodo con code, título, resumen, cliffhanger, localización dominante.
2. `write_episode_script` — escribe el guion estructurado beat por beat.
3. `review_episode_script` — el editor a ciegas lo revisa y devuelve hallazgos.
4. Corregir hallazgos con `update_script_scene` o volver a `write_episode_script`.
5. `approve_episode_script` — aprueba el guion (solo si el editor recomienda aprobar o el usuario lo confirma).
6. `plan_shots` — planifica los planos DESDE las escenas y beats del guion aprobado.

## Qué es una escena

Una **escena** es una unidad de acción con:
- **Objetivo:** qué quiere el personaje en esta escena (no en el episodio: EN ESTA ESCENA).
- **Conflicto:** qué se lo impide.
- **Cambio:** qué ha cambiado al acabar. Si nada cambia, la escena sobra.

**Duración:** ~12-18 s por escena en micro-drama vertical (60-120 s por episodio). Un episodio de 90 s tiene ~5-7 escenas. Más escenas = ritmo más frenético; menos = tiempo para respirar.

**Localización:** cada escena tiene su localización (`location_id`) y momento del día (`time_of_day`). Si cambias de lugar o de momento, empieza una escena nueva.

**Encabezado:** estilo clásico de guion: `EXT. VALLE DE LAS CENIZAS — AMANECER`, `INT. SALÓN DEL TRONO — NOCHE`.

**Qué sabe el espectador:** antes (`audience_before`) y después (`audience_after`) de la escena. El editor a ciegas comprueba si lo que tú dices que el espectador sabe coincide con lo que el guion muestra. Si no coincide, hay hallazgo.

**Misterios intencionados:** preguntas que se dejan abiertas A PROPÓSITO (`mysteries`). No confundir con confusiones (el espectador no entiende): un misterio es una pregunta dramática deliberada que se responde más tarde.

## Qué es un beat

Un **beat** es la unidad mínima de acción: una pieza de ~2-6 s que cuenta algo visible. El espectador lo ve y lo entiende sin leer nada. Escribe entre 2 y 5 beats por escena.

| Campo | Qué poner |
|---|---|
| **id** | Se autogenera (S1.B1, S1.B2…); puedes ponerlo tú si quieres controlar el id. |
| **action** | Qué pasa, en presente y visible: lo que la cámara puede ver. «Aeron alza el martillo y grita su grito de guerra». NO: «Aeron recuerda la batalla» (eso no se ve). |
| **dialogue** | Frases del beat, en orden. Cada frase con `speaker` (alias del personaje o "narrador"), `text`, `delivery` (cómo lo dice) y `on_screen` (true = con labios; false = voz en off, va en el montaje). |
| **seconds** | Segundos estimados del beat. La suma de los beats de una escena debe cuadrar con `duration_seconds` de la escena. |
| **purpose** | Qué debe entender el espectador con este beat (por qué está aquí). Ayuda al editor a detectar beats que no aportan. |

**Diálogo:**
- **on_screen: true** → se ve a quien habla, con labios. Va en el clip como diálogo.
- **on_screen: false** → voz en off (narración). Va en el MONTAJE como pista TTS aparte, no en el clip.
- **voice_fx** (opcional) → la frase se oye por radio, teléfono, walkie, megáfono, interfono o a través
  de una pared (`radio` | `phone` | `walkie` | `megaphone` | `intercom` | `muffled`). Solo en esas frases:
  la voz del personaje sigue siendo la suya y limpia. Ver `14-dialogo-y-voz.md` §5b.

El narrador (`speaker: "narrador"`) siempre tiene `on_screen: false`.

Presupuesto de palabras:
- Diálogo (on_screen): ~2,5 palabras/s.
- Voz en off: ~2 palabras/s.

Un beat de 4 s admite ~10 palabras de diálogo o ~8 de narración.

## Música y ambiente

Cada escena lleva su **música** (`music`) y su **ambiente** (`ambience`):

**Música** — el montador elige el cue del kit de la serie (`Series.music_spec`) según la función dramática:
- `function`: calma, batalla, tension, revelacion, emocion, accion, misterio, humor, romance, rock, gancho… (abierta: la serie puede añadir las suyas).
- `mood`: matiz de esta escena («tensión que crece hasta el golpe final»).
- `intensity`: 1 (muy suave) a 5 (máxima tensión/épica).
- `silence_before`: true para silencio antes de una revelación o de la frase gancho final.
- `leitmotif_ids`: leitmotivs que deben sonar (Leitmotif.id del kit).
- `cue_id`: opcional, si quieres forzar un cue concreto del kit; si no, el montador lo elige por `function`.

**Ambiente** — SOLO el fondo continuo del lugar, en bucle: «brasas crepitando, el fuelle, viento en el portón», «lluvia en el tejado, una radio lejana». **Nunca acciones** (martillazos, pasos, portazos, una campanada): esas van en el `sound` del plano y las genera el clip al fotograma. Lo genera el montador con `sound_effects` y un diseñador de sonido lo pasa a inglés y le quita lo que no sea fondo.

## Continuidad

Estados de personajes/objetos al empezar (`states_start`) y al acabar (`states_end`) la escena:
- `ref`: @alias del personaje, objeto o lugar.
- `kind`: "character" | "prop" | "location".
- `state`: estado visible: «corona en la cabeza», «espada envainada», «capa rota», «petrificado hasta la cintura».
- `look` (solo personajes): vestuario (`Character.wardrobe_variants[].name` o "default").

El primer plano de cada escena hereda `states_start` como `Shot.continuity_states` para que el compilador sepa qué estado adjuntar.

## Rótulo

Si la escena empieza en un lugar/época nuevos, escribe un **rótulo** (`on_screen_text`): «AÑO 1000 · AURELHEIM, VALDORIA». Se incrusta en el montaje del episodio, NO en el vídeo del clip. El primer plano de la escena lo hereda en `Shot.on_screen_text`.

## Validación

`write_episode_script` valida y normaliza el guion:
- **Ids estables:** S1, S2…; S1.B1, S1.B2… (si faltan, se autogeneran).
- **Duraciones cuadradas:** la suma de las escenas debe estar ±10 % de `target_duration_seconds`.
- **Escenas con objetivo, conflicto y cambio no vacíos.**
- **Protagonista aparece en los primeros ~15 % del episodio** (salvo justificación).
- **Aliases de personajes existentes** (si un alias no existe, warning).
- **location_id válido** (si no existe, warning).

Si hay errores bloqueantes, el guion no se guarda. Los warnings se informan pero no bloquean.

## Ejemplo corto

Episodio E1 de «Los Siete Reinos del Ocaso», escena de apertura (20 s):

```json
{
  "logline": "Siete reyes llevan sus coronas al Umbral para encerrar al dios del Ocaso; mil años después, las coronas empiezan a brillar.",
  "hook": "Siete ejércitos marchan hacia una meseta de obsidiana bajo un cielo violeta con un dragón al fondo.",
  "protagonist_goal": "Kael debe descubrir por qué su medallón se ha encendido.",
  "scenes": [
    {
      "id": "S1",
      "heading": "EXT. VALLE DE LAS CENIZAS — CREPÚSCULO DE TORMENTA",
      "location_id": "loc_valle",
      "time_of_day": "crepúsculo",
      "character_ids": ["char_aeron", "char_vaeroth"],
      "objective": "Llegar al Umbral para el ritual.",
      "conflict": "El camino es hostil y el dios aún no está contenido.",
      "change": "Han llegado al Umbral.",
      "audience_before": "No sabe nada de esta historia.",
      "audience_after": "Sabe que siete pueblos se aliaron para encerrar algo, que hay un dragón y que la batalla fue épica.",
      "mysteries": ["¿Qué van a encerrar?", "¿Qué es el Umbral?"],
      "beats": [
        {
          "id": "S1.B1",
          "action": "Plano general aéreo: siete columnas de ejércitos avanzan hacia la meseta de obsidiana; el dragón Vaeroth cruza el cielo.",
          "dialogue": [
            {
              "speaker": "narrador",
              "text": "Hace mil años, siete pueblos olvidaron sus diferencias. Eso dicen las crónicas, al menos.",
              "on_screen": false
            }
          ],
          "seconds": 8,
          "purpose": "Situar época, escala épica y gancho visual."
        },
        {
          "id": "S1.B2",
          "action": "Aeron corre al frente de los soldados con el martillo en alto; golpea a una figura espectral que se deshace en ceniza.",
          "dialogue": [
            {
              "speaker": "aeron",
              "text": "¡Por Eryndor!",
              "delivery": "gritando",
              "on_screen": true
            }
          ],
          "seconds": 12,
          "purpose": "Presentar al protagonista (Aeron) en acción y el estilo de la batalla."
        }
      ],
      "duration_seconds": 20,
      "on_screen_text": "AÑO 0 DEL PACTO · VALLE DE LAS CENIZAS",
      "ambience": "Viento seco, truenos lejanos, miles de pasos metálicos sobre la ceniza.",
      "music": {
        "function": "batalla",
        "mood": "Épica creciente con el dragón",
        "intensity": 4
      },
      "states_start": [
        { "ref": "aeron", "kind": "character", "state": "armadura dorada mate limpia, capa granate, corona puesta", "look": "default" }
      ],
      "states_end": [
        { "ref": "aeron", "kind": "character", "state": "armadura dorada mate con polvo de ceniza, capa granate, corona puesta", "look": "default" }
      ]
    }
  ],
  "ending_hook": "Kael mira el medallón que brilla en ámbar mientras su madre petrificada lo observa desde el umbral.",
  "target_duration_seconds": 90
}
```

## Errores típicos

- Beats que no se ven: «Aeron recuerda la batalla» (¿cómo se ve eso?).
- Escenas sin cambio: si al acabar nada ha cambiado, la escena sobra.
- Diálogo que no cabe: un beat de 3 s con 15 palabras no cabe (presupuesto: ~7-8 palabras).
- Protagonista que tarda: si aparece después del 15 % del episodio, el espectador no ancla.
- Mitología excesiva: cada concepto nuevo (el Umbral, el Pacto, el dios del Ocaso) cuesta atención; dosifícalo.
- Confusiones sin resolver: el espectador se pregunta «¿quién es este?» y nadie lo nombra hasta 30 s después.

## Siguiente paso

Tras escribir el guion, llama a `review_episode_script` para que el editor a ciegas lo revise. Corrige los hallazgos y, cuando el editor recomiende aprobar, llama a `approve_episode_script`. Solo entonces `plan_shots` podrá planificar los planos.

**No re-revises por notas menores.** Si el editor ya recomienda aprobar (sin blockers), aplica las notas que merezcan la pena y llama directamente a `approve_episode_script`: no vuelvas a pasar el guion por `review_episode_script`. El editor lee a ciegas y en cada pasada encuentra algún detalle nuevo; revisar tras cada retoque menor es un bucle que tiene al usuario esperando. Solo se vuelve a revisar después de arreglar **blockers** (veredicto `revise`).
