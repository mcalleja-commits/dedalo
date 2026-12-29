# Montaje y sonido (postproducción)

## Visión general

El montaje es el último paso antes de entregar el episodio. Hasta ahora, los clips se concatenaban sin más (merge simple). Con el sistema de montaje:

- **Rótulos y subtítulos** se incrustan como PNG transparentes con fundido.
- **La narración** (voz en off) va como pista TTS aparte, no dentro de los clips, y habla con la **voz que se confirmó en la ficha del narrador**: su muestra completa se clona en cada frase con XTTS-v2 vía Wiro, sin crear voces nuevas. Solo si el narrador no tiene muestra confirmada se usa su voz de catálogo de Grok.
- **El ambiente** (lluvia, viento, sala…) suena en bucle continuo por escena.
- **La música** sigue el guion: cada escena tiene su cue (calma, tensión, batalla…) del kit de la serie, con ducking bajo la voz.
- **Una sola mezcla de audio**: clips + narración + ambiente + música, con ducking (sidechaincompress) y loudnorm -14 LUFS.

**Departamento**: Montaje y sonido (fase tras el rodaje). El Director orquesta; el montador (código) ensambla; el agente de música genera los assets de audio que falten.

## El timeline de montaje

`StoryNode.montage` (tipo `EpisodeMontage`) es la línea de tiempo del episodio:

- **clips**: recortes (in/out/speed/gain_db) de cada plano. Speed 0.75-1.25; fuera de eso, se congela el último fotograma.
- **titles**: rótulos (lugar/época, título del episodio). Duración ~2.5-3.5 s.
- **subtitles**: texto de cada línea hablada en cuadro, con timing por palabras.
- **narration**: voz en off (si `narration_mode: "montage"`). Sin asset aún tras `build_montage`; el agente de música los genera con TTS.
- **ambience**: ambiente por escena (prompt → Eleven `sound_effects`), en bucle.
- **music**: tramos de música por escena (cue del kit + matiz). Sin asset tras `build_montage`; el agente de música los genera con Eleven Music.
- **mix**: ajustes (ducking, loudness_lufs, burn_subtitles).
- **output**: resultado del último render (URL, duración, modo, fecha).

## Flujo de trabajo

1. **Generar el guion estructurado** (`write_episode_script`): escenas con beats, diálogos, música y ambiente por escena. Aprobarlo.
2. **Planificar planos** (`plan_shots`) desde el guion y repasarlos con el usuario.
3. **Generar clips** (`generate_episode`): rodaje.
4. **Construir el montaje** (`build_montage`): crea el timeline por defecto desde los planos generados. Rótulos, subtítulos, narración, ambiente y música (sin assets aún).
5. **Generar assets de audio** (el agente de música): narración TTS, ambientes (sound_effects), música (Eleven Music por cue).
6. **Renderizar** (`render_montage`):
   - **Animática** (modo "animatic"): fotogramas congelados, para ver ritmo y sonido antes de rodar. Gratis (solo ffmpeg).
   - **Final** (modo "final"): con los clips reales. Gratis (solo ffmpeg).

Los assets que falten (narración/música/ambiente sin URL) se omiten sin fallar; el render avisa en warnings.

## Sincronía de voces con el audio real (QA E1, 22-12-2026)

El diálogo en cuadro lo genera el modelo de vídeo dentro de cada clip, en un momento que el plan no sabe. Por eso **el render mide el audio real de cada clip** antes de montar:

- **Subtítulos**: entran con la voz detectada en su clip y salen al acabar la frase (no duran el plano entero). Varias frases en un clip se reparten por los silencios.
- **Narración**: dura lo que dura su audio real y se coloca en el hueco libre más cercano a su sitio, **sin pisar el diálogo** y con una pausa de ~0,35 s antes y después. Si no cabe, el render lo deja anotado en `montage.output.voice_conflicts`: hay que **acortar el texto, moverla a otro plano o alargar el plano**. No la dejes pisando a un personaje.
- **Niveles**: cada pista se lleva a una sonoridad de referencia antes de su `gain_db` (diálogo de todos los clips al mismo nivel; música −8 dB y ambiente −14 dB por debajo, con ducking bajo la voz).
- **Reparto del sonido**: el CLIP lleva el diálogo y los efectos al fotograma (el compilador lo pide siempre, nunca música); el MONTAJE lleva la música, la narración y el ambiente continuo de cada escena.
- **Diseño de sonido** (`build_montage`): el ambiente de escena se pasa a un prompt en inglés solo con el fondo continuo (sin golpes ni acciones). Se cachea: al reconstruir no se vuelve a diseñar si las notas no cambian.
- **Clip sin pista de audio** (pasa con Seedance en planos sin diálogo): `build_montage` lo detecta y añade un tramo `kind:"shot_sfx"`. Si su sonido es un impacto (martillazo, portazo), se genera UN golpe corto y el render lo coloca en cada impacto detectado en el vídeo (destellos de brillo; `hits`, segundos dentro del clip). Si no, el fondo del plano. Se genera con `generate_montage_audio`.
- Los tiempos ajustados se guardan en el montaje tras cada render, y los avisos en `montage.output.warnings`: **léelos y cuéntaselos al usuario** después de cada render.

## Tools del Director

### `build_montage`

Construye el timeline de montaje por defecto desde los planos generados del episodio.

**Parámetros**:
- `node_id` (string, obligatorio): ID del nodo (episodio).
- `rebuild` (boolean, opcional): true para reconstruir desde cero (sobrescribe el existente).

**Qué hace**:
1. Lee los planos del episodio (shots) y el guion estructurado (script_doc).
2. Extrae clips (in=0, out=duración), rótulos (desde on_screen_text), subtítulos (desde DialogueLine), narración (líneas kind="narration" si narration_mode="montage"), ambientes y música por escena (desde script_doc.scenes[].ambience y .music).
3. Guarda el timeline en `StoryNode.montage`.

**Cuándo llamarlo**: tras generar los clips del episodio, antes de render_montage. Si el episodio ya tiene montaje y no se pasa `rebuild: true`, falla sin sobrescribir.

### `update_montage`

Edita elementos del montaje: recortes de clips, rótulos, subtítulos, ajustes de mezcla.

**Parámetros**:
- `node_id` (string, obligatorio): ID del nodo.
- `clips` (array, opcional): `[{ shot_id, in, out, speed, gain_db }]`. Recorta/ajusta clips.
- `titles` (array, opcional): `[{ id?, from, to, text, kind, position }]`. id ausente = crear nuevo.
- `subtitles` (array, opcional): `[{ id?, from, to, text, speaker }]`. id ausente = crear nuevo.
- `mix` (object, opcional): `{ ducking, loudness_lufs, burn_subtitles }`.
- `audio` (array, opcional): `[{ id, from?, to?, gain_db? }]`. Mueve o cambia el volumen de un tramo de narración, ambiente o música (por su id) sin tocar su audio.
- `add_sfx` (array, opcional): `[{ prompt, source_text?, start_shot_id, start_offset, end_shot_id, end_offset, gain_db? }]`. Añade un efecto de sonido anclado a planos, que puede **cruzar el corte**. `start_offset` cuenta desde el inicio de su plano y `end_offset` desde el final del suyo (0 = hasta el final; −1 = un segundo antes). Queda sin audio: luego `generate_montage_audio` (de pago, con coste) y `render_montage`. Se conserva al reconstruir el montaje mientras sigan sus planos.
- `remove_audio` (array, opcional): ids de tramos de ambiente o efecto que se quitan.

**Un sonido que sigue tras el corte** (una caja de música, una alarma, un motor, la lluvia que arrecia) no se
deja al audio de cada clip: cada uno lo genera por su cuenta, y en el siguiente puede no estar o sonar distinto.
Va en el montaje con `add_sfx`, del plano donde empieza al plano donde acaba. Caso real: E1 de «El arca de los
creadores», la cajita de música del bailarín sonaba al final del clip 3 y el 4, que la pedía, arrancaba sin ella.

**Cuándo llamarlo**: para ajustar el montaje sin reconstruirlo desde cero. Por ejemplo, recortar el inicio de un clip, cambiar la duración de un rótulo, desactivar el ducking.

### `render_montage`

Renderiza el montaje del episodio (final o animática). Solo ffmpeg local, gratis.

**Parámetros**:
- `node_id` (string, obligatorio): ID del nodo.
- `mode` (string, obligatorio): "final" (con clips reales) o "animatic" (fotogramas congelados).

**Qué hace**:
1. Lee el montage del nodo.
2. Registra un job kind="merge" con payload `{ mode }`.
3. El motor de jobs (`process-merge.ts`) ejecuta el render: recortes, overlays, mezcla de audio, loudnorm.
4. Guarda el resultado en `montage.output` y en `StoryNode.clip_video_url`.

**Cuándo llamarlo**:
- **Animática**: tras `build_montage`, para ver ritmo y sonido antes de rodar. No necesita clips generados (usa fotogramas).
- **Final**: tras generar clips y assets de audio, para el montaje definitivo.

## Música por momentos

La música NO es una pista plana para todo el episodio. Cada escena (o beat fuerte) lleva su **cue** con intención:

- **calma**: cuerdas suaves, flauta.
- **canto**: coro o voz solista sin palabras.
- **batalla**: tambores de guerra, metales, coro.
- **tensión**: cuerdas graves, percusión espaciada.
- **revelación**, **emoción**, **acción**, **misterio**, **humor**, **romance**, **rock** (series modernas), **gancho** (final).

El **kit musical de la serie** (`Series.music_spec`) define:
- **Tema principal**: melodía reconocible de la serie.
- **Leitmotivs**: motivos musicales por personaje, lugar o pueblo.
- **Cues**: paleta de música por función dramática, con instrumentación y género propios, que comparten la identidad sonora de la serie.

El silencio es un recurso: la música se apaga antes de una revelación y antes de la frase del gancho final (`SceneMusic.silence_before`).

El montador (`build_montage`) coloca cada cue en su tramo según `script_doc.scenes[].music`. El agente de música genera los assets con Eleven Music (duración exacta, tema de la serie como reference_id, edición de tramos).

## Reparto de audio decidido

**En el clip** (audio propio del vídeo generado):
- Diálogo en cuadro (personajes que se ven hablar, con labios).
- Efectos de acción (golpes, puertas, pasos sincronizados).

**En el montaje** (pista TTS/efectos/música aparte):
- Narración (voz en off, TTS).
- Ambiente continuo por escena (lluvia, viento, sala… en bucle).
- Efectos puntuales (truenos, campanas… colocados al fotograma).
- Banda sonora (música por cue, con ducking bajo la voz).

## Cortar dentro de una acción

Los planos NO tienen que cubrirse exactamente: una acción puede empezar en un clip y terminar en el siguiente. Ejemplo: plano 1 «la mano va hacia el micrófono» (termina a mitad de movimiento), corte, plano 2 «la mano lo coge» (empieza con la mano ya en movimiento, se recorta el arranque con `clip.in`). Así no se percibe como diapositivas.

## Duraciones mixtas

No todos los planos duran lo mismo. Algunos largos (10-15 s) por escena y planos cortos de 4-6 s. Una ristra de clips de 5 s se percibe como diapositivas. Una toma larga por escena de diálogo (el personaje habla, escucha y responde sin cortar).

## Animática antes de rodar

El modo "animatic" genera el vídeo con fotogramas congelados (o cartones negros si falta el fotograma), pero con el audio completo: narración, ambiente y música. Sirve para:

- Ver el ritmo del episodio antes de rodar.
- Comprobar que los diálogos/narración caben.
- Aprobar la música y el sonido sin pagar los clips (solo cuesta la música, ~0,65 USD por episodio).

## Técnica de referencia (video-motion)

El montador de Dedalo porta la técnica de `video-motion` (skill externo, templates/ficcion/build.py y overlays.cjs):

- **Recortes**: `clip_desde` (punto de entrada) y `dur` (duración usada). Si falta poco material, se ralentiza ≤25%; si falta mucho, se congela el último fotograma.
- **Overlays**: PNG transparentes con fundido (aquí con sharp + SVG; allí con Playwright). El ffmpeg local NO tiene drawtext ni libass.
- **Una sola capa de audio**: voces niveladas, efectos con adelay, ambientes en bucle (aloop), música por tramos con fundidos, sidechaincompress (ratio 2.5, attack 200 ms, release 1500 ms) y loudnorm.
- **Ducking**: la música/ambiente bajan bajo la voz. Un ducking más fuerte se oye como bombeo.

## QA del montaje (pendiente)

1. **Hoja de fotogramas** del montaje (uno cada 2-3 s), vista por quien coordina.
2. **Fotogramas a ±0,3 s de cada corte**: comprobar que la continuidad se respeta.
3. **Lectura del vídeo** con un modelo de visión (`analyze_video`): continuidad, sincronía por frase, si la voz es la misma. Contrastar con fotogramas; acierta en lo grueso y se inventa detalles.
4. **El gancho final**: la frase del gancho va sin música ni efectos encima, con uno o dos segundos de casi silencio antes, y el episodio termina como mucho un segundo después del último plano de reacción.

## Implementación técnica

- **src/lib/montage/timeline.ts**: construir el timeline por defecto (clips, rótulos, subtítulos, narración, ambiente, música).
- **src/lib/montage/overlays.ts**: generar PNG de rótulos/subtítulos con sharp desde SVG.
- **src/lib/montage/render.ts**: render con ffmpeg (recortes, concat, overlays, mezcla de audio, ducking, loudnorm).
- **src/lib/jobs/process-merge.ts**: integración con el motor de jobs (modo simple/montage/animatic).
- **src/lib/director/tool-groups/montage.ts**: tools del Director (build_montage, update_montage, render_montage).

## Restricciones del entorno

El ffmpeg local NO tiene drawtext ni libass. Los rótulos y subtítulos se generan como PNG con sharp (SVG → PNG) y se superponen con overlay + fade.

Filtros disponibles: overlay, sidechaincompress, loudnorm, amix, adelay, aloop, afade, fade, format, scale, crop, fps, setpts, tpad, atrim, aresample, aformat, apad, volume, acompressor, aecho, highpass, lowpass, alimiter.
