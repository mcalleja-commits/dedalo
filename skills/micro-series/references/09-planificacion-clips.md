# Planificación de clips de un episodio

Es la fase que más decide si el episodio funciona. Léela antes de cada `plan_shots`, junto con
`10-direccion-camara.md`.

## Objetivo

Partir el episodio en clips que, montados, se vean como **una película continua**: sin saltos de cara,
de ropa, de luz ni de posición, con el diálogo completo y con lip-sync.

## Estado de escena: cada clip sabe dónde está todo (rama v5_memoria, 28-12-2026) — LO PRIMERO

**Qué pidió el usuario:** «si el personaje está sentado a la izquierda de la mesa y el siguiente clip es un corte
de plano, el modelo debe saber que está sentado a la izquierda de la mesa; que no cambien ventanas, puertas…;
haz un bloque en el prompt y luego indica la acción». Fallos que esto corrige: el guante que salta de mano, la
lámpara que vuelve a encenderse, el personaje que aparece sentado donde estaba de pie.

**Cómo se planifica una escena con memoria:**
1. Clips de **≤ 15 s con los cortes dentro** (`clip_kind: "scene"`, 2-4 planos en `timeline`): dentro de una
   misma generación el modelo mantiene posiciones, luz y vestuario. Los fallos están en las UNIONES entre clips:
   cuantas menos, mejor.
2. `set_scene_memory` con `layout`, `camera_axis`, `light` y **`start_state`** (el vestuario NO: lo pone la hoja; ver «La hoja es sagrada»): TODOS
   los personajes del sitio (también el escondido, y el que aún no ha entrado con `in_scene: false`), cada uno con:
   - `place`: dónde está **respecto a los muebles Y a los demás** («behind the left half of the workbench, in
     front of the toy shelf»; «one step in front of Elian, on Elian's LEFT side, between him and the door»), nunca
     «a la izquierda del cuadro» (eso cambia con cada ángulo). El modelo lo cumple al pie de la letra: en la
     prueba, un «between Elian and the workbench» mal puesto le cambió el lado a Oren en el clip siguiente;
   - `posture` («standing», «sitting on the stool»), `facing` (`camera`, `away`, `frame_left`, `frame_right`);
   - `right_hand` / `left_hand`: qué hay en **SU** mano («wears the gauntlet, the sleeve over it», «bare»). No
     escribas el lado del cuadro: **lo calcula el código** según `facing` y lo escribe en el prompt;
   - y `objects` (lo que se mueve: el juguete en brazos de Bibo) y `light` (la lámpara ENCENDIDA).
3. En cada clip, **`state_after`: solo lo que cambia** al terminar (quién se movió y adónde, hacia dónde mira,
   qué tiene ahora en cada mano, la lámpara que se apaga). El estado al empezar el clip siguiente lo calcula el
   código (inicio + cambios de los clips anteriores) y va en su prompt, aunque sea un corte.
4. Encadenado entre clips:
   - `"continue"`: el clip arranca en el último fotograma real del anterior (la acción sigue en el mismo plano).
   - `"cut"`: sin último fotograma (puede ser una cara y no dice nada del sitio); viajan el plató, las fichas y el
     bloque de estado. Los cortes se pueden generar en paralelo.

### Continuidad entre clips SIN último fotograma: la memoria dice cómo empezar (31-12-2026)

**Qué pidió el usuario:** «aun habiendo un corte y cambio de plano debe dar la sensación de continuidad de la
escena; si mandamos el último fotograma no podemos paralelizar: tira de memoria para decirle al clip la situación
y cómo empezar». Fallos reales (E2 de «Fuera de su tiempo»):
- El clip 7 acababa en la cabina con luz verde y Jack mirando arriba. El 8 (otra escena del guion, misma cabina)
  abría ya con la luz blanca a tope, otro color y otra postura: salto brusco.
- El 8 acababa con Jack empezando a abrir los ojos. El 9 (continue) los volvía a cerrar y los abría otra vez: el
  gesto se veía dos veces.

**Reglas (el código hace la mitad; tú, la otra):**
1. **El sitio no se reinicia al cambiar de escena del guion.** El primer clip de una escena parte de cómo acabó el
   último clip del episodio en ESE MISMO LUGAR (postura, manos, mirada, objetos y luz), aunque haya planos de otro
   sitio en medio (un exterior intercalado, un flashback). Lo hereda el código: en `set_scene_memory` NO repitas
   ese estado en `start_state`; escribe solo a los personajes y lo que de verdad es distinto. Si la escena es un
   salto de tiempo («horas después»), pon `fresh_start: true`.
2. **La luz cambia DENTRO del clip, nunca en el corte.** Si la escena nueva tiene otra luz (`light` de su memoria)
   y el sitio venía con otra, el primer clip EMPIEZA con la de antes y el cambio ocurre en su acción («la luz verde
   se vuelve un fogonazo blanco cegador»). El código lo escribe en el bloque de estado («Light at the first
   frame: … During this clip it gradually turns into: …»). Tú escribe en la acción del primer plano el momento del
   cambio. Si un clip cambia la luz, pon la luz del final en su `state_after.light`: una luz QUIETA
   («normal daylight again, clear blue sky»), nunca un proceso («blinding white light, then slowly fading»). Si
   no la pones, el clip siguiente hereda la `light` de la memoria tal cual y arrancaría con el proceso entero.
   Si las dos luces son la misma con otras palabras, el código no anuncia ningún cambio.
3. **Termina cada clip sabiendo qué gesto queda a medias.** Si el clip acaba a mitad de un movimiento (abriendo
   los ojos, bajando la mano, girando la cabeza), escríbelo en `state_after.characters[].moving` («starting to
   open his eyes»). El siguiente clip lo recibe como «Already in motion at the first frame: …; it carries on from
   that point, never restarted» y su acción lo CONTINÚA: en su primer plano escribe el final del gesto («termina
   de abrir los ojos y baja la mano»), nunca el gesto entero otra vez.
4. **El primer plano de un corte empieza en el mismo instante en que acabó el anterior**: misma luz, mismo
   gesto, otro ángulo. Corta en mitad de una acción (la mano va hacia la cara → corte → la mano la tapa), no en
   una pausa.
5. **En un continue el montaje recorta solo** el arranque que repite el final del anterior (busca en sus 2
   primeros segundos el fotograma que casa con el último del anterior; `MontageClip.auto_in`). No hace falta
   alargar el clip para compensar, pero tampoco describas en el continue lo que ya pasó.

**Qué escribe el código en cada prompt** (no lo repitas en la descripción): referencias → estilo → **SCENE STATE
AT THE START** (decorado fijo, eje, cada personaje con su sitio, postura, mirada y cada mano con su lado del
cuadro, la regla de las manos, objetos, luz) → **ACTION** (los planos con su encuadre, acción y frase) → **AT THE
END OF THE CLIP** (los cambios) → diálogo, montaje, sonido.

**Coreografía que evita errores tontos:**
- El objeto lo usa la mano que la pose hace natural. Si el guante va en la derecha y la acción es tocar a alguien
  que está a la IZQUIERDA del cuadro, el personaje queda **de frente** (`facing: camera`) y estira ese brazo hacia
  él; nunca girado tres cuartos hacia él (con ese giro la derecha queda atrás y Muse pasa el guante a la otra).
- **El diálogo se escribe en su plano** (28-12-2026): cada frase del guion va literal en `timeline[].dialogue`
  del plano donde se dice (`{character, text}`). El compilador la escribe en ese plano tal cual; nunca la
  deduce de la acción. Un plano en el que alguien habla y no lleva su frase hace que el modelo se la invente
  (Muse copia palabras de la muestra de voz). Una acción por plano; como mucho dos personas por plano; nunca
  una mano sobre la otra.

## La hoja es sagrada (29-12-2026) — el físico sale de la imagen, nunca del texto

**Qué pidió el usuario:** «la hoja de referencia del personaje es sagrada, el modelo debe revisar las hojas
para ver cómo son los personajes. El texto debe decir la acción, encuadre, posiciones, qué lleva en cada mano,
cómo lleva los accesorios, si se quita las gafas…, pero la parte física debe sacarla de la hoja; para eso
indicamos en el prompt que el elemento tiene la @ImageN».

**Por qué:** en el clip 8 del E1 del Imperio, la memoria resumía a VOSS con otras palabras («black obsidian
plates with thin dark-gold seams, a long cape of filaments»): quitó la insignia del pecho, no decía dónde cae
la capa (salió como una melena) y Muse exageró el dorado. La hoja se envió, pero el texto la contradecía.

- Con hoja adjunta, el compilador escribe solo «@ImageN is X: take the whole appearance from this sheet…».
  No describe cara, pelo, cuerpo, ropa ni colores, aunque la memoria o la ficha los tengan.
- Tú tampoco: ni en `description`, ni en `timeline`, ni en la memoria. Escribe la acción, el encuadre, las
  posiciones, qué hay en cada mano y cómo lleva cada accesorio (en qué lado, encendido, subido, quitado).
- Que el personaje que importa salga **grande al menos una vez** (plano medio o primer plano): pequeño en un
  general, el modelo no mira la hoja y dibuja uno genérico (VOSS en la puerta, delgado y sin capa).
- Sin hoja (el personaje de un solo plano, descrito sin @), el texto es lo único que hay: ahí sí se describe.

## Planos con memoria de escena (rama v5_memoria, 27-12-2026)

**Cuándo:** cuando el usuario pide planos de uno en uno con consistencia estricta (el objeto en la misma mano,
el decorado que no se mueve), o cuando lo fije en los ajustes. Es plano a plano (`clip_kind: "shot"`): un clip
por plano, con su propio fotograma de partida. Sin memoria, sigue valiendo «Escena montada».

**Por qué:** en la prueba de E1 S3 el guante cambió de mano entre clips. Cada fotograma se hizo por separado y
nadie los comparaba. Con la memoria, los 3 planos de la escena mantuvieron el guante en la misma mano, el
decorado y el visor rojo (Muse, ~1,64 $).

**Cómo funciona:**
- **Continuidad** (`transition: "continue"`, mismo encuadre y la acción sigue en el mismo instante): el plano
  arranca en el último fotograma del anterior. Úsala poco: solo si la acción cruza el corte.
- **Corte** (`transition: "cut"`) y **primer plano de la escena**: NO se usa el último fotograma. Dedalo
  compone un fotograma de partida desde la memoria (plató, fichas de los personajes en cuadro, hojas de sus
  objetos, encuadre y «así empieza») y lo envía al vídeo como primer fotograma. Los cortes no dependen unos de
  otros: se generan en paralelo.

**Paso a paso, escena por escena:**
1. `set_scene_memory` con TODO lo que no cambia en la escena, **en inglés** (salvo los @alias):
   - `layout`: qué hay a la izquierda, al centro y a la derecha, y «nothing else in the room».
     **Dentro de un vehículo o delante de un mueble** (cabina, coche, puesto de mando, escritorio), di también
     qué hay DETRÁS de quien está sentado: «behind his seat only the armoured seat back, headrest and the rear
     canopy with sky, no gauges». Si solo dices lo que tiene delante, en los planos de lado o de tres cuartos
     Muse y HappyWan ponen el panel de instrumentos a su espalda (E2 de «Fuera de su tiempo», 02-01-2027).
   - `light` y `camera_axis`: la cámara siempre del mismo lado («the door is always on the LEFT of the frame»).
     El compilador añade al eje que lo que el decorado pone delante de alguien nunca pasa a su espalda.
   - Por personaje: `state` (visor rojo, gafas subidas a la frente), `start` (dónde está al empezar) y `props`
     con `how`. `wardrobe` solo si no tiene hoja o para decir un LADO («copper plate on the LEFT shoulder»).
   - **La mano, por su POSICIÓN EN PANTALLA**, no solo «derecha/izquierda» del personaje: «ONE gauntlet only,
     on his RIGHT hand, always; facing the door this is his hand closest to the door, on the LEFT side of the
     frame. His other hand is bare skin.» Si no, el modelo de imagen lo pone en la otra mano.
2. `plan_shots` con `clip_kind: "shot"` en cada plano y, por plano:
   - `framing`: el encuadre **en inglés** («medium shot of @elian from the workbench side: the round window
     behind him, the door off-screen on the LEFT»). Un general como mucho por escena; si repites encuadre,
     escribe el mismo texto (el segundo usa el fotograma del primero como guía de cámara).
   - `description`: la ACCIÓN del plano (≤ 40 palabras), con @alias.
   - `characters`: todos los que se ven (sus fichas viajan aunque la descripción no los nombre).
   - `start_context` («así empieza»), en inglés, cuando el plano no empiece como acabó el anterior: dónde
     está cada uno y qué hace cada mano en el PRIMER instante. El fotograma se hace de ese instante, no de la
     acción: si el plano consiste en levantar la mano, aquí la mano está todavía abajo.
   - `last_frame_context` («así termina») en todos: es el «así empieza» por defecto del plano siguiente.
   - El primer plano de cada escena, `"cut"`.
3. Antes del vídeo, los fotogramas: el usuario los revisa (sobre todo las manos y los objetos). Si uno falla,
   corrige la memoria o el `start_context` (se recompone solo) y vuelve a generar ese plano.

## Escena montada (por defecto, 26-12-2026): cómo se planifica ahora

**Esta sección manda sobre el resto del documento.** Las secciones 0-7 y el repaso de coherencia vienen de
cuando cada clip era un solo plano: sus reglas de oficio (encuadre, eje, miradas, manos, luz, accesorios,
estados, nada aparece de la nada…) siguen valiendo **para cada plano dentro del clip**. Donde choquen con lo
de aquí, gana esto (resumen en «Qué cambia respecto a plano a plano», al final de esta sección).

### Qué es

Como Buzzy (micro-drama) y WaveSpeed: los modelos de vídeo actuales (Muse, HappyWan, Seedance, Kling)
generan **un solo vídeo con varios planos y cortes dentro**. Como lo hacen todo de una vez, mantienen la
cara, el decorado, las posiciones y la luz entre planos mucho mejor que con un clip por plano. Cada clip
(`clip_kind: "scene"`, el valor por defecto) es **una escena del guion, o un tramo de ≤ 15 s** de una
escena larga, con **2-6 planos dentro** que el modelo corta solo en los segundos que le marcas.

Probado el 26-12-2026 (taller de Elian, 15 s, 5 planos, 3 frases): Muse cortó a 3,0 / 7,0 / 9,4 / 12,5 s
para un plan de 3 / 7 / 9,5 / 12,5; HappyWan hizo también los 5 planos. Los dos mantuvieron el decorado
de la hoja y el eje, y dijeron las tres frases exactas, cada una en su plano.

### Paso a paso, escena por escena del guion

1. **Lee la escena del guion entera** (objetivo, conflicto, cambio, beats, diálogo) y decide su
   **intención**: qué tiene que sentir o entender el espectador al acabar. Gobierna los encuadres.
2. **Presupuesta el tiempo.** Suma lo que necesita cada beat: el diálogo a **~2,5 palabras/s** (más 0,3 s
   entre réplicas) y cada gesto o reacción sin habla 1,5-3 s. Añade **~1 s de silencio al final** del clip.
3. **Parte la escena en clips de ≤ 15 s** (casi siempre de 8 a 15 s; nunca por debajo del mínimo del
   modelo). Corta entre beats, nunca en mitad de una réplica, y mejor en un momento de pausa (una mirada,
   un gesto) que en plena acción. Una escena corta = un clip.
4. **Elige la cobertura de cada clip** (qué planos y en qué orden), con 2-6 planos de **1,5 a 4 s**:
   - **Situar**: el primer clip de una escena puede abrir con un plano general o medio de conjunto corto
     (2-3 s) que enseñe quién está y dónde. **Uno por escena**, no uno por clip.
   - **Diálogo = plano y contraplano**: cada réplica en el primer plano o plano medio corto de quien
     habla (o sobre el hombro del que escucha). Ya no hace falta un plano de dos para que la continuidad
     aguante: el modelo lo hace todo junto. Un plano de dos sirve para un intercambio rápido o para ver la
     relación.
   - **Reacción**: el primer plano de quien escucha después de una frase con peso.
   - **Inserto o detalle**: el objeto que importa en el momento en que importa (el guante que se enciende).
   - **Cierre**: el plano que deja el estado del «así termina».
   - Cada plano con **otro tamaño** que el anterior (general, medio, primer plano, detalle) y **desde el
     mismo lado del decorado**: cada ángulo nuevo obliga al modelo a rehacer la habitación, y ahí mueve la
     puerta, la ventana o el asiento. Casi todos medios, primeros planos y detalles.
   - **3-4 planos** es lo que mejor sale; 5-6 solo si la escena lo pide de verdad.
5. **Escribe cada plano** en `timeline` (ver «Campos», abajo): su encuadre en `shot` y lo que pasa en
   `action`. **Una frase por plano como mucho**, y que quepa en su duración.
6. **Une los clips de una misma escena** (`transition`). El criterio es **si la acción cruza la unión**, no
   si el encuadre es el mismo (dentro de cada clip hay contraplanos igual):
   - `continue` cuando la acción sigue en el mismo instante: alguien a mitad de un gesto o un movimiento,
     dos personajes en contacto (Oren sujetando la muñeca de Elian del clip 5 al 6). El clip arranca en
     el último fotograma del anterior, así que su **primer plano sigue desde el «así termina»** (mismo
     encuadre, ~2 s) y a partir del segundo ya corta a donde quiera. Fija posiciones y decorado: en la
     prueba del 27-12-2026 la unión no se notaba y la puerta, la estantería y los tamaños se mantuvieron.
     Se genera en orden (cada clip espera al anterior).
   - `cut` cuando el clip siguiente abre en otro momento o con otro encuadre: el contraplano de quien
     habla después, una reacción, un salto de tiempo. El último fotograma del anterior viaja igual como
     referencia de continuidad (mismo decorado y posiciones, sin copiar su encuadre).
   - Mismo `axis` y misma luz en los dos. Escena nueva = `cut`.
7. **Escribe el «así termina»** de cada clip (una frase) y, antes de seguir, comprueba que el clip
   siguiente parte de ese estado.

### Campos de un clip de escena montada

| Campo | Qué poner |
|---|---|
| `clip_kind` | `"scene"` (por defecto; puedes omitirlo) |
| `description` | **La escena**, ≤ 35 palabras en español con `@alias`: dónde (`@alias` del sitio), quién sale y en qué lado del cuadro, qué pasa en conjunto y la luz. **Sin tamaños de plano ni cámara** (van en cada plano) y sin describir la habitación (la pone la hoja del sitio) |
| `axis` | El eje en una frase: dónde está la cámara y quién queda a cada lado. El mismo en todos los clips de la escena; el compilador pide mantenerlo en todos los planos |
| `timeline` | **Los planos**: 2-6 tramos `{from, to, shot, action}` seguidos de 0 a la duración, cada uno de 1,5-4 s |
| `timeline[].shot` | El encuadre **en inglés**, ≤ 10 palabras: tamaño, ángulo y cámara. Puede llevar `@alias` («Close-up of @bibo, static») |
| `timeline[].action` | Lo que pasa en ese plano, ≤ 15 palabras en español con `@alias`: un gesto, una mirada, una reacción, con 1-2 personajes como mucho. Sin la frase (va en `dialogue`). **La emoción, por lo que se VE**: ojos, boca, cuerpo («los ojos muy abiertos y la boca entreabierta, se inclina hacia el cristal, en shock y fascinado»). Nunca solo «sin entender nada» ni «con la boca cerrada»: sale como tristeza o ensimismamiento (Jack sobre el Nueva York de 2026 parecía apenado en vez de en shock, E2, 02-01-2027). Una revelación (otra época, algo imposible) pide shock y fascinación visibles |
| `timeline[].dialogue` | **Lo que se dice en ese plano**, literal y en orden: `[{character: "Bibo", text: "¿Tiene arreglo, Elian?…"}]`. Toda frase de diálogo del clip va en el plano donde se oye; el compilador la escribe ahí (`Bibo says: "…"`) |
| `lines` | Solo la **voz en off** (la pone el montaje), cada frase con `beat`: el plano en el que se oye, uno en el que nadie hable en cuadro (la radio de quien no sale, ver `14-dialogo-y-voz.md` 5b). El diálogo no va aquí: va en el `dialogue` de su plano |
| `duration_seconds` | La suma de los planos, ≤ 15 s |
| `camera_motion` | **No se usa** (se ignora): la cámara de cada plano va en su `shot` |
| `characters` / `props` / `wardrobe` / `location` | Todos los que salen en algún plano del clip, como siempre |
| `last_frame_context` | Cómo queda el último plano, una frase de ≤ 25 palabras |
| `transition` | Ver el paso 6 |
| `sound`, `on_screen_text`, `audio_mode`, `requires_lip_sync` | Como siempre (sin música; el rótulo no se envía al modelo) |

**Vocabulario del encuadre (`shot`)** — en inglés, porque así lo entienden mejor los modelos:

| Lo que quieres | `shot` |
|---|---|
| Situar, plano general | `Wide shot, three-quarter angle, static` |
| Dos personajes | `Two-shot of @a and @b, static` |
| Plano medio | `Medium shot of @a, static` |
| Plano medio corto (pecho) | `Medium close-up of @a, static` |
| Primer plano | `Close-up of @a, static` |
| Sobre el hombro | `Over-the-shoulder of @a toward @b, static` |
| Detalle de un objeto | `Insert of @objeto, slow push-in` |
| Acercamiento lento | `Medium shot of @a, slow push-in to a close-up` |
| Contrapicado / picado | `Low-angle medium shot of @a` / `High-angle wide shot` |

Casi siempre `static`; como mucho un movimiento lento (`slow push-in`, `slow pan`) en uno o dos planos.
Más vocabulario en `10c-encuadres-y-angulos.md` (la columna en inglés).

### Ejemplo completo: una escena del guion en un clip

```
clip_kind: "scene", scene_id: "S1", beat_ids: ["S1.B1", "S1.B2", "S1.B3"], duration_seconds: 15,
transition: "cut"
description: "De noche en el @taller_elian, bajo la lámpara: @elian, sentado a la izquierda ante el banco,
  repara el @juguete_bibo con el @guante_resonancia; @bibo le mira desde su taburete a la derecha,
  retorciendo su bufanda."
axis: "La cámara junto a la puerta, mirando hacia la ventana redonda; @elian ante el banco a la izquierda
  del cuadro, @bibo en su taburete a la derecha."
timeline:
  0-3      shot "Wide shot, three-quarter angle, static"
           action "@elian gira el bailarín roto bajo la lupa; @bibo se inclina hacia él."
  3-7      shot "Close-up of @bibo, static"
           action "@bibo mira a @elian, preocupado, retorciendo la bufanda."
           dialogue [{character: "Bibo", text: "¿Tiene arreglo, Elian? Es el favorito de mis crías."}]
  7-9.5    shot "Insert of @guante_resonancia on the toy, slow push-in"
           action "Los filamentos del guante se encienden en turquesa sobre el engranaje."
  9.5-12.5 shot "Medium close-up of @elian, static"
           action "@elian levanta la vista hacia @bibo, con media sonrisa."
           dialogue [{character: "Elian Vale", text: "Todo tiene arreglo, Bibo. Casi todo."}]
  12.5-15  shot "Medium shot over the bench toward @bibo, static"
           action "El bailarín gira solo sobre el banco; @bibo salta de alegría, con las orejas brillando."
           dialogue [{character: "Bibo", text: "¡Baila! ¡Ha vuelto a bailar!"}]
last_frame_context: "@bibo a la derecha, sonriendo con las orejas brillando; el bailarín girando sobre el banco."
sound: "Lluvia en la ventana redonda y tictac suave de mecanismos."
```

Una escena de ~25 s se parte en dos clips de ~12 s: el segundo con el mismo `axis`, `transition: "cut"`
(abre con otro encuadre) y su primer plano partiendo del «así termina» del primero.

### Lo que pone el compilador (no lo escribas)

El prompt sale en este orden: la escena (con quién sale, «cada uno una vez») → una línea de uso por cada
imagen de referencia y las voces → el estilo en una línea y el eje → `Shot n (a-b s): <encuadre>. <acción>.
<Nombre> says: "<frase>"` → el final → lo técnico: frases literales en su idioma y en su plano, quién no
habla, «cortes secos en esos tiempos, cada plano de otro tamaño desde el mismo lado del decorado; la
disposición, las posiciones, los objetos, el vestuario y la luz no cambian», sonido sin música, «sin
subtítulos, sin texto, sin logos». La línea de la localización lleva además su **disposición fija**
(`layout`, ver abajo). No escribas etiquetas de imagen, el idioma, la palabra «corte» ni reglas de montaje
en ningún campo.

### Breve y claro: el límite y cómo corregir un clip (27-12-2026)

La prueba que salió bien (el ejemplo de arriba) tenía **480 palabras** de prompt: la escena en 55, planos
de 10-15 palabras, el eje atado a lo que se ve en la hoja y una situación quieta. En el E1 de «El Imperio
Artificial», cada corrección AÑADÍA frases («siempre en el mismo taburete… sentado hasta el 9», «Ninguna
mano más») y el clip 5 llegó a 608: el modelo se perdió (puerta junto a la ventana, el robot entrando por
ella, Elian sentado en sitios distintos).

- **Unas 480 palabras como mucho.** Nada lo comprueba ya (el QA se retiró el 29-12-2026): mira el prompt
  compilado en «Debug» del clip. Reparto: descripción, planos, «así termina» y la parte fija de
  referencias, estilo y líneas técnicas (~280-320 con 5-7 referencias).
- **Corrige SUSTITUYENDO, no añadiendo.** Si un plano sale mal, reescribe ese plano en sus ≤ 15 palabras;
  no añadas una frase a la descripción para «recordárselo».
- **Sin horas en la descripción** («hasta el 9», «en el 2», «desde el 2,5»): lo que pasa en un momento va
  en el plano donde pasa. El compilador avisa.
- **En positivo**: «Ninguna mano más», «sin nadie más», «no other hands» nombran lo que no quieres y el
  modelo lo pinta. Di lo que sí: «solo @elian, con las dos manos visibles». El compilador avisa.
- **Acciones que el modelo sabe hacer.** Una mano que tapa, coge o esconde a la otra es de lo peor (salen
  manos de más): «la mete dentro de la chaqueta», «la esconde a la espalda», «la baja bajo la mesa». El
  compilador avisa. Entradas, cruces de la habitación y varios personajes moviéndose a la vez, igual:
  corta a un plano donde ya ha llegado.
- **Menos referencias**: quien sale un momento (Bibo escondido 2 s) resta fidelidad a todos los demás.
  Sácalo de la escena o déjalo para el clip de al lado.
- **La geografía sale de la hoja.** Mira la hoja del sitio antes de escribir el eje y los planos: si la
  puerta está en la pared opuesta a la ventana, «entra por la puerta de la derecha» la obliga a inventar
  una. Escríbelo una vez en la **disposición fija** de la localización (`update_location`, campo
  `layout`, una frase de ≤ 30 palabras: «Puerta metálica en la pared opuesta a la ventana redonda; mesa de
  cobre delante de la ventana; estanterías a la izquierda»). El compilador la pega a la referencia del
  sitio en cada clip y avisa si falta. Los planos y el eje no la contradicen.
- **Tamaños**: con dos o más personajes, el compilador añade «Heights: VOSS 2.4 m, Oren 2.1 m, Elian Vale
  1.8 m; keep these proportions in every shot», sacado de la complexión de cada ficha (avisa si falta).
  Cuando el tamaño importa (un autómata que domina a un humano), enséñalo en un plano: contrapicado o los
  dos de cuerpo entero en el mismo cuadro; no pongas al alto lejos y al bajo cerca.
- **Si el texto ya está bien y el fallo es azar**, regenerar la misma escena suele dar mejor resultado
  que reescribirla.

### Qué cambia respecto a plano a plano

| Tema | Plano a plano (`"shot"`) | Escena montada (`"scene"`) |
|---|---|---|
| Unidad | Un clip = un plano, toma continua | Un clip = una escena o un tramo de ≤ 15 s, con 2-6 planos |
| `description` | El plano (≤ 40 palabras, empieza por el encuadre) | La escena (≤ 35 palabras, sin encuadres) |
| Encuadre y cámara | Encuadre en `description`, cámara en `camera_motion` | Los dos en `timeline[].shot`, uno por plano |
| `timeline` | 1-2 tramos de una sola toma | 2-6 planos con su encuadre |
| Diálogo | Plano de dos por defecto; contraplano = otro clip | Plano y contraplano dentro del clip, una frase por plano |
| Corte dentro de la escena | Clip nuevo con `cut` | Lo hace el modelo dentro del clip |
| Cortes detectados en el vídeo | «Corte escondido» = fallo | Esperados; no se avisan |

**Plano a plano** queda para repetir un plano concreto, un plano secuencia o un Start & end frame. Para
esos, las reglas de la sección siguiente y las de 1-6 tal cual.

## Planificar como Buzzy (v5, 26-12-2026): reglas de cada plano (también dentro de una escena montada)

El modelo de vídeo sigue las IMÁGENES de referencia mucho más que el texto. Cuanto más texto espacial,
más se contradice y más se inventa (con ~2.400 palabras Muse rehacía el decorado; con ~200 acertaba).
Así que cada plano es corto y sencillo, y el prompt también:

1. **Referencias, cada una con su uso.** Nombra con `@alias` a quien sale, el sitio y el objeto que importa:
   el compilador pone «usa su cara, pelo y ropa; no uses el fondo blanco ni la hoja» y «usa el sitio, no la
   cuadrícula». La hoja de la localización ya enseña el sitio: **no lo describas** en cada clip; lo que
   tiene que estar siempre en su sitio (puerta, ventana, mesa) va UNA vez en su disposición fija (`layout`).
2. **El eje en una frase** (`axis`), la MISMA en toda la escena: dónde está la cámara y quién
   queda a cada lado. «La cámara al sur del banco de trabajo; @elian a la izquierda, @bibo a la derecha.»
   No cruces el eje: si hace falta el otro lado, un plano de transición o un detalle en medio.
3. **Texto corto.** Escena montada: la escena en ≤ 35 palabras y cada plano en ≤ 10 (encuadre) + ≤ 15
   (acción). Como WaveSpeed (~210 palabras de prompt con una sola referencia): cuenta poco y fácil de rodar. Plano a plano: descripción ≤ 40 palabras con tamaño y ángulo, quién y en qué lado, qué hace,
   el objeto que importa y la luz (las mismas palabras en toda la escena).
4. **Una acción por plano, de las que el modelo sabe hacer** (mirar, girarse, apagar una luz, coger un
   objeto; los insertos de manos u objetos casi siempre salen bien). Las interacciones físicas entre dos
   personajes (agarrar, empujar, tapar) son lo más arriesgado: en un plano corto y cerrado, o como inserto.
   **Como mucho 2 personajes por plano**; los demás, fuera de cuadro o en otro plano. **Como mucho 4
   imágenes de referencia por clip** (el clip 1 del E1, que salió muy bien, llevaba 2; los que fallaron,
   5-7): quien sale un momento, al clip de al lado.
5. **Cobertura cerrada.** ~90 % planos medios, primeros planos y detalles; **un** plano general como mucho
   por escena, al principio, corto y con la cámara quieta o lenta. Nunca de frente: tres cuartos, a
   35-45°. No pongas seguidos dos planos del mismo tamaño.
6. **Nadie entra ni sale de cuadro durante un plano.** Si alguien llega, corta a un plano donde ya está
   (o enséñalo con un sonido o una mirada fuera de cuadro y corta).
7. **Cámara corta**, casi siempre fija o un movimiento lento: en `shot` (escena montada) o en
   `camera_motion` (plano a plano, ≤ 12 palabras). Nada de movimientos largos que descubran la habitación.
8. **«Así termina» en una frase** (≤ 25 palabras): quién, en qué lado, postura y qué tiene en las manos.
9. **Encadenar dentro de la escena** (paso 6): `continue` si la acción cruza la unión (el último fotograma
   es el primero del clip); `cut` si se abre en otro momento o encuadre (el último fotograma viaja como
   referencia de continuidad).

Nada comprueba estas reglas (el QA, avisos fijos incluidos, se retiró el 29-12-2026): escena de ≤ 15 s y
≤ 35 palabras, planos de ≤ 15 palabras, ≤ 4 imágenes de referencia, ≤ 2 personajes por plano, cada plano
con su encuadre, ≥ 1,5 s y distinto del anterior, ≤ 6 planos, con eje, nadie entra ni sale, sin horas en
la descripción ni frases en negativo sobre manos o personas, localización con disposición fija.
Escríbelo bien a la primera.

## Antes de planificar

Comprueba que tienes (si falta algo, resuélvelo antes):

- El episodio con **guion estructurado aprobado** (`script_doc` con `status: "approved"`). Ver
  `references/06b-sala-de-guion.md`. El guion tiene escenas con objetivo, conflicto, cambio, beats
  y diálogo. `plan_shots` lo exige aprobado y planifica DESDE las escenas y beats.
- Los **límites del modelo** de vídeo elegido en el paso 7 (`get_production_settings`): duración
  mínima y máxima por clip. `plan_shots` estampa ese proveedor/modelo/resolución/ratio en CADA clip
  que crea: desde ahí, el clip es el único dueño de su producción (ver `07-produccion-md`).
- Los personajes, localizaciones y objetos del episodio **con su hoja de referencia**.

## 0. Planificar desde el guion estructurado (nuevo flujo)

Ahora el guion del episodio (`script_doc`) ya está escrito y aprobado ANTES de planificar. El guion
tiene escenas con beats; tu trabajo es **convertir esos beats en planos**.

**Cada plano lleva:**
- `scene_id`: id de la escena del guion (S1, S2…).
- `beat_ids`: ids de los beats del guion que cubre este plano (S1.B1, S1.B2…). Un plano puede cubrir
  varios beats seguidos de la misma escena.

**El diálogo sale de los beats:**
- Beat con `dialogue` donde `on_screen: true` → línea de diálogo en el clip (con labios).
- Beat con `dialogue` donde `on_screen: false` → narración en el montaje (voz en off, TTS aparte).

**Cobertura de beats:** todos los beats del guion deben quedar cubiertos por algún plano. `plan_shots`
lo comprueba y avisa de los beats sin cubrir.

**Estados de continuidad:** el primer plano de cada escena hereda `states_start` de la escena como
`continuity_states` del plano (el compilador lo usa para saber qué hoja adjuntar).

**El estado se mantiene entre cortes de la misma escena.** Un `cut` cambia la cámara, no al personaje:
si en un plano lleva las gafas sobre los ojos, la máscara colgando o el casco puesto, los planos
siguientes de la escena lo describen igual hasta que un tramo lo cambie a la vista («se sube las gafas a la
frente con la mano izquierda»). No lo cambies para que el plano quede mejor («con los ojos al descubierto»).
Si lo necesitas, haz que ocurra en la acción. Describe la posición sin ambigüedad: «gafas bajadas **sobre
los ojos**», «gafas subidas **en la frente**» o «gafas **colgando al cuello**», nunca solo «gafas bajadas»
ni «gafas puestas» (las gafas subidas sobre el casco también están «puestas»).
Ejemplos reales del E1 de «Fuera de su tiempo»: el clip 2 puso las gafas «bajadas y colgando al cuello» tras
un clip 1 con las gafas sobre los ojos, y Jack aparecía con ellas quitadas sin tocarlas. El clip 17 decía
«con las gafas de vuelo puestas» y el modelo las dejó subidas en el casco, como en la ficha; el 18
empezaba con ellas sobre los ojos y se las subía.

**La ficha tira del accesorio.** Si la hoja de referencia muestra el accesorio en una posición (gafas
subidas en el casco), el modelo de vídeo tiende a copiarla. Cuando el plano lo necesite en otra posición,
dilo explícito en la descripción **y** en «así termina» («gafas bajadas sobre los ojos, los cristales
tapándolos»).

**Accesorios en TODOS los planos del personaje.** En cada plano en que salga un personaje con un accesorio
que se pone y se quita (gafas, máscara, casco, capucha, sombrero), escribe su posición en la descripción
**y** en `continuity_states` (también en los cortes, no solo en el primer plano de la escena). Un plano sin
esa frase deja decidir a la ficha. Si la mayoría de los planos lo necesitan en una posición distinta de la
ficha, propón al usuario una variante de vestuario con esa posición («Equipo de vuelo · gafas sobre los
ojos»; una hoja nueva, de pago) y elígela en `wardrobe_looks`: la imagen manda más que el texto.

**Plano a plano: clips largos con una sola cámara.** (En una escena montada, los cambios de encuadre van en sus planos y el clip dura ≤ 15 s.) Un clip puede durar lo que
admita el modelo (Muse hasta 30 s) si es una toma continua. En los largos, el modelo tiende a meter un
corte oculto cuando la cámara no está clara o el guion pide encuadres distintos: en el clip 1 (9 s) del E1
de «Fuera de su tiempo» Muse cambió de encuadre a los 4 s y le subió las gafas a Jack. Fija una sola
posición o un solo movimiento de cámara para todo el clip, no pidas en un tramo algo que obligue a otro
encuadre y repite el estado de los accesorios en los tramos largos.

**Lo que cambia durante el clip, dilo con su segundo** (en la descripción o, en una escena montada, en la acción del plano en que pasa). Si el modelo corta a mitad de
la toma, rehace la escena leyendo la descripción, no lo que ya ha pasado en el vídeo. Por eso una
descripción que pinta el estado inicial como fijo («una roca gris enorme») devuelve la roca entera
después del corte. Escribe el cambio: «una roca gris enorme, que @rai parte en dos en el segundo 2 y que
queda partida, con sus dos mitades en su sitio, hasta el final». Vale para todo lo que se rompe, se abre,
se enciende, se mancha o cambia de sitio. Ejemplo real: clip 1 (14 s, Muse) del E1 de «Puño de Tormenta».
Muse cortó a los 8,8 s y la roca volvió a estar entera, con Rai en otra pose.

**Cada clip empieza como termina el anterior, también el decorado.** Antes de escribir un clip, lee el
«así termina» (`last_frame_context`) del clip anterior si pasa en el mismo lugar y sin salto de tiempo. Da
igual que haya un corte de cámara o un cambio de escena. Lo que había al terminar sigue ahí: los
destrozos (cráteres, grietas, muros rotos), los objetos y dónde están, el fuego, el humo, lo que cada uno
lleva en la mano, el vestuario y las heridas. Y al revés: **nada nuevo aparece sin que se vea pasar.** Si
un clip da por hecho algo que el anterior no muestra al terminar, ese cambio tiene que ocurrir en pantalla
en el clip anterior (en su timeline, con su segundo) y quedar en su «así termina», o crearse en este mismo
clip. Ejemplo real: E2 de «Puño de Tormenta». El clip 13 tenía el relámpago y el golpe, pero su «así
termina» dejaba el suelo del ring entero, solo con piedras caídas y humo. El clip 14 abría con un cráter en
forma de rayo y Rai de pie en el fondo. Nadie vio formarse el cráter. Lo correcto: en el 13, el relámpago
revienta el suelo bajo Rai en un cráter en forma de rayo, y el «así termina» lo muestra con Rai dentro.

Al terminar de planificar un episodio, repasa cada pareja de clips seguidos en el mismo lugar: el «así
termina» del primero frente a la descripción del segundo. Nada lo comprueba después (el QA se retiró el
29-12-2026): lo que no cuadre aquí sale así en el vídeo.

**Lo que alguien señala o mira tiene que estar en el cuadro desde el principio.** Si un tramo pide
señalar algo que aún no se ha visto («señala el estadio flotante»), el modelo recompone el plano entero
para que quepa, y eso es un corte. En la descripción, ponlo visible desde el primer fotograma, con su
sitio en el cuadro: «el estadio flotante, pequeño pero bien visible desde el primer fotograma, arriba a la
izquierda».

**Al terminar cada clip de plano a plano, el motor busca cortes escondidos** (gratis, con FFmpeg; en una escena montada los cortes son los suyos y no se avisan). Es un salto de imagen
aislado en un fotograma con la toma quieta antes y después. Si lo encuentra, la ficha del plano avisa
«Posible corte escondido a los X s» y el aviso del lote lo menciona. Díselo al usuario con el segundo y
propón recortar el clip en el montaje (si lo bueno está antes del corte) o rehacerlo con la descripción
corregida.

**Manos y brazos unidos a su dueño.** No pongas en primer término la mano de alguien cuyo cuerpo queda
fuera de cuadro o detrás («en primer término a la izquierda, la mano de @jack en el acelerador» con Jack de
tres cuartos en el centro): el modelo la dibuja suelta y parece de otra persona. Encuadra de forma que el
brazo se vea salir del cuerpo, o deja la mano fuera. En un lugar de una sola persona (cabina de una plaza)
dilo en la descripción: «solo @jack en la cabina, nadie más». Ejemplo real: clip 9 del mismo episodio.

**No acabes un clip encadenado en blanco o negro total.** Un fotograma todo blanco (destello) o todo negro
no lleva ninguna información de postura ni de encuadre: el clip siguiente se lo inventa y repite el gesto
(clip 19: Jack volvía a taparse los ojos). Termina en el destello con la silueta y la postura visibles y
haz que el siguiente empiece en esa postura, o resuélvelo con un corte y el fundido en el montaje.

**Rótulo:** el primer plano de cada escena hereda `on_screen_text` de la escena (si lo tiene).

## 1. De los beats a los clips

Los beats ya están escritos en el guion. Tu trabajo es decidir cuántos beats van en cada clip.

**Escena montada (por defecto):** un clip por escena, o por tramo de ≤ 15 s, con un plano por beat o
réplica: ver el «Paso a paso» del principio. Lo que sigue en esta sección («Un clip = un plano», la
conversación en un plano de dos, las duraciones largas) es solo para **plano a plano**; el presupuesto de
palabras por segundo vale para los dos.

**Un clip = un plano.** Mientras la cámara no cambie de posición ni de tipo de plano, sigue el mismo clip,
aunque pasen varios beats y hablen varios personajes: el clip dura lo que dura ese plano, hasta el máximo
del modelo (Muse 30 s, Seedance 2.5 30 s, Grok 15 s: mira `list_video_models`). Cuando el relato pide
**otro plano**, corta: ese clip acaba ahí y el siguiente empieza con el plano nuevo. No partas un mismo
plano en varios clips cortos ni alargues uno con relleno.

Cada corte es una ocasión de romper la continuidad (vestuario, accesorios, posturas, objetos en la mano,
luz) y no ahorra nada: el coste va por segundo. Por eso solo se corta con un motivo:

| Motivo para cortar a otro clip (= otro plano) | Por qué |
|---|---|
| Un **primer plano o un inserto con peso dramático** (la reacción que cambia la escena, el objeto clave) | El relato pide ver eso de cerca |
| Cambia la **posición o el movimiento de cámara** | Un movimiento por clip (ver `10-direccion-camara.md`) |
| Cambia el **contexto** (lugar, hora, salto temporal) | Empieza una escena nueva |
| La acción **supera la duración máxima** del modelo | Hay que partirla en clips encadenados |

**Conversación entre personajes que están juntos:** por defecto, **un plano de dos** (o de grupo) con un
solo movimiento de cámara (acercamiento lento, paneo, plano fijo) en el que hablan todos, aunque sean
varias réplicas. El plano/contraplano (un clip por réplica) es la **excepción**: úsalo solo cuando una
réplica concreta necesite su primer plano. Que hable alguien fuera de cuadro no obliga a cortar: mejor
encuadrar a los dos. Con varias voces en el mismo clip, cada frase va atada a su cara y su voz, con sus
segundos (el compilador lo hace): escribe en cada tramo quién habla y quién escucha.

| Lo que cuenta el plano | Duración |
|---|---|
| Conversación de dos o de grupo, monólogo, acción continua, pelea, persecución, paseo | **Larga**: todo lo que dure el plano, 10-30 s |
| Primer plano de reacción, inserto, plano detalle, golpe de ritmo | **Corta**, 3-6 s (sin bajar del mínimo del modelo) |

En los clips largos sostén la identidad y el estado en el texto (punto 4 y accesorios, arriba), una sola
cámara clara para todo el clip y repite en los tramos largos quién está dónde.

**Duración del episodio.** Suma las duraciones de los clips: debe acercarse a la duración acordada en el
paso 6 (±15 %).

**La frase debe caber en el clip.** Presupuesto aproximado:

- Diálogo: **~2,5 palabras por segundo** → un clip de 8 s ≈ 20 palabras.
- Voz en off: **~2 palabras por segundo** → un clip de 8 s ≈ 16 palabras.
- Deja **~1 segundo sin habla** al principio de los clips encadenados (la pausa de enganche).

Si un parlamento no cabe, **no lo recortes: añade clips** del mismo personaje (desde un ángulo algo
distinto, o encadenado). Más diálogo ⇒ más clips. Recortar el texto es el último recurso.

## 2. Cómo se relaciona cada clip con el anterior (lo más importante)

Cada clip tiene una de estas tres relaciones con el anterior. Decídela de forma explícita en
`transition`:

### A · Continuación de toma (`transition: "continue"`) → encadenado

La misma toma sigue: mismo lugar, mismo momento, misma acción en marcha y un encuadre que puede
continuar el anterior. **El fotograma inicial de este clip es el último fotograma del clip anterior.**
El espectador no nota el corte.

Es la relación entre clips seguidos **cuando la acción cruza la unión** (mismo instante, mismo gesto en
marcha). Si el clip siguiente abre en otro momento o con un contraplano, `cut` (ver el paso 6 de
«Escena montada»).

Para que la unión no se note, la continuidad **se escribe** en los dos clips:

- **El clip A termina en una pose quieta y mantenible**, con la **cámara fija** en el último segundo
  (*"…se detiene junto a la ventana y se queda inmóvil, mirando fuera; la cámara se detiene"*). Si el
  clip A acaba con la cámara en movimiento, el B no puede empalmar.
- **El clip B empieza manteniendo exactamente esa pose durante un segundo** y después continúa la
  acción (*"Manteniendo la misma pose del fotograma inicial durante un segundo, ella apoya la mano en
  el cristal y…"*).
- Mismo vestuario y misma luz: no los cambies en el texto del clip B.

Los clips encadenados se generan **en orden**: el B no puede empezar hasta que el A haya terminado y se
haya extraído su último fotograma. El sistema lo hace solo; tú solo marcas la relación.

#### «Así termina» (`last_frame_context`): escríbelo en todos los clips

Al planificar no hay fotogramas, solo guion. Para que el clip B sepa de dónde parte, escribe en **cada**
clip cómo queda su **último fotograma**, en el campo `last_frame_context` (aparte de `description`; no
ensucies la descripción con esto). 1-3 frases con `@alias`:

- **quién se ve y dónde**: izquierda / centro / derecha, delante / al fondo;
- **postura**: de pie, sentado, tumbado; **qué tiene en las manos**;
- **los objetos que importan, contados**: *"queda UNA manzana en el plato"*;
- **quién ha salido de cuadro**.

*Ej.: "@dani sentado a la izquierda de la mesa con el móvil en la mano; @lucia de pie a la derecha,
apoyada en el respaldo; en el plato queda UNA manzana; @hugo ha salido por la puerta del fondo."*

**El clip B (continue) empieza exactamente en el «así termina» del A.** Su acción parte de ese estado:

- Quien ya está en cuadro **no entra, no llega y no se vuelve a sentar**. Si en el A Dani acaba sentado,
  el B no puede decir «Dani se acerca y se sienta»: el modelo recibe una imagen con Dani sentado y un
  texto que le hace llegar, intenta cumplir las dos cosas y **duplica al personaje** (uno sentado y otro
  andando) o lo hace saltar de golpe.
- **Una sola trayectoria por personaje y clip**, y nunca dos estados a la vez («sentado» y «llega»).
- Si el B necesita algo incompatible con ese estado (una entrada, otra postura, otro número de
  manzanas), tienes tres salidas: reescribir la acción del B desde el estado del A («Dani, ya sentado,
  se inclina hacia Marcos»), cambiar cómo termina el A, o hacer del B un **corte** (relación B) para
  que la entrada empiece desde fuera de cuadro.

El compilador abre el prompt del clip B con ese estado. Si cambias la acción de un clip, actualiza su
`last_frame_context` y revisa el clip siguiente si encadena con él.

#### Al generar: el último fotograma real

El modelo de vídeo no siempre obedece: el A puede acabar distinto de lo previsto. Al enviar un clip
continue, el sistema le pasa el **último fotograma real** del anterior como imagen de partida; el texto
sigue siendo tu «así termina». No hay comprobación automática de que el guion cuadre con ese fotograma
(se retiró con el QA el 29-12-2026): si el usuario ve que el A acabó distinto, adapta el B (`update_shot`),
pásalo a `cut` o regenera el A.

### B · Corte dentro de la misma escena (`transition: "cut"`)

Mismo lugar y momento, pero **otro encuadre** que no puede salir del último fotograma anterior: el
contraplano de un diálogo, un primer plano de reacción, un plano detalle de un objeto. **En una escena
montada estos cortes van dentro del clip** (son sus planos); entre dos clips de la misma escena, `cut` es
lo normal cuando el segundo abre con otro encuadre. El clip no
hereda ninguna imagen: arranca desde las **referencias** (hojas de personajes, lugar y objetos) y el lugar y
la luz escritos igual en la descripción, así que el lugar, la ropa y la luz siguen siendo los mismos. (Con un
modelo sin referencias, se compone antes un fotograma desde esas hojas.)

**El último fotograma del anterior va siempre como referencia (por defecto desde el 24-12-2026).** En
un corte dentro de la misma escena, el último fotograma REAL del plano anterior viaja como la última imagen
de referencia, etiquetada como «solo para continuidad: decorado, objetos, vestuario, luz y quién está a
qué lado; no es el primer fotograma ni el encuadre». Va con lo que el verificador vio en él, para que el
modelo no invente nada de lo que ya se vio. (En un `continue` ese fotograma es el PRIMER fotograma del
clip; en una escena nueva no va nada.) Obliga a generar la escena en orden. Se apaga por serie con
`production_settings.continuity_frame: "off"`. Por eso el guion del plano no debe contradecir el final
del anterior: el verificador lo compara con ese fotograma antes de enviar y para el envío si choca.

Úsalo para:

- El **primer plano de una réplica o una reacción con peso dramático** (no cada réplica: la conversación
  va por defecto en un plano de dos, ver «Un clip = un plano»).
- **Insertos y reacciones.**
- **Reanclar la identidad** tras una cadena larga (ver abajo).

### C · Escena nueva (`transition: "cut"`, otro lugar o momento)

Cambia el lugar, la hora o hay un salto temporal. El clip arranca desde sus referencias y no se arrastra
nada del clip anterior. Es la única relación en la que el clip puede "empezar desde otro sitio".

### Límite de encadenado

Cada eslabón de una cadena hereda una imagen comprimida del anterior, así que la cara y los detalles
se degradan poco a poco. **No encadenes más de 4 clips seguidos**: después, mete un corte (relación B),
por ejemplo un primer plano de reacción compuesto desde las hojas, que vuelve a fijar la identidad.

## 3. Diálogo, voz y lip-sync

Esta sección se quedó corta: ahora todo el detalle (líneas en `lines`, presupuesto de palabras por
segundo con los valores reales, lip-sync, el narrador como personaje, voz de la ficha y `audio_mode`
por clip) vive en `references/14-dialogo-y-voz.md`. Léela antes de escribir el habla de un episodio.

Lo mínimo para escribir la descripción del clip (desarrollado en el punto 6):

- **Varios hablantes en un clip, si salen todos en el encuadre.** Con `audio_mode: "references"`,
  hasta 2-3 personajes pueden conversar por turnos en el mismo plano (probado con Grok, Wiro y
  OpenRouter). Detalle y límites en `14-dialogo-y-voz.md`, punto 1.
- **Escena montada: plano y contraplano** dentro del clip, una frase por plano, en el primer plano o
  plano medio corto de quien habla. **Plano a plano:** la conversación va en un plano de dos con todos
  en cuadro, y se corta a un primer plano (relación B) solo en la réplica con peso dramático.
- El habla **no se escribe en `description`**: va solo en `lines` (`{kind, character, text}`), en el
  idioma de `series.language` (nunca asumas español). El compilador construye el bloque de diálogo/voz
  en off a partir de `lines`, no del texto de la descripción.
- Marca `requires_lip_sync: true` solo si el encuadre de ESE clip muestra la cara con claridad.

## 4. Identidad en cada clip

El fotograma inicial fija la cara, pero el modelo de vídeo puede derivar si el texto no la sostiene:

- Lista **siempre** en `characters` a los personajes que salen, en `location` el lugar si no es el
  dominante y en `props` los objetos clave. Sin eso, no se adjunta su hoja.
- Repite en el texto **2-3 rasgos clave** de cada personaje (color de pelo y de ojos, rasgo distintivo)
  **con las palabras de su prompt bloqueado**.
- Si un personaje tiene **vestuarios alternativos**, decide tú qué lleva en cada clip (ver
  «Vestuario en cada clip», abajo).
- En escenas oscuras, añade una luz que revele el rasgo: *"la luz de la antorcha le dora el pelo rubio"*.
  Sin ella, un rubio en penumbra se vuelve moreno.

### Mencionar elementos con `@alias`

Todo personaje, localización y objeto tiene un `alias` (slug único en la serie, ver `03-personajes.md`,
`04-localizaciones.md`, `05-objetos.md` y `elementos.md`). La forma **preferida** de referenciarlos en
`description` es mencionarlos ahí con `@alias` (*"@max mira a @maria mientras @laura entra en
@salon"*), en vez de (o además de) rellenar `characters`/`props`/`location` por nombre exacto: el
backend lee las `@menciones` del texto y mantiene esos campos sincronizados solo.

Si mencionas un `@alias` que no existe en el inventario de la serie (typo, o un elemento que todavía no
has creado), vuelve como aviso en la respuesta de `plan_shots`/`update_shot`. No lo ignores: crea el
elemento que falta o corrige el alias.

**Solo lo que la descripción nombra con `@alias` lleva imagen de referencia.** El compilador adjunta las
fichas de los elementos que la descripción menciona con `@alias`, y nada más: ni los de toda la escena, ni
los que estén en `characters` sin nombrar, ni los que solo aparecen en `timeline`. Tampoco cuenta a esos
en el recuento de personajes. Así:

- Si alguien **se ve** en el clip, nómbralo con su `@alias` en la descripción.
- Si **no se ve** (está fuera de cuadro, solo se le oye), no lo nombres con `@alias` ni lo pongas en
  `characters`: escribe *"alguien fuera de cuadro"*. Así no llega su ficha y el modelo no lo pinta.
- Un plano sin personajes (establecimiento, paisaje) solo lleva la imagen del lugar.

El compilador avisa si un personaje está en `characters` o en `timeline` sin `@alias` en la descripción.

### Vestuario en cada clip

Lo decides **tú, al planificar, a partir de lo que cuenta el clip**; no se lo preguntes al usuario. El
campo `wardrobe` del clip es lo que hace que se adjunte la hoja correcta:

| Lo que pasa en el clip | `wardrobe` | Hojas que se adjuntan |
|---|---|---|
| Lleva su ropa de siempre | Nada (omítelo) | La por defecto |
| Lleva un vestuario alternativo | `[{ character: "Max", looks: ["Armadura"] }]` | La de la armadura |
| **Se transforma durante el clip** | `[{ character: "Max", looks: ["default", "Armadura"] }]` (antes, después) | Las DOS: la de partida («at the START») y la de la armadura («at the END»), con una frase de transformación que pone el compilador |

- Usa los **nombres exactos** de los vestuarios de la ficha; `default` es el por defecto.
- **Transformación = dos hojas (29-12-2026).** Con solo la de la armadura, Muse inventaba la ropa de
  partida (Aristeo empezó con una túnica verde) y, mientras se encajaban las piezas, el cuerpo desaparecía
  (el tigre de Cástor fue una llamarada sin cuerpo). Con las dos, el modelo sabe de dónde parte y adónde
  llega; el compilador añade «las piezas se encajan una a una sobre el cuerpo visible; cara, pelo y cuerpo
  siempre sólidos». Cuenta 2 imágenes por cada personaje que se transforma: no metas más de dos
  transformaciones por clip y deja fuera objetos que no importen (tope de referencias del modelo).
- En la acción, escribe la transformación como un proceso visible y con cuerpo («el aura del tigre lo
  envuelve y las piezas de la armadura se le cierran sobre el quitón, de los pies al yelmo»), nunca como
  un destello que lo sustituye.
- **La ropa la pone la hoja, no el texto.** No enumeres prendas en `description` ni en `timeline`: el
  vestuario elegido en `wardrobe` ya adjunta su hoja, y una lista en el texto compite con ella. Si la
  lista sale a medias («el vestido azul y el chal gris»), el modelo la toma como el vestuario entero y
  quita lo que falta aunque esté en la hoja (E1, 21-12-2026: Eira salió sin delantal). Nombra una prenda
  solo cuando la acción la usa («se ajusta el chal», «se quita el yelmo») o cuando cambia (transformación:
  escribe el antes y el después).
- **El vestuario se mantiene** de un clip al siguiente hasta que la historia lo cambie: si en el clip 3
  se pone la armadura, los clips 4, 5… la llevan también (indícalo en cada uno).
- **Tras un clip de transformación, el siguiente es un corte** (`cut`): el clip nuevo arranca
  con la hoja del vestuario final. Encadenado, arrastraría los restos de la transformación.
- Si `plan_shots` avisa de que un vestuario no tiene hoja, díselo al usuario y propón generarla antes de
  producir (`generate_character_sheet` con `wardrobe_variant_name`).

## 5. Lugar y luz de una misma escena

No hay un texto de contexto aparte: la coherencia entre los clips de una escena sale de tres sitios.

- **Las referencias**: la localización (`location`, o la dominante del episodio) y las hojas de los
  personajes y objetos que salen.
- **El estilo de la serie**, que el compilador añade a cada clip.
- **La descripción**: escribe el lugar, el momento y la luz con **las mismas palabras** en todos los
  clips de la escena (*"bajo la parra de @patio, luz dorada de mañana"*). Si cambian a propósito (de día
  a noche, otro lugar), es una escena nueva (relación C).

## 6. Cómo escribir la descripción de un clip

**En una escena montada**, la descripción es la escena entera **sin encuadres** (dónde, quién y en qué
lado, qué pasa, la luz) y el encuadre de cada plano va en `timeline[].shot`: el punto 1 de la lista de
abajo («El encuadre, al empezar») pasa a cada plano; el resto (capas, quién y dónde, gestos, objetos, luz
con las mismas palabras) vale igual, repartido entre la escena y la acción de cada plano.

`description` es **la descripción de la escena**: lo que ve el usuario en el clip, y **nada más**. Es
corta y se lee como una escena, no como un prompt técnico. Todo lo demás va en su propio campo, y el
compilador lo añade al prompt en su sección.

### Antes de escribir: la intención del plano (solo para ti)

Antes de cada clip, decide en una frase **para qué existe**: qué tiene que sentir o entender el
espectador cuando acabe (*"que veamos que Ofión oculta algo"*, *"que el santuario impresione"*). No se
escribe en ningún campo, pero gobierna todo lo demás: el encuadre, la cámara, quién está en primer
término, qué gesto se ve y en qué segundo. Un clip sin intención clara sale bonito y plano: es lo que
separa una serie profesional de un vídeo generado.

### La descripción: español, un solo párrafo, en este orden

1. **El encuadre**, al empezar: tamaño de plano y ángulo, con lo que se ve (*"Plano medio corto, de
   pecho hacia arriba, en contrapicado suave, de…"*, *"Primer plano de…, la cara llena el cuadro"*).
   Es parte de la escena: dice qué ve el usuario. Vocabulario en `references/10c-encuadres-y-angulos.md`.
2. **La composición vertical por capas** (formato 9:16): qué hay en **primer término**, en el **término
   medio** y al **fondo**. La profundidad es lo que hace que un plano parezca cine: un hombro o una
   columna desenfocada delante, el personaje en medio, el lugar detrás. Deja libre el **tercio inferior**
   (ahí irán los subtítulos en el montaje) y no pongas caras ni objetos clave pegados a los bordes.
3. **Quién y dónde** (*blocking*), con sus `@alias` y el sitio de cada uno: izquierda, centro, derecha;
   delante o detrás; de pie o sentado; hacia dónde mira cada uno (a quién, a qué).
4. **La acción y la interpretación**, concreta y física: no *"está nervioso"* sino *"aprieta la taza con
   las dos manos y evita mirarla"*. Un gesto pequeño y visible vale más que un adjetivo.
5. **Los objetos que importan**, contados si el diálogo depende de ellos.
6. **El lugar, el momento del día y la luz**, con **las mismas palabras** en todos los clips de la
   misma escena (punto 5), y el **estado de la ropa** si cambia (mojada, rota, manchada): el vestuario
   en sí lo fija `wardrobe`. La hora del día **se describe con lo que se ve**, no solo con la palabra:
   *"amanecer: sol bajo tocando el horizonte, cielo naranja y rosa, sombras muy largas, el mar aún
   oscuro"*. Una palabra suelta («amanecer») pierde frente a la luz base del estilo y frente a la luz de
   la imagen de la localización (que suele ser de día): el 20-12-2026 un «amanecer dorado» salió a
   mediodía. Si la hora importa, repítela también en el «así termina».

**No escribas segundos** en la descripción («en los dos últimos segundos…»): el orden de lo que pasa va
en `timeline` y cómo queda el final en `last_frame_context`. Tampoco el **sonido** (va en `sound`) ni
ningún **rótulo** o texto en pantalla (va en `on_screen_text`).

### La línea de tiempo (`timeline`): qué pasa y cuándo

**En una escena montada la línea de tiempo son sus planos** (2-6, con `shot` y `action`, ver el principio
del documento). Lo que sigue sobre los tramos vale para la acción de cada plano; el «1 o 2 tramos» es solo
de plano a plano.

Plano a plano: cada clip lleva **1 o 2 tramos** (como mucho) que cubren su duración, sin huecos: `{from, to, action}` en segundos.
Cada tramo es **una acción visible** (un gesto, un movimiento, una reacción), con los `@alias` de quien
la hace:

```
0-2:  @aristeo deja la taza sobre la mesa y levanta la vista hacia @castor.
2-5:  @castor se inclina hacia delante, apoyando los codos, con media sonrisa.
5-7:  @aristeo aparta la mirada hacia el templo del fondo.
```

- **La frase va en el `dialogue` del tramo donde se dice**, literal (`{character, text}`), nunca dentro de
  `action`. El compilador la escribe en ese tramo tal cual: no la coloca por los verbos de la acción.
- El último tramo **termina en el «así termina»** (`last_frame_context`).
- En un clip encadenado, el primer tramo **parte del estado inicial**: nadie entra ni se sienta si ya
  estaba.
- Con cámara en movimiento, el movimiento acompaña a los tramos (*"la cámara se acerca mientras…"* va en
  `camera_motion`, no aquí).

### Rasgos de identidad que entran en la acción: nómbralos con su color

Cuando un tramo hace protagonista a un rasgo de identidad (un ojo que se alza, un pelo que se agita, un
tatuaje que brilla), **escribe su color en el tramo**: *"@ofion alza su ojo visible, verde esmeralda,
hacia el higo"*. Sin el color, el modelo lo rellena con el de quien tenga más cerca: el 20-12-2026 el ojo
verde de Ofión salió ámbar, el color de los ojos de Cástor, que estaba a su lado con el brazo delante.

Lo mismo con los **efectos** que tocan un rasgo (un destello en los ojos, un aura que tiñe el pelo):
escribe que el efecto **pasa** y el rasgo **vuelve** (*"un destello violeta le cruza la pupila y se apaga;
su ojo vuelve a verde esmeralda"*), y deja el rasgo normal en el «así termina», nunca *"con un destello en
la pupila"*. Mejor que el efecto no caiga en el último tramo, para que el final quede limpio para el
clip siguiente. El compilador ya pide que nadie cambie de ojos, pelo ni ropa, pero lo que escribes en
el tramo pesa más.

### El sonido (`sound`): efectos y ambiente, nunca música

Una o dos frases con el ambiente y los efectos propios del clip: *"viento entre columnas, gaviotas
lejanas, el tintineo de una taza al dejarla en la mesa"*. **Nunca música**: la música, los rótulos, los
títulos y los subtítulos van en el **montaje del episodio** (postproducción). El compilador añade siempre
«sin música de fondo» y **no se puede pedir música en un clip** (`music_override` ya no tiene efecto):
un clip lleva diálogo y efectos de sonido, nada más.

### El rótulo (`on_screen_text`): nunca dentro del clip

Si el clip necesita un texto en pantalla (*«GRECIA · SANTUARIO DEL EGEO»*, una fecha, un nombre),
escríbelo en `on_screen_text`. **No se envía al modelo** (los modelos escriben mal el texto y luego no se
puede corregir): se incrusta en el montaje. En la descripción, a lo sumo, deja el hueco limpio (*"cielo
despejado en el tercio superior"*). El compilador pide siempre «sin texto en pantalla».

### Lo que NO va en la descripción

| No escribas en la descripción | Va en | Dónde lo pone el compilador |
|---|---|---|
| El estilo visual, la época, «anime», «fotorrealista» | `set_visual_style` (de la serie) | VISUAL STYLE, al principio de cada clip |
| El movimiento de cámara («travelling», «cámara fija», «zoom», «paneo») | `camera_motion` (plano a plano) o `timeline[].shot` (escena montada) | CAMERA, justo detrás del estilo / en cada plano |
| La pose mantenida del clip encadenado | — (la añade él si hay fotograma del anterior) | START STATE |
| El orden de lo que pasa, los segundos | `timeline` | TIMELINE, detrás de la escena |
| El «así termina» | `last_frame_context` | END STATE de este clip, y START STATE del siguiente continue |
| Diálogo y voz en off | `lines` | DIALOGUE / VOICE-OVER |
| Ambiente y efectos de sonido | `sound` | SOUND (siempre sin música) |
| Rótulos, títulos, subtítulos | `on_screen_text` | No se envía: se incrusta en el montaje |
| Etiquetas de modelo (`Image 1`, `<IMAGE_0>`), el idioma, «misma cara que la referencia» | — | Las pone él |

El encuadre dice **qué se ve** y va en la descripción; el movimiento dice **qué hace la cámara** y va
en `camera_motion`. La cámara va **justo detrás del estilo** porque los modelos ignoran lo que va al
final: el 16/17-12-2026, el mismo clip con «truck right» en Seedance 2.5 Reference hizo el movimiento
con la cámara detrás del estilo y se quedó quieto con la cámara detrás de la descripción. Si la
descripción trae el movimiento («travelling», «cámara fija», «zoom»…), el compilador avisa: quítalo, o
se contradirá con `camera_motion`. Si trae un rótulo, también avisa: pásalo a `on_screen_text`.

**La cámara, motivada.** Cada movimiento tiene un porqué ligado a la intención del plano: se acerca
cuando crece la tensión o alguien descubre algo; se aleja para aislar o revelar; acompaña a quien se
mueve; se queda fija cuando lo importante es la interpretación. Un movimiento sin motivo distrae.

### Lo que se ve debe cuadrar con lo que se dice

El modelo pinta la escena con la descripción, no con el diálogo. Si alguien dice «me como la última
manzana» y la descripción pone «un plato de manzanas», sale un plato lleno. Antes de cerrar cada clip:

- **Relee lo que da por hecho cada línea**: cantidades («la última», «las dos»), estados («la puerta está
  abierta», «se ha ido la luz»), lugares («aquí, en la cocina»), momentos («ya es de noche»), quién está
  y quién no («¿dónde está Hugo?» → Hugo no sale). Escríbelo igual en la descripción y en el «así
  termina».
- **Cantidades exactas y pequeñas**: *"sobre la mesa queda UNA sola manzana roja, ninguna más en
  cuadro"*. Los modelos cuentan mal a partir de 3; si la escena depende de una cantidad, que sea 1 o 2.
- **No llenes el plano de objetos sueltos** que puedan contradecir el diálogo: solo lo que la escena
  necesita.

### Quién habla, en qué sitio del encuadre

Para que no hable quien no debe ni se crucen las voces:

- **Cada hablante en un sitio fijo y distinto del encuadre**, escrito en la descripción: *"@dani a la
  izquierda, de pie; @lucia a la derecha, inclinada sobre la mesa"*. Mantén esas posiciones de un clip
  encadenado al siguiente.
- **El lado, siempre explícito y el mismo en toda la escena** (regla de los 180°). Con dos o más
  personajes, di quién está a la izquierda de quién, en la descripción y en el «así termina»: *"a la
  izquierda @elian; a su derecha, entre él y la puerta, @oren"*. Nunca «a su lado», «junto a él» ni «los
  dos en el centro»: el modelo de vídeo elige un orden cualquiera, y tras el corte el plano siguiente los
  pone al revés. Un corte cambia el encuadre, no el lado de cada uno; solo cambia si la cámara pasa al
  otro lado o alguien cruza a la vista, y eso se escribe.
- **Corte en movimiento.** El plano que sigue a un corte en la misma escena arranca donde y como acaba
  el anterior: mismo sitio del decorado y misma energía. Una acción brusca que cambia a alguien de sitio
  (un empujón contra la pared, una caída) no puede aparecer ya hecha al empezar: o la empieza el plano
  anterior en su último segundo y este la continúa, o este la muestra entera desde la posición del
  «así termina», con un primer tramo de 2-3 s. Si el anterior debe acabar en tensión («forcejeando»),
  que su último tramo lo haga visible, no solo el «así termina».
- **Como mucho 2 hablantes** en una conversación importante; 3 solo en planos de conjunto. Nunca dos
  personajes muy parecidos (mismo sexo, pelo y ropa) hablando en el mismo clip.
- Para que se sepa quién dice cada frase en un plano de dos: cada uno en su lado del cuadro, de perfil o
  de tres cuartos con la boca visible, y en cada tramo quién habla y quién escucha. Un primer plano
  (relación B) solo para la réplica clave.
- Con varios hablantes, **voz por referencia** (`audio_mode: "references"`).

`description` es la escena — **nunca** el habla: el diálogo y la narración van solo en `lines` (ver «Qué
escribes tú y qué monta el compilador» más abajo y `references/14-dialogo-y-voz.md`). Repetirlo en
`description` lo duplicaría. Tampoco el estilo visual, la época ni la música: el backend añade a **cada**
clip el estilo visual **guardado** de la serie (`set_visual_style`) y la música. Por eso el estilo tiene
que estar guardado antes de generar. Si no lo está, el compilador
solo puede usar el género como pista y avisa, y un clip sin personajes (un plano de establecimiento)
puede salir con otro estilo: fotorrealista en una serie de anime, por ejemplo.

## 7. Apertura y cierre del episodio

- **Episodio 1** (y cualquier cambio fuerte de mundo): abre con **1-2 planos de establecimiento** (en una
  escena montada, los primeros planos del primer clip, o un clip propio si va con voz en off y sin diálogo) (un plano
  general del lugar, luego el interior) con **voz en off** y el **rótulo de lugar/época en
  `on_screen_text`** (se incrusta en el montaje, nunca en el clip). Sin diálogo de boca.
- **Engancha en los 3 primeros segundos**: el primer clip abre ya con imagen fuerte y movimiento; nada
  de arranques lentos ni negros.
- **Último clip:** el cliffhanger. Corta en el pico de tensión, idealmente en un primer plano o una
  revelación a medias. Si el episodio lleva decisión, el último clip prepara la pregunta.

## Qué escribes tú y qué monta el compilador

En una escena montada, el prompt es el de «Lo que pone el compilador» del principio del documento. Lo que
sigue es el formato por secciones (`production_settings.prompt_style: "sections"`), solo para plano a plano.

Tú escribes `description` (la escena con su encuadre, capas y blocking, con `@alias`), `camera_motion`,
`timeline`, `last_frame_context`, `sound`, `on_screen_text`, `lines`, `requires_lip_sync`, `audio_mode`
y `wardrobe`. El compilador arma el prompt final **por secciones con título**, y cada una solo aparece si
aporta algo al clip (a un clip sin personajes no se le habla de personajes ni de voces):

1. **REFERENCES**: qué es cada imagen adjunta y qué debe conservar de ella (cara y ropa de un personaje;
   arquitectura de un lugar, sin copiar su encuadre; forma y color de un objeto) y qué voz usa cada uno;
2. **VISUAL STYLE**: el estilo guardado de la serie, solo lo que toca al clip (cómo se dibujan los
   personajes y sus efectos, solo si salen personajes);
3. **CAMERA**: `camera_motion`;
4. **START STATE** (solo en un continue): el fotograma real comprobado o tu «así termina» del clip
   anterior, con «nadie entra ni aparece dos veces», y la pose mantenida si lleva el fotograma;
5. **SCENE**: el recuento (quién sale, una sola vez cada uno) y tu descripción, con cada `@alias`
   sustituido por el nombre y la etiqueta del modelo;
6. **TIMELINE**: tus tramos, en segundos;
7. **END STATE**: tu «así termina»;
8. **DIALOGUE / VOICE-OVER**: cada réplica atada a la cara y a la voz de quien la dice, en su segundo
   (alineada con el tramo que nombra a quien habla), más el idioma, el orden de turnos, quién no habla
   (boca cerrada) y que no haya más habla;
9. **SOUND**: tu `sound` y «sin música de fondo»;
10. **CONSTRAINTS**: toma única sin cortes, sin texto en pantalla, misma cara y ropa de principio a fin,
    y lo que el estilo pide evitar.

Nunca escribas tú etiquetas de modelo (`Image 1`, `<IMAGE_0>`, `@Image1`, `Audio 1`), ni dupliques el
diálogo en `description`, ni restates el idioma o la voz — el compilador ya lo hace. Detalle completo,
con ejemplo, en `references/14-dialogo-y-voz.md` (punto 10). El payload exacto que se enviaría se ve en
la sección «Debug · payload» del clip o con `dry_run`.

## Campos de cada clip en `plan_shots` (plano a plano)

Para una escena montada, la tabla de campos está al principio del documento («Campos de un clip de escena
montada»).

| Campo | Qué poner |
|---|---|
| `description` | ≤ 40 palabras: tamaño y ángulo, quién y en qué lado del cuadro, qué hace, el objeto que importa y la luz breve, con `@alias`. Sin la habitación (la pone la hoja del sitio), sin segundos, sonido ni rótulos |
| `axis` | El eje de la escena en UNA frase, igual en todos sus planos: dónde está la cámara y quién queda a cada lado |
| `duration_seconds` | Dentro de los límites del modelo, según la acción y el texto |
| `characters` / `location` / `props` | Nombres exactos de los elementos que salen (o déjalos a las `@menciones` de la descripción) |
| `wardrobe` | Solo para personajes con vestuarios alternativos: cuál lleva cada uno (dos si se transforma) |
| `camera_motion` | En inglés y en ≤ 12 palabras: casi siempre «Static camera, tripod.» o un movimiento lento (nunca en la descripción) |
| `transition` | `continue` (encadenado) o `cut` |
| `requires_lip_sync` | `true` si alguien habla en pantalla, en un encuadre donde se le ve la cara |
| `lines` | La voz en off del clip (el diálogo va en el `dialogue` de su tramo) |
| `timeline` | 1 o 2 tramos `{from, to, action, dialogue}` de ≤ 20 palabras que cubren la duración: una acción visible por tramo, con `@alias`, sin la frase; lo que se dice, literal en `dialogue` del tramo donde se oye |
| `last_frame_context` | «Así termina» en una frase (≤ 25 palabras): quién, en qué lado, postura y qué tiene en las manos. En todos los clips; el siguiente continue parte de aquí |
| `sound` | Ambiente y efectos del clip, sin música |
| `on_screen_text` | Rótulo o texto en pantalla (lugar, fecha). No se envía al modelo: se incrusta en el montaje |
| `audio_mode` | Omítelo: las voces van **siempre por referencia** (`"references"`, la voz guardada de cada personaje). Si alguien que habla no tiene voz, diséñala antes de generar. Ver `references/14-dialogo-y-voz.md` |

`plan_shots` **reemplaza** todos los clips del episodio: pasa siempre la lista completa. Para corregir
un solo clip, usa `update_shot`.

Ver un episodio completo planificado en `examples/episodio-planificado.md`.

## Errores típicos

En una escena montada:

- Un clip por plano otra vez: si la escena cabe en ≤ 15 s, va en **un** clip con sus planos dentro.
- Encuadres o cámara en `description`: van en el `shot` de cada plano.
- Planos de menos de 1,5 s, más de 6 por clip o dos seguidos con el mismo encuadre.
- Dos frases en el mismo plano, o una frase que no cabe en su plano (~2,5 palabras/s).
- Un plano en el que alguien habla sin su frase en `dialogue`: el modelo se inventa lo que dice.
- Alguien que sale en un plano y no se nombra con `@alias` ni en la escena ni en ese plano: sin ficha.
- Cambiar el `axis` o la luz entre clips de la misma escena.
- Escribir «corte», «hard cut» o reglas de montaje en los campos: las pone el compilador.

Plano a plano:

- Cortar clips sin motivo en vez de aprovechar la duración máxima.
- Encadenar un contraplano: el clip B no puede empezar en la cara del otro personaje.
- Clip A que termina con la cámara en movimiento: el encadenado no empalma.
- Poner a hablar en un clip a un personaje que no sale en el encuadre (salvo la voz en off).
- Varios hablantes en un clip con `audio_mode: "model"`, o más hablantes de los que admite el modelo.
- Describir el lugar o la luz con palabras distintas en clips de la misma escena: salen distintos.
- Cadenas de más de 4 clips sin reanclar.
- Olvidar `characters` en un clip: el personaje sale con otra cara.
- Escribir en el texto que lleva la armadura sin indicarlo en `wardrobe`: se adjunta la hoja por
  defecto y el vestuario sale mezclado.
- Encadenar el clip siguiente a una transformación en vez de cortar.
- Un continue que hace entrar, llegar o sentarse a quien ya estaba en cuadro al final del clip anterior:
  sale duplicado.
- Olvidar el «así termina» (`last_frame_context`) de un clip: el siguiente no sabe de dónde parte.
- Un diálogo que da por hecho algo que la descripción contradice («la última manzana» con el plato
  lleno).
- Hablantes sin posición en el encuadre, o dos hablantes muy parecidos en el mismo clip.
- Escribir en la descripción el estilo o el movimiento de cámara («Plano medio fijo, cámara
  estática…», «travelling de avance…»): van en `set_visual_style` y `camera_motion`, y si además están
  en el texto se contradicen. El encuadre («Plano medio de…») sí va en la descripción.
- Escribir en la descripción el sonido, los segundos o un rótulo: van en `sound`, `timeline` y
  `on_screen_text`. Un rótulo dentro del clip sale con letras inventadas y no se puede corregir.
- Pedir música en un clip: va en el montaje del episodio.
- Un clip sin `timeline`, o con un solo tramo: el modelo reparte la acción a su aire y el final no
  coincide con el «así termina».
- Diálogo dentro de los tramos de `timeline`: se duplica con `lines`.
- Composición plana: todo en un mismo término, sin nada delante ni detrás, o caras en el tercio inferior
  (donde irán los subtítulos).
- Interpretación con adjetivos («está triste») en vez de gestos visibles («baja la mirada y suelta la
  taza»).
- En un primer plano que habla, describir la frase como «en voz baja», «entre dientes» o «con media
  sonrisa» sin decir que mueve la boca: el modelo la dice con los labios casi cerrados (pasó el
  20-12-2026 con la amenaza de Ofión). Escribe en el tramo que **mueve los labios** al hablar
  (*"@ofion le dice su amenaza moviendo despacio los labios, con media sonrisa fría"*). El compilador
  avisa si falta.
- Escribir la hora del día con una sola palabra («al amanecer»): sale con la luz base del estilo.
- Un tramo que hace protagonista a un rasgo (ojos, pelo) sin su color, o un efecto sobre ese rasgo sin
  escribir que pasa y el rasgo vuelve: sale con el color de otro personaje o del efecto.

## Repaso de coherencia (antes de escribir cada clip)

El modelo de vídeo inventa todo lo que tenga que adivinar y se lía con lo que se contradice. Esta lista
sale de los fallos reales que más se repetían cuando había QA (retirado el 29-12-2026). Repásala clip a
clip mientras lo escribes, no al final: nada lo revisa después, así que lo que no evites aquí llega tal
cual al vídeo.

**La regla que evita la mitad de los hallazgos: una cosa, un sitio.** Casi todas las contradicciones salen de
contar lo mismo dos veces con palabras distintas: el encuadre final en `camera_motion` y en el «así termina»,
la luz en la descripción y en un tramo, una parada en la cámara y otra en el tramo. Cada dato vive en su
campo: el encuadre de **inicio** en la descripción; el de **final** en el «así termina», y el *End* de la
cámara lo copia; el sonido en `sound` con su segundo; las frases en `lines`.

**Encuadre y cámara**

1. **Todo lo que pasa cabe en el encuadre, al principio y al final.** Si el plano es «de pecho hacia
   arriba», las manos sobre el trono, la grieta a sus pies o una corona en alto no se ven. Si el «así
   termina» es un primer plano de la cara, no puede pedir además el medallón del pecho. Elige el tamaño
   de plano por lo que tiene que verse.
2. **La cámara de `camera_motion` es la de la descripción.** Misma altura y punto de vista: un «gran
   plano general a la altura de los ojos» no es un dron. Desde un dron a 30 m no hay nada «en primer
   término» en el suelo. Una vista casi vertical no puede hacer *tilt up*.
3. **El movimiento lleva del encuadre inicial al del «así termina», y hay recorrido.** Adapta el
   *Framing* y el *End* del catálogo al clip (10b, «Cómo usarlo»): nada de «keep … readable» genérico si
   alguien entra en cuadro, y una sola parada (o «para a los 5 s y se queda quieta», o «para el último
   segundo»). No hagas un
   *dolly in* hasta «plano medio corto» si ya empiezas en plano medio corto. No pidas mantener a la vista
   a quien sale de cuadro, ni pases por encima de lo que el final pide ver delante. Si la cámara sigue a
   alguien de perfil, piensa qué lado se ve: la mano del otro lado queda oculta.

**Lo que hay en cuadro**

4. **Nada aparece de la nada.** Todo lo que nombran los tramos, el sonido o el «así termina» ya está en
   la descripción, con su sitio: el arco que aprieta, el humo que sisea, la meseta hacia la que vuela, el
   fuelle, las velas, que los reyes llevan corona. Y en el estado de partida: si la barra se enfría,
   empieza **al rojo**.
5. **Números y nombres exactos y siempre iguales.** «Siete reyes», no «los reyes». Una cosa, un nombre
   en todo el clip: ni «vetas» y luego «filamentos», ni la misma palabra para dos cosas («halo» de piedras
   y halo del sol). Di qué es cada personaje si su ficha no lo dice («el dragón Vaeroth»).
6. **Solo lleva `@alias` quien está en cuadro en persona.** Cada `@` adjunta su ficha y cuenta en el
   recuento: un rostro que «toma los rasgos de @madre» en el polvo mete a la madre como tercera persona.
   Ahí escribe el nombre sin `@`. Los figurantes (ejércitos, los otros reyes) van en la descripción con
   su número, sin `@`. Igual con un **personaje puntual** (sale en un solo plano: el guardia, el
   camarero): sin ficha y sin `@`, descrito con su aspecto, su ropa y su sitio en el cuadro; si habla,
   pon su nombre en la frase (`character: "Guardia"`) y hablará con la voz del modelo. Si sale en **dos
   planos o más**, necesita ficha: `plan_shots` lo avisa y hay que crearla antes de generar (ver
   `03-personajes.md`, «Quién necesita ficha y quién no»). Una bandada o un grupo de criaturas tampoco es un personaje: si tiene ficha,
   descríbelo con palabras («una bandada de unas veinte aves negras como cuervos, de plumas de cristal
   ahumado»), porque con `@` cuenta como una sola persona que no se repite.
6b. **Cada desplazamiento dice hacia dónde respecto al cuadro.** «Da dos pasos hacia cámara», «entra por
   la izquierda y se detiene en el centro», nunca «da dos pasos» o «se acerca» a secas. Y cada mirada,
   hacia qué lado y a quién («mira a la izquierda del cuadro, a Kael»). Quien gira o mira hacia algo ya
   debía mirar a otro sitio en el tramo anterior.
7. **La luz tiene sitio y dirección.** Di dónde está la fuente respecto al encuadre y respecto a la cara.
   Un fuego detrás de alguien le hace contraluz, no le dora la cara. Mantén la misma luz en los tramos y
   en el «así termina», y di qué pasa con ella si se apaga algo.
8. **El estilo no se cuela donde no toca.** Si el estilo de la serie pide ceniza o humo violeta y en
   esta escena no hay, dilo («sin ceniza en el aire; solo humo de incienso»). Si la escena es de noche o
   de amanecer, sus colores se escriben en la descripción y mandan sobre la paleta.

**La acción en el tiempo**

9. **Sin dos versiones de lo mismo.** «A la vez» o «uno tras otro», no las dos. Dos martillazos o
   golpear sin parar. Un gesto «fugaz» no puede seguir en el último fotograma. Viento que hace restallar
   un estandarte no deja caer la ceniza «lenta». La mirada «a cámara» o «a Kael», no las dos.
10. **Cada cambio se cuenta entero, con su momento y su resultado.** Si algo se apaga, se transforma o
    se baja, di en qué tramo y cómo queda: color y material finales de todo lo que cambia (también los
    ojos y la ropa), y si vuelve a subir lo que se bajó (el martillo que acaba en alto).
11. **Cada personaje en cuadro hace algo en cada tramo.** Sin acción se queda congelado o improvisa.
    Basta una línea: «@aristeo los mira sonriendo con la boca cerrada». Una estatua o un cuerpo inerte:
    «sigue totalmente inmóvil».
12. **Cada mano tiene dueño.** Si alguien sostiene algo y hace otra cosa, di con qué mano y que no suelta
    lo que lleva en la otra. Igual con los ojos abiertos o cerrados.
13. **Los cambios de postura son graduales y empiezan donde acaba el anterior.** En un `continue`, el
    primer tramo arranca del «así termina» del clip anterior y dura al menos 1 s (la pose se mantiene un
    segundo). Lo que había (una nube de ceniza, el dragón
    al fondo) sigue ahí o se dice cómo se va. Lo que «entra en cuadro» no está ya en la descripción
    desde el inicio.

**Diálogo y sonido**

14. **La frase cae en su tramo.** El tramo en que alguien habla lo dice con un verbo de habla y su
    nombre («@aeron pronuncia el juramento moviendo los labios»). Ese tramo dura lo que la frase (~2,5
    palabras/s más 0,2 s de entrada): ni se queda corto ni sigue «hablando» segundos después. Los tramos
    de antes son de silencio.
15. **A quien habla en cuadro se le ve la boca.** Nadie habla de espaldas ni con una máscara sin decir
    cómo se mueve («la boca de piedra de la máscara se abre con cada palabra»). Tampoco con un objeto
    delante de la boca. Quien no habla tiene la boca cerrada.
16. **Cada sonido tiene su acción, su fuente visible y su momento.** Un chasquido de guanteletes
    necesita el gesto que lo hace. Un fuelle necesita a alguien que lo accione. Si algo cambia en el
    sonido («las brasas se apagan»), di en qué segundo. El sonido no pide «sin voces» si alguien habla, ni
    un «coro» (suena a música), ni «voces de soldados» lejanas (suenan a habla: «cascos y armas, sin
    voces»). Nada de cuero de armadura si la descripción no le pone armadura.
15b. **El cuerpo cuadra con la boca.** «Jadeando» es con la boca abierta: no lo juntes con «la boca
    cerrada» (escribe «respira fuerte por la nariz, con el pecho agitado»).
17. **Las transformaciones son la acción del clip.** Petrificar, cambiar de ropa o formar un rostro de
    polvo se describe por fases en los tramos y se dice expresamente que la transformación es lo buscado.
    El compilador ya avisa al modelo de que esa es la excepción a mantener cara y ropa.
