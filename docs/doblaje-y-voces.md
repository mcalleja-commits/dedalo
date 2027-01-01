# Voces en el montaje, subtítulos exactos y doblaje

Plan acordado el 24-12-2026. Objetivo: que cada frase hablada del episodio (diálogo en cuadro, voz fuera de
cuadro, radio o interfono, narración en off) sea **un fichero de audio con su duración conocida, colocado
en un segundo concreto del montaje**. Es lo que hace el skill video-motion. De ahí salen dos cosas:

1. **Subtítulos exactos** en la versión original y en cada doblaje: el subtítulo dura lo que dura su audio.
2. **Doblaje sin volver a rodar**: los clips se generan una sola vez. Para otro idioma se cambian los
   ficheros de voz y el texto de subtítulos y rótulos. El vídeo, los efectos, el ambiente y la música
   siguen siendo los mismos.

## Principio

El clip se sigue generando con la voz del modelo, porque es la única forma de que los labios cuadren. Al
recibirlo, su audio se separa en dos pistas:

| Pista | Qué lleva | Para qué |
|---|---|---|
| **Voz** | Solo las voces del clip | Se corta en una **toma de voz** por frase (versión original) |
| **Fondo** | Efectos y ambiente propios del clip (la caja de música, el zumbido del guante…) | Va en el montaje de **todas** las versiones |

El montaje de cualquier versión mezcla lo mismo:
- el vídeo de los clips;
- el fondo de cada clip;
- las tomas de voz del idioma;
- la narración del idioma;
- los ambientes;
- la música.

**Cambio decidido tras la prueba (24-12-2026): el original suena con el audio del clip TAL CUAL** (voz,
golpes y todo). La voz aislada solo sirve para MEDIR dónde empieza y acaba cada frase; de ahí salen los
subtítulos exactos y la pista «Voces» del montaje (bloques visibles que no suenan, porque la voz ya está en
el clip). En un doblaje, esa pista lleva la voz del personaje en el otro idioma (ElevenLabs Voice Clone v4 por Wiro desde su muestra;
nunca se crean voces en ElevenLabs) y sí suena, sobre el fondo sin voz, colocada donde estaba la original.

## Piezas

### 1. Separación de voz y fondo (una vez por clip; vale para todos los idiomas)
- Audio del clip → `elevenlabs/audio-isolation` (Wiro, por Vulcano) → pista de **voz**.
- **Fondo** = audio original − voz. Se resta con las dos pistas alineadas y al mismo nivel, y se mide
  cuánta voz queda en el fondo. Si queda demasiada, ese clip se marca y se usan otros recursos:
  - durante cada frase, el fondo se atenúa, y los ambientes y la música del montaje lo tapan;
  - si el clip es de efectos importantes, `shot_sfx`.
- Se guarda en el plano: `shot.audio_stems = { clip_url, voice_url, background_url, voice_residual_db }`.
  Si el clip se regenera, esta separación deja de valer.

### 2. Tomas de voz de la versión original
- La pista de voz se transcribe con **marcas de tiempo por palabra** (STT de Wiro: ElevenLabs Scribe o
  Whisper large-v3).
- Las palabras oídas se alinean con las del guion (el LCS de `alignLinesToWords`) → inicio y fin exactos de
  cada frase.
- Cada frase se corta en un fichero, que es la toma original:
  `line.takes[idioma] = { audio_url, shot_id, offset, duration, source: "clip" }`.
- La narración en off ya es un fichero de voz clonada: es su toma (`source: "tts"`).
- Si una frase no se oye (MATER bajita), queda marcada con un aviso y su subtítulo se estima, como hoy.

### 3. Montaje por idioma
- `render(lang)`. Lleva fondo + tomas cuando el clip tiene la separación hecha. Si no la tiene, se monta
  como hoy (audio entero del clip y subtítulos medidos).
- Subtítulos desde las tomas, con las reglas de video-motion:
  - **tiempo**: de `offset` a `offset + duración + 0,35 s`, con lectura mínima de palabras × 0,4 s + 1 s
    (mínimo 2 s), sin pisar el siguiente;
  - **forma**: una tarjeta por frase, ≤ 38 caracteres por renglón y 2 renglones como máximo.
- Rótulos y títulos traducidos.
- Salida por idioma: `montage.outputs[idioma]`. El original sigue en `montage.output`.

### 4. Doblaje (desde la serie: «Doblajes» → «Añadir idioma»)
1. **Traducción** de cada frase con el LLM:
   - ajustada a la duración de la original (sílabas parecidas), con el contexto de la escena y de
     quién habla;
   - nombres propios intactos;
   - se puede revisar y editar por idioma antes de generar las voces.
2. **Voz** de cada frase con ElevenLabs Voice Clone v4 (por Wiro) desde la muestra del personaje, en el idioma de destino. El efecto
   de la frase (radio, interfono…) lo pone el render, como hoy.
3. **Encaje**: la toma doblada empieza donde la original.
   - Si dura más, se acelera hasta 1,15×.
   - Si aun así no cabe, empieza antes o se avisa para acortar la traducción.
   - Se avisa de los solapes.
4. **QA**:
   - se transcribe la toma doblada para comprobar que dice el texto;
   - se compara el tono con la muestra del personaje (como `voice_mismatch`);
   - se comprueba la duración.
5. **Render** de cada episodio en ese idioma.
6. **Reproductor**: selector de idioma (voz y subtítulos).
7. **Mejora futura (no se hace ahora)**: lipsync (`pruna/p-video-2-pro-lipsync`) solo en los primeros
   planos y solo en los segundos con habla, si hiciera falta.

## Modelo multidioma (JSON y MySQL, migración 0020)

Una serie puede estar en varios idiomas. Cada idioma es una entidad propia, el original incluido:

| Qué | Dónde (idioma original) | Dónde (otro idioma) |
|---|---|---|
| **Índice de idiomas**: cuáles tiene la serie, cuál es el original, cuáles están publicados | `dedalo_series_languages` (`role: "original"`; en series antiguas sin fila, `series.language`) | `dedalo_series_languages` (`role: "dub"`: estado del doblaje, error, coste) |
| Ficha: título, logline, sinopsis, género | `dedalo_series` | `dedalo_translations` (`entity: "series"`) |
| Temporada/acto: título, logline | `dedalo_seasons` | `dedalo_translations` (`entity: "season"`) |
| Episodio: título, resumen, pregunta de la decisión, nombre del final | `dedalo_nodes` | `dedalo_translations` (`entity: "episode"`) |
| Opción de un film interactivo | `dedalo_choices.label` | `dedalo_translations` (`entity: "choice"`, `field: "label"`) |
| Portada (con el título dibujado) | `dedalo_series.cover_url` | `dedalo_series_languages.cover_url` (la original editada: solo cambia el rótulo; `cover_source_url` = la original de la que sale) |
| Frases dichas (texto y toma de voz) | `dedalo_lines.text` + el audio del clip | `dedalo_lines.translations[lang]` |
| Rótulos del vídeo | `montage.titles` | `montage.title_translations[lang]` |
| Vídeo montado y sus subtítulos | `node.clip_video_url` + `montage.subtitles` | `montage.outputs[lang]` |
| Voz y fondo separados del clip (vale para todos los idiomas) | `dedalo_shots.audio_stems` | — |

- Cada `Translation` guarda `source_text` (el original del que sale): si el original cambia, la traducción
  queda **vieja** y la siguiente pasada de `create_dub` la rehace. Las corregidas a mano (`edited`) no se
  retraducen nunca.
- `lib/i18n/localize.ts` (`localizeSeries(graph, lang)`) lo junta todo para un idioma. Lo que no está en ese
  idioma sale en el original y se apunta en `missing`, para no mezclar idiomas sin saberlo.
- **Subtítulos como pistas, no dibujados** (24-12-2026). El vídeo maestro de cada idioma va limpio
  (`mix.burn_subtitles` solo se activa a mano para redes) y los subtítulos se eligen al ver
  (`lib/i18n/subtitles.ts`):
  - Los tiempos son los del vídeo que se ve: el original, medido en su voz aislada; el doblaje, en sus tomas.
  - El texto, frase a frase, va en el idioma pedido. Si no hay doblaje montado, se ve el original con los
    subtítulos en el idioma del espectador.
  - Pista WebVTT: `GET /api/series/<id>/episodes/<nodeId>/subtitles?video=<idioma del audio>&lang=<idioma del texto>`.
- **URL por idioma**: el enlace para compartir es `…/share/<id>/<token>/<locale>/index.html`.
  - `locale` = `localeSegment`: «fr», o «pt-br» si la serie tiene dos portugueses.
  - La raíz elige el idioma del navegador.
- API para el portal:
  - `GET /api/catalog?lang=fr-FR`: series publicadas en ese idioma (`all=1`: también las no publicadas).
  - `GET /api/series/<id>/catalog?lang=fr-FR`: la serie entera en ese idioma.
- Herramientas:
  - `create_dub`: traduce frases, rótulos y ficha.
  - `update_dub_text`: corrige un texto de la ficha.
  - `generate_dub_cover` 💰: portada del idioma.
  - `set_language_published`: publica o retira un idioma.

## Coste orientativo por episodio de 19 frases (~150 s)

| Paso | Coste |
|---|---|
| Separación de voz | Por medir en la prueba (céntimos por clip) |
| STT con tiempos por palabra | < 0,05 $ |
| Traducción con el LLM | ~0,05 $ por idioma |
| ElevenLabs Voice Clone v4 | ~0,005 $ por frase → ~0,10 $ por idioma |
| Render | Gratis |

## Fases
- **F0 · Prueba de viabilidad (de pago, < 0,50 $)** en 3 clips de E1 (el 7, con caja de música y voces de
  Bibo y Elian; el 13; y el 2, con MATER por interfono):
  - separación y calidad del fondo restado;
  - STT con palabras;
  - 2 frases dobladas al francés con XTTS-v2.

  Sin F0 no se construye F1: si el fondo restado no vale, cambia el diseño.
- **F1 · Original con tomas de voz y subtítulos exactos**: separación y tomas al terminar cada clip, y el
  render usando las tomas.
- **F2 · Doblaje**: traducción, voces, encaje, QA y render por idioma.
- **F3 · Interfaz**:
  - panel «Doblajes» de la serie, con progreso y coste;
  - revisión del guion por idioma;
  - selector de idioma en el reproductor y en el montaje.
- **F4 · Pulido**: lipsync opcional y avisos en el Director.

## Lo aprendido en la prueba F0 (24-12-2026)
- **Separación:** el aislador funciona desde Dedalo y cuesta 0,02 $ por clip. La resta de onda no sirve;
  la espectral sí, con máscara ensanchada, puerta selectiva y relleno con el tono de sala
  (`src/lib/audio/separate.ts`). Con eso el usuario ya no oye la voz en el fondo, y cada clip se procesa
  en menos de 1 s.
- **Efectos bajo la voz** (`underVoiceEvents`): cuenta como golpe lo que deja la máscara cuando suena tan
  fuerte como la voz y sube de golpe. El doblaje lo repone con `MontageAmbience.dub_only` (impacto de
  ElevenLabs en cada golpe).
- **XTTS-v2 (histórico; descartado el 01-01-2027 por lento y con acento inglés, hoy ElevenLabs Voice Clone v4):**
  - con textos muy cortos alucina (repite la frase, mete ruido, añade 15-25 s de relleno), y puede
    comerse la segunda oración;
  - regla: la frase entera en una sola llamada, con comas en vez de puntos entre trozos cortos;
  - después: recortar silencios, comprimir las pausas internas a 0,3 s, transcribir para comprobar el
    texto y reintentar.
- **STT de ElevenLabs por Wiro:** solo da texto, sin tiempos por palabra. No hace falta: las ventanas de
  habla de la voz aislada más la alineación por texto (`alignLinesToWords`) bastan.

## Reparto del desarrollo y contratos

| Bloque | Responsable | Ficheros |
|---|---|---|
| Tipos | Hecho | `src/lib/types.ts`: `SeriesDub`, `AudioStems`, `LineTiming`, `LineTranslation`, `Shot.audio_stems`, `DialogueLine.timing/translations`, `MontageSubtitle.voice_from/voice_to`, `MontageAmbience.dub_only`, `EpisodeMontage.outputs/title_translations`, `ProductionSettings.voice_stems` |
| A · Separación y render | Hilo principal | `src/lib/audio/*`, `src/lib/montage/render.ts`, `voice-sync.ts`, `src/lib/jobs/process-merge.ts` |
| B · Doblaje (datos, traducción, voces, herramientas) | Agente | `src/lib/dub/*`, `src/lib/jobs/targets.ts` (caso `line_dub`), `src/lib/director/tool-groups/dub.ts` (+ registro), `db/migrations/0020_*.sql`, `src/lib/repo/mysql.ts`, tests `scripts/r2v-tests/dub-*.test.ts`, `skills/micro-series/references/tools.md` |
| C · Interfaz | Agente | `src/components/studio/**`, `src/app/**` |

**Contratos:**
- **Separación** (A). Al montar, cada plano con diálogo tiene `shot.audio_stems` para su clip actual, con:
  - `voice_url` y `speech`;
  - `background_url` y `under_voice_events`.

  Se activa por defecto; `production_settings.voice_stems: "off"` lo apaga.
- **Render del doblaje** (A). Un job de merge con `payload: { mode: "final", lang: "fr-FR" }` lee:
  - de cada frase, `line.translations[lang].audio_url/duration`;
  - los rótulos, de `montage.title_translations[lang]`;
  - los efectos `dub_only` del montaje.

  Guarda en `montage.outputs[lang]` la URL, la duración y los subtítulos de ese idioma. Sin `lang`, el
  original de siempre en `montage.output`, que ignora los efectos `dub_only`.
- **Subtítulos** (A). Cada subtítulo guarda `voice_from/voice_to`, el tramo exacto de su voz en el
  episodio. El doblaje coloca cada toma en el `voice_from` de su frase original.
- **Voces del doblaje** (B).
  - Job `kind: "narration"`, `provider: "wiroai"`, `model: "voice_clone_tts"`,
    `target: { entity: "line_dub", id: <line_id>, slot: <lang> }`.
  - Payload: `{ prompt, reference_audio_urls: [muestra del personaje], language_code: lang }`.
  - Al terminar: recortar, comprimir pausas, transcribir para comprobar el texto, reintentar una vez si
    no coincide, y guardar en `line.translations[lang]`.
- **Herramientas** (B):
  - `create_dub {language}` traduce todos los episodios;
  - `update_dub_line {line_id, language, text}`;
  - `generate_dub_voices {language, node_id?, dry_run, user_confirmed_cost}`;
  - `prepare_dub_sfx {node_id, language}` crea los efectos `dub_only` desde `under_voice_events`;
  - `assemble_episode {node_id, language?}`.

  La interfaz las llama por `POST /api/series/<id>/tools/<nombre>`.
