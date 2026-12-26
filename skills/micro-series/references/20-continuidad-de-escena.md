# 20 · Continuidad de escena: decorado, cámaras y disposición

Una escena tiene que verse como una película: el mobiliario, los objetos, el vestuario, los accesorios y
la posición de cada personaje se mantienen de un plano al siguiente, tanto si el plano sigue sin corte
como si cambia de cámara. El modelo de vídeo genera cada clip por separado y **rellena cualquier hueco
inventando**: si el texto no dice desde dónde mira la cámara, decide él qué queda delante. Por ejemplo, en
el clip 10 del E1 de «El Imperio Artificial» el plano decía «Elian sentado tras el banco» sin situar la
cámara, y el banco salió en primer plano.

La regla es: **todo se sitúa respecto a la habitación y a los muebles, y cada plano dice desde qué cámara
se ve y qué queda delante y detrás.** La habitación sale de la HOJA de referencia de la localización (§5).

## 1. Decorado de cada escena → `set_scene_setup` (gratis)

Antes de planificar los planos de una escena:

- **Con hoja de referencia (lo normal):** no pases `layout` ni `cameras`. La tool lee la hoja y te devuelve
  el mapa de la habitación pared por pared (fondo, izquierda, derecha y frente, mirando como la vista
  general) y las cámaras A-D, que son las vistas de la hoja. Planifica con eso: no lo cambies ni lo
  completes de memoria.
- **Sin hoja:** `layout` con la distribución fija respecto a la habitación (orientación y cada mueble por
  paredes y distancias; es el inventario cerrado) y 2-3 `cameras` situadas y con su dirección. Un
  contraplano es **otra cámara**, nunca la misma con los personajes cambiados de lado.
- **`lighting`** y **`environment`**: la luz de la escena y el estado del entorno al empezar (puertas,
  lámparas, pantallas).
- `continues_previous_scene` si sigue a la anterior en el mismo sitio sin salto de tiempo.

## 2. Estado de cada plano → `state` (obligatorio en TODOS los planos)

Va en `plan_shots` (cada plano) y se corrige con `update_shot`. En español y con @alias.

- **`view`**: la cámara del plano y cómo se ve desde ella al empezar.
  - `camera`: una de las cámaras de la escena («A»).
  - `foreground`: lo más cercano a la cámara («@elian y @oren, de cintura para arriba»).
  - `midground`: el plano medio, si lo hay («el banco de cobre con la lámpara encendida»).
  - `background`: el fondo («la ventana redonda con la ciudad de neón»).
  - `left_to_right`: quien sale en cuadro, de izquierda a derecha visto desde ESA cámara.

  Tiene que cuadrar con el layout y con las posiciones. Desde la cámara A (mirando a la ventana), alguien
  que está entre la cámara y el banco tiene el banco **detrás**. Desde la B (mirando a la puerta), el mismo
  personaje tiene el banco **delante** y el orden de izquierda a derecha se invierte.
- **`characters`**: cada personaje en cuadro al empezar.
  - `look` (vestuario) y `accessories` con cómo los lleva: «gafas bajadas sobre los ojos», nunca solo
    «gafas puestas».
  - `injuries`, y `hands` (qué tiene en cada mano).
  - **`position`, respecto a los muebles y la habitación**: «de pie entre el banco y la puerta, a un paso
    del extremo derecho del banco», «sentado en el lado del banco que da a la puerta, en su extremo
    izquierdo». Nunca «a la izquierda del cuadro», «en primer plano» ni «tras el banco» sin decir de qué
    lado: eso va en `view`.
  - `emotion`.
- **`props`**: dónde está cada objeto, respecto a un mueble o a un personaje.
- **`allowed_changes`**: lo que PASA en el plano. Cada movimiento con **origen y destino**: «@oren va
  desde la puerta hasta el extremo derecho del banco». Nunca «se acerca» a secas.
- **`forbidden_changes`**: lo que no puede pasar además de lo de siempre: vestuario, accesorios, heridas,
  muebles que no se mueven y nada nuevo en el decorado.
- **`end`**: cómo acaba, solo lo que cambia. Una posición nueva por cada movimiento y, si alguien se mueve
  en cuadro, `end.view` (qué queda delante y el orden de izquierda a derecha al acabar).

**La cadena:** el final de un plano es el inicio del siguiente de su escena. Coinciden las posiciones, el
vestuario, los accesorios, las manos y los objetos. Si cambia algo, tiene que verse en un plano.

**Texto y estado dicen lo mismo:** la descripción, la línea de tiempo y «así termina» usan las mismas
posiciones y el mismo lado que el estado. Si el estado pone el banco detrás de los personajes, la
descripción no dice «tras el banco».

## 3. Planos continuos y cambios de plano

Valen los dos, y una escena puede mezclarlos:
- **Continúa sin corte (`continue`)**: el clip arranca del último fotograma real del anterior. Misma
  cámara: su `view` es la del final del anterior.
- **Corte en la escena (`cut`)**: cambia la cámara o el tamaño del plano. El último fotograma real del
  plano anterior va como referencia de continuidad (sitio de cada cosa, vestuario, luz), no como encuadre;
  el encuadre lo fija la `view` del plano. Con la misma cámara, el orden de izquierda a derecha se mantiene
  salvo que alguien se cruce en pantalla. Cambiar de cámara no mueve los muebles.
- **Un plano solo enseña lo que ve su cámara.** Si la acción tiene que enseñar algo de otra vista (la
  puerta del frente desde la cámara A, que la tiene a la espalda), se corta a la cámara que lo ve y ese plano
  lleva su propio fotograma, sacado de su vista. Lo que queda fuera de cuadro se resuelve con **miradas**
  (alguien gira la cabeza hacia donde está la puerta según el mapa), **sonido** (un golpe, pasos, la puerta
  que chirría, en `sound`) o **alguien que entra en cuadro**. Nada de panorámicas amplias, órbitas ni giros
  que lleven la cámara de una vista a otra: el modelo tendría que inventarse la parte de la habitación que no
  ve. Ejemplo:
  1. Cámara C (lateral): @elian, en la mesa del centro, oye un golpe y gira la cabeza hacia el borde del
     cuadro por el que queda la puerta. Nunca «hacia la cámara»: desde la A la puerta queda a su espalda y el
     personaje acabaría mirando al objetivo.
  2. Corte a cámara B: la puerta metálica se abre y entra @voss.
  3. Corte a cámara A: reacción de @elian.
- Planifica pocos planos largos con la cámara fija. En un plano largo, el modelo tiende a reencuadrar o a
  meter un corte oculto: mejor dos planos con su cámara cada uno.

## 4. Comprobar → `check_scene_continuity` (gratis)

Tras `plan_shots` y tras cada tanda de correcciones. Avisa de:
- escenas sin decorado o sin cámaras;
- planos sin estado, con una cámara que no es de su escena o sin vista;
- un personaje que falta en el orden de izquierda a derecha;
- posiciones escritas respecto al cuadro;
- cruces de eje con la misma cámara, y un orden de izquierda a derecha que no se invierte al pasar a la
  cámara opuesta (A ↔ B, C ↔ D);
- planos sin encuadre (`framing`), escenas de 3 o más planos sin ningún plano abierto o con todos del mismo
  tamaño, y cortes entre dos planos de la misma cámara con el mismo tamaño y ángulo (parecen un salto);
- la cadena de estados entre planos.

Arregla tú los bloqueos (`set_scene_setup`, `update_shot`) hasta que `data.ready` sea `true`. Al
generar, `generate_*` hace la misma comprobación y no rueda con bloqueos (no se pueden ignorar). La hoja
de continuidad (`review_scene_continuity`) también lee el decorado, las cámaras y la vista de cada plano, y
marca las contradicciones de disposición.

Después del rodaje, la revisión automática de la toma comprueba punto por punto, entre otros, el
vestuario, los accesorios, el decorado y **qué queda delante y detrás y quién está a cada lado**
(`view`). Un fallo ahí pide rehacer el clip.

## 5. Fotograma primero (`visual_storyboard: "on"`)

Prueba del 26-12-2026 (clips 9, 12 y 16 del E1 de «El Imperio Artificial»): con el decorado y la disposición
SOLO por texto, Muse se inventaba la habitación (encogía, perdía la mesa, quitaba el guante). Con una imagen
de partida como @Image1 y un prompt corto, los tres salieron bien.

Es automático (`frame_review: "auto"`, por defecto): al generar, el motor encadena decorado → viñeta → vídeo
y las imágenes se aprueban solas, sin que el usuario valide nada. Se ven (y se cambian) en la pestaña
**Fotogramas**. `frame_review: "manual"` solo si el usuario quiere aprobarlas antes de rodar.

1. **La hoja de referencia manda** (26-12-2026). `set_scene_setup` lee la hoja de la localización: recorta
   sus vistas y un modelo con visión escribe el mapa de la habitación pared por pared (es el `layout`). Las
   vistas 1-4 son las cámaras de la escena: A = vista general, B = ángulo inverso, C = lado izquierdo,
   D = lado derecho. No escribas `layout` ni `cameras` si hay hoja: se ignoran. Solo una localización sin
   hoja usa el decorado por texto y una imagen maestra.
2. **Viñeta por plano de corte (B/C).** Parte de la vista de la hoja de su cámara (`state.view.camera`) y
   coloca a los personajes según el `framing` (encuadre del inicio) y la `description` del plano (quién está
   dónde respecto a los muebles, vestuario y accesorios a la vista) y las fichas.
   Los planos que continúan (A) no llevan viñeta: parten del último fotograma real del anterior.
3. **Vídeo.** @Image1 = la viñeta (o el último fotograma del anterior); detrás, solo las fichas de quien sale y
   los objetos. La localización NO viaja: ya está en la imagen. El prompt dice qué es cada imagen, KEEP (los
   accesorios y lo que llevan en las manos, de `state`), la cámara, la acción por tramos, el diálogo, el sonido
   y unas reglas (toma única, sin texto, `forbidden_changes`).
4. **Orden.** `generation_order: "plan"`: los cortes (cada uno tras su viñeta) van en paralelo (hasta 3); un
   "continue" espera al vídeo anterior.

Cómo escribir para este modo:
- **No describas el sitio** (ni en `description` ni en `timeline` ni en `camera_motion`): está en la hoja y
  viaja dentro del fotograma. Escribe solo lo que pasa: quién está, dónde respecto a los muebles del mapa,
  cómo va, qué tiene en las manos, y lo que cambia. Solo nombra un elemento del sitio si entra en la acción
  («@oren entra por la puerta del frente, a espaldas de la cámara»).
- Elige la cámara cuya vista enseña lo que necesita el plano: si alguien entra por la puerta del frente, la
  B (que la mira); si es la cara de quien trabaja de espaldas a la ventana, la que la tiene enfrente. Si el
  plano necesita dos vistas, son dos planos (punto 3: un plano solo enseña lo que ve su cámara).
- `framing`: tamaño, altura y lado de partida (`10c-encuadres-y-angulos.md`). La vista de la hoja es la
  posición y la dirección de la cámara; el `framing` dice cuánto se acerca. No lo escribas en la descripción.
- `description`: quién y cómo está en el PRIMER fotograma (es el prompt de la viñeta). Completa y concreta.
- `camera_motion`: solo qué hace la cámara y cuándo para (≤ 30 palabras). Nada de «con X a la izquierda…».
- `timeline`: 1 o 2 tramos, cada uno la acción que CAMBIA (≤ 30 palabras). No repitas dónde está cada cosa.
- Si algo debe pasar en cuadro (una puerta que se abre, alguien que entra), la viñeta lo muestra ANTES (puerta
  cerrada, nadie en el hueco) y el tramo dice que pasa. No lo resuelvas dejándolo ya hecho en el primer fotograma.
- El compilador avisa si el prompt pasa de ~380 palabras: acorta cámara y tramos.

## Ejemplo (escena del taller)

`set_scene_setup` (la localización tiene hoja: sin layout ni cameras):

```json
{"node_code": "E1", "scene_id": "S3", "location_id": "@taller_elian",
 "lighting": "neón cian por la ventana; la lámpara de cobre encendida sobre el banco",
 "environment": [{"item": "puerta del frente", "state": "cerrada"}]}
```

La respuesta trae el mapa sacado de la hoja («fondo: ventana redonda…; pared izquierda: estanterías…; pared
derecha: panel de herramientas y bancos con cajones; frente: la puerta de metal») y las cámaras A-D. Con eso
se planifica.

`state` de un plano:

```json
{"view": {"camera": "A", "foreground": "@elian y @oren, de cintura para arriba",
          "midground": "la mesa de madera del centro", "background": "la ventana redonda con la ciudad de neón",
          "left_to_right": ["@elian", "@oren"]},
 "characters": [
   {"ref": "@elian", "look": "default", "accessories": [], "injuries": [], "hands": {"left": "vacía", "right": "@guante_resonancia"},
    "position": "de pie delante de la mesa del centro, del lado de la cámara, junto a su extremo izquierdo", "emotion": "asustado"},
   {"ref": "@oren", "look": "default", "accessories": [], "injuries": [], "hands": {"left": "vacía", "right": "vacía"},
    "position": "de pie delante de la mesa del centro, a un paso a la derecha de @elian", "emotion": "frío"}],
 "props": [], "environment": [],
 "allowed_changes": ["@oren sujeta el brazo de @elian y lo levanta"],
 "forbidden_changes": ["nadie se sienta", "@elian no suelta el guante"],
 "end": null}
```

Con su `framing` (`{"size": "plano_medio", "angle": "altura_ojos", "side": "tres_cuartos"}`) y una descripción
que no habla del sitio: «@oren sujeta a @elian por el brazo delante de la mesa del centro; @elian, asustado,
aprieta el guante con la mano derecha. Neón cian de la ventana, la lámpara encendida».
