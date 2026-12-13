# Planificación de clips de un episodio

Es la fase que más decide si el episodio funciona. Léela antes de cada `plan_shots`, junto con
`10-direccion-camara.md`.

## Objetivo

Partir el episodio en clips que, montados, se vean como **una película continua**: sin saltos de cara,
de ropa, de luz ni de posición, con el diálogo completo y con lip-sync.

## Antes de planificar

Comprueba que tienes (si falta algo, resuélvelo antes):

- El episodio con **resumen, cliffhanger, localización dominante y continuidad**.
- Los **límites del modelo** de vídeo elegido en el paso 7 (`get_production_settings`): duración
  mínima y máxima por clip. `plan_shots` estampa ese proveedor/modelo/resolución/ratio en CADA clip
  que crea: desde ahí, el clip es el único dueño de su producción (ver `07-produccion.md`).
- Los personajes, localizaciones y objetos del episodio **con su hoja de referencia**.

## 1. De los beats a los clips

Escribe primero el episodio como una secuencia de beats (gancho → contexto → conflicto → escalada →
revelación → cliffhanger) y después decide los clips. Un clip se corta **solo** cuando hay un motivo:

| Motivo para cortar a otro clip | Por qué |
|---|---|
| Cambia **quién habla** en pantalla | Lip-sync: un clip, un hablante (ver punto 3) |
| Cambia el **movimiento de cámara** | Un movimiento por clip (ver `10-direccion-camara.md`) |
| Cambia el **contexto** (lugar, hora, salto temporal) | Empieza una escena nueva |
| La acción **supera la duración máxima** del modelo | Hay que partirla en clips encadenados |

Si no hay ningún motivo, **no cortes**: aprovecha la duración máxima del modelo. Una pelea, una
persecución o un monólogo de un solo personaje funcionan mejor como **un clip largo** (hasta el máximo
que admita el modelo) que como varios clips cortos. Si la acción no cabe, pártela en clips encadenados.

**Duración del episodio.** Suma las duraciones de los clips: debe acercarse a la duración acordada en el
paso 6 (±15 %). Lo habitual son clips de 5-10 segundos.

**La frase debe caber en el clip.** Presupuesto aproximado:

- Diálogo: **~2,5 palabras por segundo** → un clip de 8 s ≈ 20 palabras.
- Voz en off: **~2 palabras por segundo** → un clip de 8 s ≈ 16 palabras.
- Deja **~1 segundo sin habla** al principio de los clips encadenados (la pausa de enganche).

Si un parlamento no cabe, **no lo recortes: añade clips** del mismo personaje (desde un ángulo algo
distinto, o encadenado). Más diálogo ⇒ más clips. Recortar el texto es el último recurso.

## 2. Cómo se relaciona cada clip con el anterior (lo más importante)

Cada clip tiene una de estas tres relaciones con el anterior. Decídela de forma explícita en
`transition` y, si cambia de escena, en `context`:

### A · Continuación de toma (`transition: "continue"`) → encadenado

La misma toma sigue: mismo lugar, mismo momento, misma acción en marcha y un encuadre que puede
continuar el anterior. **El fotograma inicial de este clip es el último fotograma del clip anterior.**
El espectador no nota el corte.

Es la relación **por defecto** entre clips seguidos que comparten contexto, situación y lugar.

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

### B · Corte dentro de la misma escena (`transition: "cut"`, mismo `context`)

Mismo lugar y momento, pero **otro encuadre** que no puede salir del último fotograma anterior: el
contraplano de un diálogo, un primer plano de reacción, un plano detalle de un objeto. El fotograma
inicial se **compone de nuevo** a partir de las hojas de referencia y del **mismo texto de contexto**,
así que el lugar, la ropa y la luz siguen siendo los mismos.

Úsalo para:

- **Plano / contraplano** de una conversación (cada réplica la dice un personaje distinto, en su
  propio primer plano).
- **Insertos y reacciones.**
- **Reanclar la identidad** tras una cadena larga (ver abajo).

### C · Escena nueva (`transition: "cut"` y otro `context`)

Cambia el lugar, la hora o hay un salto temporal. El fotograma se compone desde cero y no se arrastra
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

- **Un clip, un hablante.** Nunca dos personajes hablando en el mismo clip.
- Una conversación se rueda en **plano/contraplano** (relación B): un clip por réplica.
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

### Vestuario en cada clip

Lo decides **tú, al planificar, a partir de lo que cuenta el clip**; no se lo preguntes al usuario. El
campo `wardrobe` del clip es lo que hace que se adjunte la hoja correcta:

| Lo que pasa en el clip | `wardrobe` | Hojas que se adjuntan |
|---|---|---|
| Lleva su ropa de siempre | Nada (omítelo) | La por defecto |
| Lleva un vestuario alternativo | `[{ character: "Max", looks: ["Armadura"] }]` | La de la armadura |
| **Se transforma durante el clip** | `[{ character: "Max", looks: ["default", "Armadura"] }]` (antes, después) | Las dos |

- Usa los **nombres exactos** de los vestuarios de la ficha; `default` es el por defecto.
- **Escríbelo también en el texto, con las palabras de la ficha**: *"@Max, con la armadura de placas
  de acero pavonado y la visera abierta, la cicatriz sobre la ceja izquierda visible…"*. Hoja y texto
  se refuerzan. En una transformación, escribe el antes y el después.
- **El vestuario se mantiene** de un clip al siguiente hasta que la historia lo cambie: si en el clip 3
  se pone la armadura, los clips 4, 5… la llevan también (indícalo en cada uno).
- **Tras un clip de transformación, el siguiente es un corte** (`cut`): el fotograma nuevo se compone
  con la hoja del vestuario final. Encadenado, arrastraría los restos de la transformación.
- Si `plan_shots` avisa de que un vestuario no tiene hoja, díselo al usuario y propón generarla antes de
  producir (`generate_character_sheet` con `wardrobe_variant_name`).

## 5. Contexto y continuidad

- La **continuidad del nodo** es el contexto dominante del episodio; la heredan los clips que no fijan
  el suyo.
- El campo `context` de un clip se rellena **solo** cuando el clip está en un contexto distinto al
  dominante, y debe ser **el mismo texto, palabra por palabra**, en todos los clips de esa escena. Lo
  que cambia de un clip a otro (quién sale, qué hace, el encuadre) va en la descripción, nunca en
  `context`.

## 6. Cómo escribir la descripción de un clip

Español, un solo párrafo, en este orden:

1. **Movimiento de cámara y encuadre, en las primeras 8-10 palabras** (*"Lento travelling de avance en
   primer plano de @Valeria…"*). Si va al final, el modelo lo ignora.
2. **Quién y dónde**, con sus `@alias` y los rasgos clave.
3. **La acción**, concreta y física.
4. **Sonido** propio del clip (ambiente, efecto). La música general la añade el backend.
5. En los encadenados, la **pose final mantenida** (clip A) o la **pose inicial mantenida** (clip B).

`description` es acción, encuadre y luz — **nunca** el habla: el diálogo y la narración van solo en
`lines` (ver «Qué escribes tú y qué monta el compilador» más abajo y `references/14-dialogo-y-voz.md`).
Repetirlo en `description` lo duplicaría. No hace falta repetir el estilo visual, la época ni la
música: el backend los añade a cada clip.

## 7. Apertura y cierre del episodio

- **Episodio 1** (y cualquier cambio fuerte de mundo): abre con **1-2 clips de establecimiento** (un plano
  general del lugar, luego el interior) con **rótulo de lugar/época** y **voz en off**. Sin diálogo de boca.
- **Último clip:** el cliffhanger. Corta en el pico de tensión, idealmente en un primer plano o una
  revelación a medias. Si el episodio lleva decisión, el último clip prepara la pregunta.

## Qué escribes tú y qué monta el compilador

Tú escribes `description` (acción/encuadre/luz con `@alias`), `camera_motion`, `lines`,
`requires_lip_sync`, `audio_mode` y `wardrobe`. El compilador arma el prompt final en este orden:
(1) cabecera de identificación de referencias y voces, (2) tu descripción con cada `@alias` sustituido
por el nombre+etiqueta del modelo, (3) la cámara, (4) el diálogo/voz en off construido desde `lines`,
(5) la línea de idioma (`series.language`) y la restricción de audio, (6) el pie de consistencia.

Nunca escribas tú etiquetas de modelo (`Image 1`, `<IMAGE_0>`, `@Image1`, `Audio 1`), ni dupliques el
diálogo en `description`, ni restates el idioma o la voz — el compilador ya lo hace. Detalle completo,
con ejemplo, en `references/14-dialogo-y-voz.md` (punto 10). El payload exacto que se enviaría se ve en
la sección «Debug · payload» del clip o con `dry_run`.

## Campos de cada clip en `plan_shots`

| Campo | Qué poner |
|---|---|
| `description` | El guion del clip (punto 6); puedes (y debes) usar `@alias` para mencionar elementos |
| `duration_seconds` | Dentro de los límites del modelo, según la acción y el texto |
| `characters` / `location` / `props` | Nombres exactos de los elementos que salen (o déjalos a las `@menciones` de la descripción) |
| `wardrobe` | Solo para personajes con vestuarios alternativos: cuál lleva cada uno (dos si se transforma) |
| `camera_motion` | El movimiento, con su verbo (ver `10-direccion-camara.md`) |
| `transition` | `continue` (encadenado) o `cut` |
| `context` | Solo si el clip está en un contexto distinto al dominante |
| `requires_lip_sync` | `true` si alguien habla en pantalla, en un encuadre donde se le ve la cara |
| `lines` | Las intervenciones habladas del clip |
| `audio_mode` | `"model"` (por defecto, voz generada desde el texto) o `"references"` (voz real de quien habla, si el modelo la admite). Ver `references/14-dialogo-y-voz.md` |

`plan_shots` **reemplaza** todos los clips del episodio: pasa siempre la lista completa. Para corregir
un solo clip, usa `update_shot`.

Ver un episodio completo planificado en `examples/episodio-planificado.md`.

## Errores típicos

- Cortar clips sin motivo en vez de aprovechar la duración máxima.
- Encadenar un contraplano: el clip B no puede empezar en la cara del otro personaje.
- Clip A que termina con la cámara en movimiento: el encadenado no empalma.
- Dos personajes hablando en el mismo clip.
- Textos de `context` casi iguales pero no idénticos.
- Cadenas de más de 4 clips sin reanclar.
- Olvidar `characters` en un clip: el personaje sale con otra cara.
- Escribir en el texto que lleva la armadura sin indicarlo en `wardrobe`: se adjunta la hoja por
  defecto y el vestuario sale mezclado.
- Encadenar el clip siguiente a una transformación en vez de cortar.
