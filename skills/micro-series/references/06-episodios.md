# Paso 6 · Episodios

## Objetivo

Decidir la **forma de la serie** (cuántos episodios y cuánto dura cada uno) y construir el **esqueleto del grafo**: un nodo por episodio. Después, en la Fase B, escribir el **guion estructurado** de cada episodio (`write_episode_script`) ANTES de planificar los planos.

**Regla de oro:** un episodio se escribe como un **guion de verdad** (estructura de micro-drama vertical, ver abajo), no como una sinopsis. El guion estructurado (`EpisodeScript`) se escribe beat por beat con `write_episode_script`, se revisa con el editor a ciegas (`review_episode_script`), se aprueba (`approve_episode_script`) y solo entonces `plan_shots` puede planificar los planos.

Ver `references/06b-sala-de-guion.md` (cómo rellenar el guion) y `06c-editor-de-guion.md` (el editor a ciegas).

## Qué preguntar (una cosa por turno)

1. **Número de episodios.** Si el usuario no lo sabe, recomienda según la historia: 5-8 para una historia cerrada, 10-12 si tiene muchas pistas. Recuerda que cada episodio multiplica el coste. En una **serie lineal** es el número de episodios de la **Temporada 1** (ver «Serie lineal: temporadas»): no hace falta decidir ahora cuántas temporadas habrá.
2. **Duración aproximada por episodio.** Lo habitual en microdrama vertical es **60-120 segundos**. La duración decide cuántas escenas tendrá cada episodio (ver "Densidad y ritmo" abajo).

El **idioma** de la serie (`series.language`: diálogos, narración, títulos y texto en pantalla) y el **formato** (interactiva o lineal) ya quedaron fijados y confirmados por el usuario en el paso 1 (`references/01-idea-y-guion.md`, con `set_series_format_and_language`): **no los vuelvas a preguntar aquí**. Al cerrar este paso, menciona de pasada en qué idioma se va a escribir todo. Si, por lo que sea, llegas a este paso y alguno de los dos sigue sin confirmar (una serie antigua, el paso 1 saltado…), pregúntalo **ahora, antes que nada**, igual que en el paso 1 (`present_options`, una pregunta por turno) y guárdalo con `set_series_format_and_language`.

Guarda el número de episodios y la duración con `set_episode_plan`; para cambiar el idioma más adelante, sin tocar el resto del plan, usa `update_series` (eso ya no pide confirmación: la pregunta obligatoria es cosa del paso 1).

Da al usuario un **orden de magnitud** en cuanto sepas episodios y duración: p. ej. 8 episodios × 90 s = 12 minutos de vídeo (más los episodios alternativos si es interactiva). El importe exacto llega en la Fase B, cuando los clips estén planificados (`estimate_production_cost`).

## Construir el esqueleto del grafo

Para cada episodio, crea un nodo (`create_episode`) con:

| Campo | Qué poner |
|---|---|
| **Código** | Corto: `E1`, `E2`, `E3A`, `E3B`, `FINAL_A` |
| **Título** | Con gancho |
| **Resumen** | 2-3 frases: qué pasa y qué cambia |
| **Cliffhanger** | El momento exacto en el que corta el episodio |
| **Localización dominante** | Nombre exacto de una localización del paso 4 |

El guion estructurado (`script_doc`) se escribe DESPUÉS, en la Fase B, con `write_episode_script`. El resumen del nodo es una sinopsis rápida; el guion es la historia beat por beat.

### Reparto de la fórmula entre episodios

- **Episodio 1:** la sospecha. Planta protagonista, deseo, conflicto y pregunta narrativa. **Gancho en los primeros 3 s** (ver abajo).
- **Episodios centrales:** una pista por episodio (o por rama), con la tensión subiendo.
- **Penúltimo:** la protagonista está a punto de saber la verdad; todo se complica.
- **Final(es):** la verdad.

### Serie interactiva: diseña la ramificación con la serie entera delante

Antes de crear un solo nodo, **lee la serie completa** con `get_series_overview`: logline, sinopsis (con el dilema y los finales del paso 1), secreto, pistas, verdad, personajes con su deseo, localizaciones y objetos. Las ramas salen de ahí, no de cada episodio por separado.

**Dónde ramificar:**

- En los **picos de tensión**: el cliffhanger de un episodio es el mejor sitio para una decisión, porque el espectador ya quiere intervenir.
- **No en el episodio 1**: primero hay que enganchar (planta el secreto). La primera decisión suele ir al final del episodio 2 o 3.
- Cada decisión **nace de la historia**: del dilema central, de un personaje en quien confiar o no, de una pista que se puede seguir o ignorar. Nunca una elección decorativa («¿izquierda o derecha?»).
- Para 6-8 episodios, **2 o 3 decisiones** bastan; para 10-12, 3 o 4. Más decisiones = más episodios alternativos = más coste.

**Qué cambia cada rama:**

- Cada opción debe cambiar **algo que se ve**: qué pista descubre la protagonista, con quién se alía, qué pierde, qué sabe el antagonista. Si las dos ramas acaban igual sin que nada cambie, no es una decisión.
- La **verdad** es la misma en todas las ramas; cambia cómo se llega a ella y qué cuesta.
- Las decisiones que no merecen un episodio propio se guardan en **variables** y matizan los finales.

**Antes de construir, propón el mapa** en el texto del mensaje (un árbol sencillo con los episodios, dónde está cada decisión, sus opciones y los finales) y explica en una frase por qué ramificas ahí. Pide aprobación con `present_options` («Me gusta, constrúyelo» · «Quiero cambiar la estructura»). Solo entonces crea los nodos y las decisiones.

Reglas del grafo:

- Un **nodo de inicio** (`is_start`) y **al menos dos finales** (`is_ending` con su `ending_label`).
- **Grafo convergente**: las ramas deben volver a juntarse en episodios comunes. Si cada decisión abre dos caminos que nunca se juntan, el número de episodios (y el coste) explota. Usa **variables invisibles** (`create_variable`) para recordar lo que eligió el espectador y matizar los finales sin duplicar episodios.
- **Decisión** (`add_choice`) solo en ramificaciones reales, con 2 o más opciones. Cada opción con un texto corto y tentador, y el `effect` sobre variables si aplica.
- **Flujo lineal** entre episodios (`link_scene`) cuando uno lleva al siguiente sin elegir. Nunca pongas un "Continuar" como si fuera una decisión.
- La decisión aparece **al final del episodio** y la historia se congela hasta que el espectador elige (`decision_cue: 'end'`). Si una decisión tiene que ocurrir a mitad de la acción, parte el episodio en dos nodos. El `decision_prompt` es la pregunta que verá el espectador.

### Serie lineal: temporadas

Una serie lineal se organiza en **temporadas**. Cada temporada es un **arco completo**: de dónde parte el protagonista, qué escala, su clímax y un **gancho final** que deja al espectador esperando la siguiente. La temporada siguiente arranca exactamente donde acabó la anterior.

- La **Temporada 1** se crea sola con el primer episodio. Al planificar, guarda su arco con `update_season { season: 1, title, logline, arc, finale_hook, episode_count }`. El número de episodios de `set_episode_plan` es **por temporada** (`season`).
- Dentro de cada temporada, una cadena de episodios unidos con `link_scene`. `is_start` solo en el primer episodio de la Temporada 1; `is_ending` solo en el último episodio de la **última** temporada.
- **Una temporada nueva** (cuando el usuario la pide o cuando la anterior está escrita): `create_season` con su arco y su gancho final, y después sus episodios con `create_episode { season: 2, code: "T2E1", … }`. El primero se enlaza solo con el último de la temporada anterior, que deja de ser final.
- **El primer episodio de una temporada nueva continúa el gancho final de la anterior**: mismo estado de personajes (heridas, vestuario, lo que saben), de decorados y de objetos. Si hay un salto de tiempo, se dice con un rótulo («Seis meses después») y se enseña qué ha cambiado.
- **Lo que no es de una temporada concreta es de la serie**: personajes, voces, localizaciones, objetos, estilo visual y kit musical. **Reutilízalos**: no crees otra ficha de un personaje que ya existe. Solo se añade lo que evoluciona (un vestuario nuevo, una localización destruida, un personaje que entra).
- Reparte la fórmula **por temporada**: el secreto de la serie puede abarcar varias temporadas, pero cada temporada resuelve una pregunta propia y abre otra mayor en su gancho final.

Antes de crear los episodios de una temporada, propón en el mensaje su arco en 3-4 líneas (de dónde parte, qué escala, cómo acaba y su gancho final) y pide aprobación con `present_options`.

### Film interactivo: sin temporadas

Una serie interactiva con varios finales es **una sola obra** (un film interactivo): no tiene temporadas. Una «temporada 2» obligaría a elegir un final canónico (y anular las decisiones del espectador) o a ramificar por cada final (y multiplicar el coste). Si el usuario la pide, explícaselo en dos frases y propón una alternativa: ampliar el grafo con más episodios antes de los finales, o una secuela como **serie nueva** que parta de un final concreto.

Para orientarse en un grafo grande, los episodios se pueden agrupar en **actos** (opcional): `create_season` crea un acto en una serie interactiva, y `update_episode { season }` mueve un episodio a su acto. Las decisiones pueden cruzar de un acto a otro.

## Estructura de micro-drama vertical (lo más importante)

**Principio rector:** el espectador puede no saber qué pasará después, pero debe entender lo que pasa ahora. Un episodio de micro-drama vertical funciona cuando:

1. **Engancha en los primeros 3 s.** Algo impactante, intrigante o urgente que atrapa la atención: una acción en marcha, una imagen inesperada, una frase inquietante. NO empieces con exposición, un plano general vacío ni 20 s de narración sobre el lore. Ver "El fallo de E1" abajo.

2. **El protagonista aparece pronto** (en los primeros ~15 % del episodio, idealmente en los primeros 10-15 s de un episodio de 90 s). El espectador ancla en el protagonista y su deseo. Si el protagonista tarda (como en E1 de «Los Siete Reinos», donde Kael aparece a 1:46 de 138 s), el espectador no sabe a quién seguir.

3. **Presentación con nombre:** Cada personaje que hace algo importante se **nombra** la primera vez que aparece (en el diálogo o en la narración). No hagas que el espectador se pregunte «¿quién es este?» durante 30 s. Ejemplo de E1: Aeron grita «¡Por Eryndor!» a los 8 s pero su nombre no se dice hasta 1:46 (en off, cuando ya no está en cuadro).

4. **Objetos con función clara:** Si un objeto es importante (una corona, un medallón, una espada), el guion dice **para qué sirve** o por qué importa. No basta con mostrarlo: el espectador debe entender su función. Ejemplo de E1: el fragmento oscuro aparece a los 70 s sin que nadie diga qué es ni para qué sirve; la corona se menciona pero no se dice qué poder tiene.

5. **Cada escena con objetivo, conflicto y cambio.** Si una escena acaba igual que empieza, sobra. Ver `06b-sala-de-guion.md`.

6. **Causalidad:** ¿Por qué pasa cada escena después de la anterior? Si el espectador se pregunta «¿por qué estamos aquí ahora?», hay un hueco de causalidad. Cada acción debe tener una causa (mostrada en la escena anterior o en el diálogo).

7. **Gancho final:** El episodio acaba en un pico de tensión con una pregunta dramática abierta, un giro o una decisión. Nunca en calma.

## Densidad y ritmo

**Número de escenas según duración:**

| Duración del episodio | Escenas máx. recomendadas | Presupuesto por escena |
|---|---|---|
| 60 s | 4-5 | ~12-15 s |
| 90 s | 5-7 | ~13-18 s |
| 120 s | 6-8 | ~15-20 s |

**Regla general:** ~12-18 s por escena en micro-drama vertical. Más escenas = ritmo más frenético y el espectador no tiene tiempo de respirar. Menos escenas = tiempo para desarrollar.

**Número de conceptos nuevos:** Cada concepto nuevo (un lugar, un pueblo, un objeto mágico, un evento del pasado, una regla del mundo) cuesta atención. En un episodio de 60-90 s, **3-4 conceptos nuevos** son el máximo. Más de eso y el espectador se pierde.

**Mitología dosificada:** La mitología (el lore del mundo, los eventos del pasado) debe ser **solo la imprescindible** para entender la escena. Dosifícala: planta un concepto por episodio, no seis de golpe. Ejemplo de E1: 55 % del tiempo es mitología (la Batalla de los Diez Mil, el Umbral, el Pacto, Malakar, las coronas, los fragmentos oscuros, la petrificación). El espectador no puede recordar tanto en 138 s.

**Narración vs. acción:** Si más del 30 % del episodio es narración (voz en off que explica cosas sin que pase nada visible), el ritmo se arrastra. Muestra, no cuentes. La narración sirve para situar («Hace mil años») o para el subtexto, no para explicar el lore.

## Misterios intencionados vs. confusiones

**Misterio intencionado:** Una pregunta dramática que el guion deja abierta A PROPÓSITO, para responderla más tarde. Ejemplo: «¿Qué es el fragmento oscuro?» es un misterio si el guion muestra que es importante (Aeron lo recoge, brilla) aunque no diga qué es.

**Confusión:** El espectador se pregunta algo porque el guion NO lo muestra ni lo cuenta. Ejemplo: «¿Quién es Aeron?» es confusión si actúa durante 100 s sin que nadie diga su nombre.

El editor a ciegas (`review_episode_script`, ver `06c-editor-de-guion.md`) separa misterios de confusiones: las confusiones son hallazgos (blocker o warning), los misterios no.

**En el guion estructurado:** Escribe los misterios intencionados en `ScriptScene.mysteries`. El editor los ve y NO los marca como confusiones.

## El fallo de E1 de «Los Siete Reinos del Ocaso» (lo que NO hay que hacer)

Diagnóstico del E1 real (21-12-2026, basado en los prompts de `docs/prompts/los-siete-reinos-E1.md`):

- **8 escenas en 138 s:** Demasiadas (máximo recomendado: 6-7). El ritmo es frenético y el espectador no tiene tiempo de anclar.
- **55 % mitología:** Más de la mitad del tiempo es narración sobre el pasado (la Batalla, el Umbral, el Pacto). El espectador se pierde.
- **Protagonista a 1:46:** Kael (el protagonista) aparece a los 106 s de 138 s. Antes de eso, el espectador no sabe a quién seguir.
- **Personajes sin nombre:** Aeron grita a los 8 s pero su nombre no se dice hasta off-screen a 1:46. Lyanna aparece a los 64 s sin nombre hasta mucho después.
- **Objetos sin función:** El fragmento oscuro aparece a los 70 s sin que nadie diga qué es. La corona se menciona pero no se dice qué poder tiene ni por qué los reyes renuncian a ella.
- **Gancho débil:** Empieza con un plano general aéreo de ejércitos marchando (8 s) y narración («Hace mil años, siete pueblos…»). No es un gancho: es exposición.

**Cómo debería haber sido E1:**

1. **Gancho en 3 s:** Kael en la forja; el medallón se enciende en ámbar de golpe; Kael lo mira con los ojos muy abiertos. (3 s)
2. **Presentación de Kael:** «Kael, el herrero de la aldea, mira el medallón que heredó de su madre. Nunca había brillado.» (Narración, 5 s mientras Kael toca el medallón.)
3. **Conflicto:** Kael sale de la forja; en el umbral, la aparición de su madre (petrificada) lo observa. «¿Madre?» (10 s)
4. **Escalada:** Kael corre al salón del rey de Valdoria; llega justo cuando el rey se petrifica en el trono. (20 s)
5. **Revelación:** Severan (el regente) le dice: «Las coronas han despertado. Los reyes están cayendo.» (10 s)
6. **Gancho final:** Kael mira su medallón, que sigue brillando. «¿Qué es esto?» Corte. (5 s)

Total: ~53 s, 5 escenas, el protagonista aparece en el segundo 1, se nombra en el segundo 3, el medallón se presenta con su misterio (brilla) aunque no se diga QUÉ es (misterio intencionado). La mitología (las coronas, el Pacto) se dosifica: solo se menciona lo imprescindible («las coronas han despertado»), el resto espera a E2.

## Guionizar un episodio en la Fase B

Cuando llega el turno de producir un episodio (Fase B), sigue este flujo:

1. **`write_episode_script`** — Escribe el guion estructurado beat por beat: escenas con `heading`, `objective`, `conflict`, `change`, `audience_before`, `audience_after`, `beats` (con `action`, `dialogue`, `seconds`), `duration_seconds`, `music`, `ambience`, `states_start`, `states_end`. Lee `references/06b-sala-de-guion.md` antes de llamarla.

2. **`review_episode_script`** — El editor a ciegas lee SOLO el guion (sin la biblia de la serie) y devuelve un informe de comprensión: qué entiende un espectador, qué confusiones tiene, hallazgos de comprensión/motivación/causalidad/ritmo/personaje/continuidad. Ver `references/06c-editor-de-guion.md`.

3. Corrige los hallazgos con `update_script_scene` (si es un retoque) o vuelve a `write_episode_script` (si cambias la estructura completa).

4. **`approve_episode_script`** — Aprueba el guion (solo si el editor recomienda aprobar con `verdict: "approve"` o el usuario lo confirma explícitamente con `force:true`).

5. **`plan_shots`** — Planifica los planos DESDE las escenas y beats del guion aprobado. Cada plano lleva `scene_id` y `beat_ids`. El diálogo sale de los beats del guion (`on_screen:true` → clip; `on_screen:false` → montaje). Ver `references/09-planificacion-clips.md`.

**Reglas del guion:**

- **Dramatiza, no resumas.** Un episodio no es una sinopsis («Valeria descubre que su marido la engaña»). Es una escena que el espectador **entiende y siente** sin leer nada: pasa algo, alguien dice algo y la situación cambia.
- **Diálogo con subtexto:** Los personajes rara vez dicen lo que sienten. Cada línea revela carácter, mueve la trama o sube la tensión. Escribe las frases reales, nunca «hablan del tema».
- **Lugar y época** se sitúan con un **rótulo corto** (`on_screen_text` de la escena, se incrusta en el montaje): *«ROMA · 95 d.C.»*, *«Tres días después»*. Y/o con una línea de narración al principio.
- **Música y ambiente:** Cada escena lleva su música (`function`, `mood`, `intensity`) y su ambiente continuo (efectos de sonido en bucle). Ver `06b-sala-de-guion.md`.

## Errores típicos

- **Gancho débil:** Empezar con exposición o un plano general vacío.
- **Protagonista tardío:** Aparece después del 15 % del episodio.
- **Personajes sin nombre:** Actúan durante 30 s sin que nadie diga su nombre.
- **Objetos sin función:** Aparecen sin que nadie diga para qué sirven.
- **Demasiadas escenas:** 8 escenas en 90 s = ritmo frenético sin tiempo de anclar.
- **Mitología excesiva:** 50 % del tiempo es narración sobre el lore.
- **Escenas sin cambio:** Si al acabar nada ha cambiado, la escena sobra.
- **Confusiones sin resolver:** El espectador se pregunta «¿quién es este?» y nadie lo nombra hasta 30 s después.
- **Final en calma:** El episodio acaba sin pregunta dramática abierta.

## Cierre del paso

Muestra el esqueleto (una línea por episodio: código —T1·E1, T1·E2… en una serie lineal—, título, gancho; en una serie lineal, encabezado por el arco y el gancho final de la temporada) y pregunta: «Me gusta, seguimos» · «Quiero cambiar algo». Al confirmar, pasa a producción (Fase B: escribir los guiones estructurados con `write_episode_script`).
