# Dedalo como estudio cinematográfico — hoja de ruta

Decisión del 21-12-2026: «Ahora son sucesiones de clips sin sentido; necesito que esto funcione como un
verdadero estudio cinematográfico». Parte de la auditoría del E1 de «Los Siete Reinos del Ocaso» (análisis
externo del usuario, 21-12-2026) y de la revisión del skill `video-motion` (plugin it-tools).

**Principio rector:** el espectador puede no saber qué pasará después, pero debe entender lo que pasa ahora.
La duración sale del guion; los clips salen de los planos; los planos, de las escenas.

## 1. El fallo de raíz

Hoy el resumen del episodio (2-3 frases) pasa directo a clips (`plan_shots`), y el guion del episodio se
deriva *después* de los clips (`compose_scene_from_shots`). Un estudio hace lo contrario: guion aprobado →
desglose → planos → rodaje → montaje. Sin guion previo no hay causas, motivaciones ni presentación de
personajes: salen acontecimientos encadenados.

## 2. Departamentos (fases del Director, no agentes libres)

Cada departamento es una fase con **su documento**, **su especialista** (una llamada de modelo con su propio
system prompt y salida estructurada, como ya hacen el revisor de QA y el corrector interno) y **una puerta
de aprobación**. El Director orquesta y habla con el usuario. Motivo: un agente libre por departamento
multiplica contexto y coste y entrega informes en los que no se puede confiar («no fiarse del informe del
agente», lección de video-motion); un especialista con contrato de datos se puede comprobar por código.

| # | Departamento | Documento que entrega | Especialista | Puerta |
|---|---|---|---|---|
| 1 | Showrunner | Biblia y arco de temporada (ya existe: asistente de la Fase A) | — | Usuario |
| 2 | Sala de guion | **Guion literario del episodio**: escenas con objetivo, conflicto y cambio; beats; diálogos; qué sabe el espectador antes y después; misterios intencionados; tiempo por escena | Guionista | — |
| 3 | Editor de guion | Informe de comprensión: lo lee **sin la biblia** (solo lo que se ve y se oye), dice qué entiende un espectador nuevo y marca cada «¿por qué pasa esto?» sin respuesta; luego, con la biblia, separa misterio de hueco | Editor narrativo | Bloquea si no se entiende; aprueba el usuario |
| 4 | Dirección | **Desglose de planos** por escena y beat: cobertura (general, contraplano, reacción, detalle), función de cada plano, eje y miradas, duración de rodaje y de montaje | Director de escena | Usuario (storyboard) |
| 5 | Arte y continuidad | Estados por plano de vestuario y objetos (corona en la cabeza → en las manos), fichas neutras sin objetos, ficha de decorado con puntos fijos | — (reglas + compilador) | QA de escena |
| 6 | Storyboard y animática | Fotograma por plano + voces + rótulos montados como vídeo de imágenes fijas | — (montador en modo animática) | Usuario: ritmo y comprensión antes de pagar vídeo |
| 7 | Rodaje | Clips (compilador R2V + jobs, ya existe) con QA del prompt (ya existe) | — | QA de escena |
| 8 | Revisión de rodaje | QA del **resultado**: fotogramas del clip contra el guion (acción, estados, identidad), saltos y congelados (`detectar-defectos-movimiento`), tope de 3 intentos y tabla «qué falla → qué se corrige» | Revisor visual | Regenerar o aceptar |
| 9 | Montaje y sonido | **Timeline**: entrada/salida de cada clip, rótulos, subtítulos, una pista de música por episodio con ducking, ambientes y efectos al fotograma, loudnorm −14 LUFS, final con gancho sin música encima | — (montador) | Usuario |
| 10 | Supervisión final | Hoja de fotogramas del montaje + lectura «¿de qué va?» y «¿parece metraje real?» | Revisor | Usuario |

## 3. Qué aprovechamos de `video-motion`

No se ejecuta como skill dentro de Dedalo (es para Claude Code); se porta su técnica al código del montaje y
su conocimiento al skill `micro-series`.

**Montaje (`templates/ficcion/build.py`)** — base del montador nuevo:
- Un segmento por plano con `clip_desde` (punto de entrada) y `dur` (duración usada); si falta poco, se
  ralentiza ≤25 %; si falta mucho, se congela el último fotograma; sin clip → fotograma clave con zoom lento
  (modo animática).
- Rótulos y subtítulos como PNG transparentes con fundido (allí con Playwright; aquí con `sharp` + SVG,
  porque el ffmpeg local no trae `drawtext` ni `libass`).
- Una sola capa de audio: voces niveladas, efectos con `adelay`, camas de ambiente en bucle, música por
  tramos con fundidos, `sidechaincompress` (ratio 2,5, ataque 200 ms, liberación 1,5 s) y `loudnorm`.
  Modo `--nativo`: audio del propio clip (nuestro caso con Seedance Reference: la voz va sincronizada).
**Música y sonido (`05-musica.md`)** — Eleven Music `music_v2_5` con **duración exacta** (0,275 USD/min):
una pista por episodio (+2-3 s de cola), tema de la serie como referencia (`reference_id`) para que todos
los episodios suenen a la misma serie, edición de tramos; efectos y ambientes con `sound_effects`.
**Música por momentos, no plana** (decisión del 21-12-2026: «habrá momentos de tensión en los que la música
será más tensa y distinta»). La música sigue al guion: cada escena (o beat fuerte) lleva su **cue** con
intención (calma, tensión, acción, emoción, revelación, silencio). Se genera de una de dos formas:
- **Kit de la serie** (afinado el 21-12-2026: «en El Señor de los Anillos hay música tranquila, cantos y,
  en las batallas, tambores y trompetas; en Iron Man, rock»): no es un tema con variantes de intensidad,
  sino una **paleta de cues con instrumentación y género propios por función dramática** que comparten una
  identidad: el **tema principal** (melodía reconocible) y **leitmotivs** por personaje, pueblo o lugar que
  reaparecen dentro de cada cue. Ejemplo para «Los Siete Reinos»: calma (cuerdas suaves, flauta), canto
  (coro o voz solista sin palabras), batalla (tambores de guerra, metales, coro), tensión (cuerdas graves,
  percusión espaciada), revelación, emoción. El género lo decide la serie (una de superhéroes puede llevar
  rock en la acción). Música de fuente (la que suena dentro de la escena: una taberna, una radio) aparte.
  Los prompts describen estilo e instrumentos, nunca obras ni compositores reales (música original).
  El montaje coloca cada cue en su tramo con fundidos o cortes según la escena.
- **Pista por episodio con plan de composición** (`composition_plan` de Eleven Music, secciones con su
  duración e intensidad, el tema de la serie como `reference_id`); un tramo que no convence se rehace solo él
  (`edit_start`/`edit_end`).
El silencio es un recurso: la música se apaga antes de una revelación y antes de la frase del gancho final.
El plan de música (qué cue va en cada escena) sale de la sala de guion, junto al tono emocional de cada escena.

**Rodaje y continuidad (`09-ficcion-con-dialogo.md`)**:
- La referencia de personaje, **neutra y sin objetos** (la corona duplicada de Aeron sale de aquí).
- Duraciones mixtas (alguna toma larga de 10-15 s y planos de 4-6 s), una toma por escena de diálogo, cortar
  dentro de una acción y recortar el arranque del siguiente.
- La imagen clave es la foto de un momento (quien se mueve, ya en movimiento).
- Puertas: hoja de imágenes clave antes de los clips; preflight antes de montar; hoja de fotogramas después.
- Lipsync: ninguna técnica pasó de 6/10; lo valida una persona.
**QA (`scripts/detectar-defectos-movimiento.py`)**: saltos, costuras periódicas y tramos congelados por clip.

## 4. Orden de implementación

1. **Sala de guion + editor de guion** (sin coste de vídeo). Guion literario estructurado por episodio,
   aprobado antes de `plan_shots`; `plan_shots` planifica desde las escenas y beats. Reglas de densidad y
   duración flexible en `06-episodios.md`.
2. **Montador nuevo** (timeline, rótulos, subtítulos, música, ambiente). Primera prueba sin regenerar vídeo:
   volver a montar el E1 actual con rótulos, subtítulos y música (solo cuesta la música, ~0,65 USD).
3. **Dirección por cobertura** y estados de vestuario/objetos por plano.
4. **Animática** con el montador en modo fotogramas.
5. **Revisión de rodaje** (fotogramas + defectos de movimiento + diagnóstico).
6. **Piloto**: la petrificación del rey de Valdoria (18 s → ~28 s, ~6-7 USD de vídeo, a aprobar) frente a la
   versión actual; si mejora, todo el episodio.

## 5. Criterios de aprobación de un episodio

Gancho comprensible; protagonista o conflicto que ancla pronto; cada acontecimiento con su causa o con un
misterio deliberado; personajes nombrados al aparecer; objetos con su importancia clara; cada escena con
objetivo y cambio; nº de conceptos nuevos compatible con la duración; diálogos que caben; cobertura y
reacciones; estados de objetos y personajes respetados; clips que cumplen la acción del guion; montaje con
cortes con intención; una mezcla que une el episodio; final con pregunta dramática; **se entiende sin la
biblia**.

## 6. Pendiente de revisión

- **Rótulos de lugar/tiempo antes de tiempo** (reportado por el usuario, 22-12-2026). En el E1, «BREVAL · ESA
  MISMA NOCHE» sale a los 85 s y su escena (S4) no empieza hasta los 86,5 s, así que se ve sobre el final de la
  escena anterior. «MIL AÑOS DESPUÉS · VALDORIA» sale a los 46 s y su escena empieza a los 47,5 s.
  - **Causa:** `build_montage` guarda cada rótulo (`MontageTitle`) con un `from` fijo. El render no lo
    recoloca cuando cambia la duración de un plano (recorte o `speed`). Al poner el plano 5 a 0,8×
    (+1,5 s), todo lo posterior se desplazó, pero los rótulos no. Es el mismo fallo que tenían los subtítulos,
    resuelto con `MontageSubtitle.shot_id`.
  - **Propuesta:** anclar cada rótulo a su plano o escena (`shot_id`, o `scene_id` + desfase) y
    recalcular su tiempo en el render a partir de `clipSpans`. Regla: un rótulo de lugar/tiempo entra con el
    primer plano de su escena, nunca antes del corte, y dura ≤3 s sin pasar a la escena siguiente. El render
    avisaría de cualquier rótulo que cruce un cambio de escena.
  - **Hecho (22-12-2026):** rótulos, música y ambientes llevan `start_anchor`/`end_anchor` al corte más
    cercano y se recolocan con `retimeAnchored` al construir, al cambiar recortes y antes del render.

- **Enumerar los objetos antes de crearlos** (petición del usuario, 22-12-2026). Al pasar al paso de
  objetos, el Director propone «crearlos» sin decir cuáles son. Antes de crear nada debe enseñar la lista:
  nombre de cada objeto, para qué sirve en la historia y en qué episodios o escenas aparece. Además, debe dejar
  que el usuario quite, añada o renombre objetos. Lo mismo para las localizaciones si no las enumera ya.
  - **Dónde:** el paso «props» del asistente (skill `micro-series`, `references/05-objetos.md`) y la
    tarjeta de opciones que cierra ese paso. La propuesta va en el texto o en `present_options`, y solo
    se llama a `create_prop` cuando el usuario confirma la lista.

- **Hecho (23-12-2026) · Contar la idea de la portada antes de generarla** (petición del usuario). `propose_cover` la guarda y la enseña por partes, y `generate_cover` solo genera esa propuesta, en otro turno. Antes el Director
  solo pregunta «¿Genero esta portada (~0,15 $)?» y no explica en qué se basa, aunque `generate_cover` ya le
  pide que enseñe TÍTULO, CONCEPTO CREATIVO, JUSTIFICACIÓN, REFERENCIAS y coste. Antes de pedir confirmación debe dar
  un resumen breve y visual:
  - qué se ve: personajes, pose, lugar, momento y luz;
  - cómo va el título: posición y estilo de la tipografía;
  - por qué funciona para la serie: el gancho que transmite;
  - qué fichas usa como referencia (personaje y vestuario, localización, objetos).

  Si la idea no le convence, el usuario debe poder pedir otra antes de pagar.
  - **Cambiar una parte sin rehacer la idea** (el usuario lo volvió a pedir el 23-12-2026: «antes debería
    decir de qué se compone, para hacerte una idea o cambiar algo»). La composición se presenta por partes y
    cada una se puede tocar por separado: personajes y vestuario, lugar y luz, pose o momento, título. Las
    opciones serían «Generar así», «Cambiar…» (el usuario dice qué parte y cómo) y «Otra idea». El Director
    rehace solo esa parte, vuelve a enseñar el resumen y genera cuando el usuario confirma.
  - **Dónde:** `references/08-portada-prompt-maestro.md` (skill `micro-series`) y el paso «cover» del
    asistente. Opcional: un bloqueo en `generate_cover` que no deje generar si en el turno anterior el Director
    no presentó el concepto, igual que se exige la confirmación del coste.
