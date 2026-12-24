# Música y sonido del episodio

## Reparto del audio

- **En el clip** (R2V): solo el diálogo en cuadro (labios) y los efectos de acción visibles en pantalla.
- **En el montaje** (postproducción):
  - Narración (TTS con la voz del narrador, `Character` con `kind:"narrator"`).
  - Ambiente continuo por escena (efectos de sonido en bucle, ≤30 s).
  - Banda sonora: una pista de música por episodio con ducking bajo la voz.

## Kit musical de la serie

La música sigue al guion. No es "un tema con variantes de intensidad": es una **paleta de cues CON INSTRUMENTACIÓN Y GÉNERO PROPIOS** por función dramática que comparten una identidad sonora.

### Componentes del kit

1. **Identidad sonora**: género musical, época, orquestación base (1-2 frases). Ejemplo: "Épica fantástica medieval: orquesta sinfónica con coro, tambores de guerra, cuerdas y vientos de madera".

2. **Tema principal**: melodía reconocible que identifica la serie (carácter, intervalo, forma) e instrumentación. Se puede usar como `reference_id` en Eleven Music para que todos los episodios suenen a la misma serie.
   - **Tiene que ser MELÓDICO: una melodía que se pueda tararear**, no una atmósfera. Un instrumento solista
     (piano, violín, trompa, voz, guitarra, sintetizador lead…) la canta desde los primeros segundos, clara y
     al frente; se repite al menos una vez y se desarrolla (sube de registro, entra la orquesta). Pads, drones,
     pulsos y percusión van DEBAJO, como acompañamiento.
   - Describe la melodía en concreto: instrumento que la lleva, cuántas notas tiene el motivo, si sube o baja,
     intervalo clave, ritmo y tonalidad o modo (p. ej. «lead piano states a 6-note rising motif in D minor, a
     leap of a sixth, then repeats it an octave higher with strings»).
   - Evita que la descripción la dominen palabras de atmósfera («contención», «suspensión», «zumbido», «pulso
     que crece», «ambient», «drone»): el generador se queda con la textura y se olvida de la melodía (le pasó
     a «La promesa», 24-12-2026: solo sonaba un pulso de sintetizador creciendo). Si la serie es contenida,
     la melodía puede ser sencilla y suave, pero tiene que estar.

3. **Leitmotivs**: motivos musicales asociados a personajes principales, pueblos, lugares o ideas. Cada uno con:
   - `owner`: { kind: "character" | "location" | "people" | "idea", name: "nombre" }
   - `label`: nombre del leitmotiv (p. ej. "Tema de Aeron", "Motivo del destino")
   - `description`: cómo suena (melodía, intervalo, carácter) EN INGLÉS
   - `instruments`: instrumentación EN INGLÉS

4. **Cues (paleta por función dramática)**:
   - `function`: "calma" | "canto" | "batalla" | "tension" | "revelacion" | "emocion" | "accion" | "misterio" | "humor" | "romance" | "gancho" | "rock" (si aplica)
   - `label`: nombre del cue (p. ej. "Calma en el valle", "Tambores de guerra")
   - `prompt`: prompt EN INGLÉS para Eleven Music (estilo, instrumentos, tempo, carácter). **SIN nombres de obras, bandas sonoras ni compositores reales**.
   - `instruments`: instrumentación EN INGLÉS
   - `tempo_bpm`: tempo en bpm (40-220), si es relevante
   - `intensity`: 1 (muy suave) a 5 (máxima tensión/épica)
   - `leitmotif_ids`: IDs de los leitmotivs que suenan en este cue (opcional)

### Funciones dramáticas típicas

- **calma**: cuerdas suaves, arpa, flauta, piano (escenas tranquilas, conversación, descanso).
- **canto**: coro o voz solista sin palabras (momentos rituales, épicos o místicos).
- **batalla**: tambores de guerra, metales, coro, máxima tensión (combate, enfrentamiento).
- **tension**: cuerdas graves, percusión espaciada, sintetizadores (amenaza, peligro inminente).
- **revelacion**: pausa dramática, luego cuerdas y vientos (descubrimiento, giro narrativo).
- **emocion**: piano y cuerdas, melodías líricas (momentos íntimos, pérdida, victoria).
- **accion**: tempo rápido, percusión, guitarras eléctricas (persecución, acción moderna).
- **misterio**: sintetizadores, cuerdas tensas, atmósfera oscura.
- **humor**: instrumentos ligeros, pizzicato, ritmo juguetón.
- **romance**: cuerdas suaves, piano, guitarra acústica.
- **gancho**: breve y memorable, deja al espectador enganchado.
- **rock**: guitarras eléctricas, baterías (superhéroes, acción moderna).

### Ejemplos de instrumentación por género

#### Épica fantástica (Los Siete Reinos del Ocaso)
- **calma**: cuerdas suaves, flauta, arpa
- **canto**: coro o voz solista sin palabras
- **batalla**: tambores de guerra, metales, coro, máxima tensión
- **tension**: cuerdas graves, percusión espaciada
- **revelacion**: pausa dramática, luego cuerdas y vientos
- **emocion**: piano y cuerdas

#### Acción moderna / superhéroes
- **accion/rock**: guitarras eléctricas, baterías, sintetizadores
- **batalla**: percusión potente, guitarras distorsionadas, metales
- **emocion**: piano, cuerdas (momentos íntimos)
- **gancho**: riff memorable de guitarra eléctrica

#### Drama íntimo
- **calma/emocion**: piano, cuerdas, guitarra acústica
- **tension**: cuerdas tensas, piano minimalista
- **revelacion**: silencio, luego piano y cuerdas

#### Misterio / thriller
- **misterio**: sintetizadores, cuerdas tensas, percusión minimalista
- **tension**: drones oscuros, efectos electrónicos
- **revelacion**: impacto orquestal

## Prohibido: nombres reales

**NUNCA** nombres de obras, bandas sonoras o compositores reales:
- ❌ Harry Potter, Star Wars, Game of Thrones, El Señor de los Anillos
- ❌ John Williams, Hans Zimmer, Howard Shore, Ennio Morricone
- ❌ "como en X" o "al estilo de X" citando obras reales

✅ Música original con prompts de estilo e instrumentos.

## Elección del cue por escena

El guionista fija `ScriptScene.music`:
- `function`: función dramática del cue
- `mood`: matiz de esta escena ("tensión que crece hasta el golpe final")
- `intensity`: 1 (muy suave) a 5 (máxima tensión/épica)
- `silence_before`: true = silencio antes de una revelación o de la frase gancho
- `leitmotif_ids`: leitmotivs que deben sonar (IDs del kit)

El montador elige el cue del kit que mejor encaje con `function` e `intensity`, construye el prompt del tramo (prompt del cue + matiz + leitmotivs + duración EXACTA) y encola el job de música.

## Motor de música: Eleven Music

- **Modelo**: `music_v2_5` (ElevenLabs Music vía Vulcano)
- **Duración**: EXACTA (3-600 s, `duration_seconds`). El modelo respeta la duración al segundo.
- **Coste**: 0.275 USD/min (~0.00458 USD/s)
- **Parámetros**:
  - `prompt`: estilo, instrumentos, tempo, carácter (EN INGLÉS)
  - `duration_seconds`: duración exacta (3-600 s)
  - `reference_id`: ID del tema principal para que todos los episodios suenen a la misma serie (opcional)
  - `composition_plan`: plan de composición con secciones (si el tramo cruza un cambio de tensión)
  - `edit_start` / `edit_end`: edición de un tramo ya generado (si un tramo no convence, se rehace solo él)

## Efectos de sonido y ambiente

- **Modelo**: `sound_effects` (ElevenLabs Sound Effects v3 vía Vulcano)
- **Duración**: 0.5-30 s (si se omite, la decide el modelo)
- **Coste**: 0.0032 USD/s
- **Parámetros**:
  - `prompt`: descripción del sonido (EN INGLÉS)
  - `duration_seconds`: duración (0.5-30 s, opcional)
  - `loop`: true para ambientes en bucle (viento, lluvia, tráfico…)
  - `prompt_influence`: 0-1 (cuánto se ciñe al prompt)

**Ambiente en bucle**: para escenas con ambiente continuo (viento en un valle, cuervos lejanos), se genera un tramo de ≤30 s con `loop:true` y se repite en el montaje hasta que acaba la escena.

## Narración

- **Modelo**: `elevenlabs` (TextToSpeech, `eleven_v4`)
- **Coste**: 0.08 USD/1000 caracteres
- **Voz**: la del narrador (`Character` con `kind:"narrator"`). Si no hay narrador, NO se puede generar narración (hay que crear el personaje narrador primero y darle su voz con `design_character_voice` + `choose_character_voice`).
- **Parámetros**:
  - `prompt`: texto de la narración (en el idioma de la serie)
  - `id`: `voice_id` del narrador (de ElevenLabs o del catálogo de xAI)
  - `engine`: `eleven_v4` (motor de TTS)

## Silencio como recurso

La música se apaga ANTES de:
- Una revelación importante
- La frase del gancho final

El montador marca `ScriptScene.music.silence_before: true` y no coloca música en ese tramo.

## Música diegética

Música que suena DENTRO de la escena (un bardo en una taberna, una radio, un músico callejero): va en `sound` del clip (efectos de acción), no en la banda sonora del montaje. Se trata como cualquier efecto de sonido del clip.

## Montaje con ducking

Una sola pista de música por episodio:
- **Tramos** (`MontageMusic`): cada uno con su cue, duración exacta, fundidos (fade_in/fade_out) y ganancia (gain_db).
- **Ducking**: la música y el ambiente bajan bajo la voz (sidechain compress con ratio 2.5, ataque 200 ms, liberación 1.5 s).
- **Loudness**: normalización a −14 LUFS (loudnorm).

## Proceso de generación

1. **Propuesta del kit** (`propose_music_kit`): LLM propone el kit completo (identidad, tema, leitmotivs, cues) a partir del género, tono, época, estilo visual y personajes de la serie. Coste: ~$0.015 (Opus).

2. **Revisión y aprobación**: el usuario revisa el kit (identidad sonora, tema, leitmotivs, cues con su instrumentación) y lo aprueba con `approve_music_kit`. Si pide cambios concretos, `update_music_kit`; si el kit no sirve, `propose_music_kit` con `brief` (el encargo exacto).

3. **Demos opcionales** (`generate_music_demo`): genera un demo corto (10-30 s) del tema principal o de un cue para escuchar la paleta antes de montar. Coste: ~$0.08-0.14 por demo.

4. **Guion con música**: la sala de guion fija `ScriptScene.music` en cada escena (función dramática, matiz, intensidad, leitmotivs, silencio antes).

5. **Montaje**: el montador construye el montaje del episodio (`EpisodeMontage`) con narración, ambiente y música. Cada tramo de música lleva su prompt EXACTO (cue + matiz + leitmotivs + duración).

6. **Generación del audio** (`generate_montage_audio`): encola los jobs de narración/ambiente/música que no tengan asset. Requiere confirmación explícita del usuario con el coste ANTES de encolar. Los jobs son asíncronos: espera con `wait_for_jobs`.

7. **Render final**: el montador junta clips, narración, ambiente, música, rótulos y subtítulos en un MP4 con `sidechaincompress` (ducking) y `loudnorm` (−14 LUFS).

## Coste estimado de un episodio (60 s)

- **Narración**: ~300 caracteres → ~$0.024
- **Ambiente**: ~20 s → ~$0.064
- **Música**: ~50 s → ~$0.23
- **Total**: ~$0.32 por episodio (sin contar los demos del kit).

## Tools del Director

- `propose_music_kit`: propone el kit musical (gratis, solo LLM)
- `update_music_kit`: corrige cues y leitmotivs concretos (por id, o añade/quita) sin rehacer el kit; lo deja pendiente de aprobación
- `approve_music_kit`: aprueba el kit propuesto
- `generate_music_demo`: genera un demo corto de un cue o del tema (DE PAGO)
- `generate_montage_audio`: encola los jobs de narración/ambiente/música del montaje (DE PAGO, con confirmación)

## Notas de uso

- El kit musical se propone en la **fase de estilo** (junto al estilo visual) o justo después.
- La narración NO diseña voces: usa la voz ya elegida del narrador (si no hay, avisa y no encola nada).
- La música se elige por **función dramática**, no por "intensidad del tema": cada función tiene SU instrumentación y género.
- Los prompts de música NUNCA nombran obras ni compositores reales: música original con estilo e instrumentos.
- El silencio es un recurso: se marca en el guion y el montador no coloca música en ese tramo.
- Los demos del kit son opcionales: solo se generan si el usuario quiere escuchar la paleta antes de montar.
