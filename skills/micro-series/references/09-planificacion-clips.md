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
| Habla alguien que **no está en el encuadre**, o la réplica pide **su primer plano** | Plano/contraplano (ver punto 3) |
| Cambia el **movimiento de cámara** | Un movimiento por clip (ver `10-direccion-camara.md`) |
| Cambia el **contexto** (lugar, hora, salto temporal) | Empieza una escena nueva |
| La acción **supera la duración máxima** del modelo | Hay que partirla en clips encadenados |

Si no hay ningún motivo, **no cortes**: aprovecha la duración máxima del modelo. Una pelea, una
persecución o un monólogo de un solo personaje funcionan mejor como **un clip largo** (hasta el máximo
que admita el modelo) que como varios clips cortos. Si la acción no cabe, pártela en clips encadenados.

**La duración la decide lo que cuenta el clip**, no una cifra fija. Mira siempre el mínimo y el máximo
del modelo (`list_video_models`: Grok llega a 15 s, Seedance 2.5 a 30 s):

| Lo que cuenta el clip | Duración |
|---|---|
| Acción continua, monólogo, conversación en un mismo plano, paseo, persecución, pelea | **Larga**, hasta el máximo del modelo si la acción lo llena |
| Reacción, inserto, plano detalle, contraplano, golpe de ritmo o de tensión | **Corta**, 3-6 s (sin bajar del mínimo del modelo) |

Un clip largo tiene menos uniones y necesita menos fotogramas compuestos, pero no sale más barato: el
coste va por segundo. Y cuanto más largo, más fácil que la cara o la ropa deriven dentro del propio
clip: no lo alargues con relleno, y sostén la identidad en el texto (punto 4). Dentro de un clip largo
sigue valiendo **un movimiento de cámara** (`10-direccion-camara.md`), y el texto debe caber (abajo).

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

#### Al generar: comprobación con el fotograma real

El modelo de vídeo no siempre obedece: el A puede acabar distinto de lo previsto. Por eso, al enviar un
clip continue, el sistema pasa el **último fotograma real** del anterior, junto con el guion del clip,
a un modelo de visión:

- **Sin contradicciones**, lo que se ve sustituye a tu «así termina» como estado inicial del prompt.
- **Con contradicciones** (el guion hace entrar a quien ya está, el diálogo habla de «la última
  manzana» y el plato está lleno…), **el clip no se envía**: queda bloqueado con el motivo y lo que se
  ve en el fotograma.

Ante ese bloqueo, enséñaselo al usuario y propón una salida:

- adaptar la acción al estado real (`update_shot`);
- pasar el clip a `cut`;
- regenerar el clip anterior si fue él el que se desvió;
- si es un falso aviso y el usuario lo decide, generar igualmente con
  `update_shot({ shot_id, ignore_continuity_conflicts: true })`.

El resultado de la comprobación queda en el clip (`continuity_check`, visible en «Debug · Continuidad»).

### B · Corte dentro de la misma escena (`transition: "cut"`)

Mismo lugar y momento, pero **otro encuadre** que no puede salir del último fotograma anterior: el
contraplano de un diálogo, un primer plano de reacción, un plano detalle de un objeto. El clip no
hereda ninguna imagen: arranca desde las **referencias** (hojas de personajes, lugar y objetos) y el lugar y
la luz escritos igual en la descripción, así que el lugar, la ropa y la luz siguen siendo los mismos. (Con un
modelo sin referencias, se compone antes un fotograma desde esas hojas.)

Úsalo para:

- **Plano / contraplano** de una conversación (cada réplica la dice un personaje distinto, en su
  propio primer plano).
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
- Si quieres el **primer plano de cada réplica**, o quien habla no está en cuadro, rueda la
  conversación en **plano/contraplano** (relación B): un clip por réplica.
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

`description` es **la descripción de la escena**: lo que ve el usuario en el clip, y **nada más**. Es
corta y se lee como una escena, no como un prompt técnico. Todo lo demás va en su propio campo, y el
compilador lo añade al prompt en el sitio que mejor funciona.

Español, un solo párrafo, en este orden:

1. **El encuadre**, al empezar: *"Plano medio de…"*, *"Primer plano de…"*, *"Gran plano general
   de…"*. Es parte de la escena: dice qué ve el usuario.
2. **Quién y dónde**, con sus `@alias` y el sitio de cada uno en el plano (izquierda, centro, derecha;
   de pie o sentado).
3. **La acción**, concreta y física.
4. **Los objetos que importan**, contados si el diálogo depende de ellos.
5. **El lugar, el momento del día y la luz**, con **las mismas palabras** en todos los clips de la
   misma escena (punto 5), y el **estado de la ropa** si cambia (mojada, rota, manchada): el vestuario
   en sí lo fija `wardrobe`.
6. El **sonido** propio del clip (ambiente, efecto). La música general la añade el backend.
7. En un clip que se va a encadenar, **cómo termina la acción** (*"en los dos últimos segundos se queda
   inmóvil, mirándola"*). En el clip encadenado, la acción **parte del «así termina» del anterior** (ver
   relación A): nada de entradas de quien ya está en cuadro.

**Lo que NO va en la descripción**, porque tiene su campo y el compilador lo pone delante:

| No escribas en la descripción | Va en | Dónde lo pone el compilador |
|---|---|---|
| El estilo visual, la época, «anime», «fotorrealista» | `set_visual_style` (de la serie) | Al principio de cada clip |
| El movimiento de cámara («travelling», «cámara fija», «zoom», «paneo») | `camera_motion` | Justo detrás del estilo |
| La pose mantenida del clip encadenado | — (la añade él si hay fotograma del anterior) | Antes de la descripción |
| Diálogo y voz en off | `lines` | Después de la descripción |
| El «así termina» | `last_frame_context` | En el clip siguiente, como estado inicial |
| Etiquetas de modelo (`Image 1`, `<IMAGE_0>`), el idioma, «misma cara que la referencia» | — | Las pone él |

El encuadre dice **qué se ve** y va en la descripción; el movimiento dice **qué hace la cámara** y va
en `camera_motion`. La cámara va **justo detrás del estilo** porque los modelos ignoran lo que va al
final: el 16/17-12-2026, el mismo clip con «truck right» en Seedance 2.5 Reference hizo el movimiento
con la cámara detrás del estilo y se quedó quieto con la cámara detrás de la descripción. Si la
descripción trae el movimiento («travelling», «cámara fija», «zoom»…), el compilador avisa: quítalo, o
se contradirá con `camera_motion`.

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
- **Como mucho 2 hablantes** en una conversación importante; 3 solo en planos de conjunto. Nunca dos
  personajes muy parecidos (mismo sexo, pelo y ropa) hablando en el mismo clip.
- Si importa quién dice cada frase, **plano y contraplano** (relación B): un clip por réplica, con la cara
  del que habla en primer plano.
- Con varios hablantes, **voz por referencia** (`audio_mode: "references"`).

`description` es la escena — **nunca** el habla: el diálogo y la narración van solo en `lines` (ver «Qué
escribes tú y qué monta el compilador» más abajo y `references/14-dialogo-y-voz.md`). Repetirlo en
`description` lo duplicaría. Tampoco el estilo visual, la época ni la música: el backend añade a **cada**
clip el estilo visual **guardado** de la serie (`set_visual_style`) y la música. Por eso el estilo tiene
que estar guardado antes de generar. Si no lo está, el compilador
solo puede usar el género como pista y avisa, y un clip sin personajes (un plano de establecimiento)
puede salir con otro estilo: fotorrealista en una serie de anime, por ejemplo.

## 7. Apertura y cierre del episodio

- **Episodio 1** (y cualquier cambio fuerte de mundo): abre con **1-2 clips de establecimiento** (un plano
  general del lugar, luego el interior) con **rótulo de lugar/época** y **voz en off**. Sin diálogo de boca.
- **Último clip:** el cliffhanger. Corta en el pico de tensión, idealmente en un primer plano o una
  revelación a medias. Si el episodio lleva decisión, el último clip prepara la pregunta.

## Qué escribes tú y qué monta el compilador

Tú escribes `description` (la escena con su encuadre, con `@alias`), `camera_motion`,
`last_frame_context`, `lines`, `requires_lip_sync`, `audio_mode` y `wardrobe`. El compilador arma el
prompt final en este orden:

1. cabecera de identificación de referencias y voces;
2. el **estilo visual** guardado de la serie;
3. el **movimiento de cámara** (`camera_motion`);
4. en un continue, el **estado inicial** (el fotograma real comprobado o tu «así termina» del clip
   anterior, con «nadie entra ni aparece dos veces») y la pose mantenida si el clip lleva el fotograma
   del anterior;
5. el **recuento**: quién sale, una sola vez cada uno;
6. tu descripción, con cada `@alias` sustituido por el nombre y la etiqueta del modelo;
7. el diálogo o la voz en off, construido desde `lines`: cada réplica atada a la cara y a la voz de quien
   la dice, y con su turno en segundos si hay varias;
8. la línea de idioma (`series.language`), el orden de turnos, quién no habla (boca cerrada) y que no
   haya más habla;
9. el pie de consistencia y de estilo, y la música.

Nunca escribas tú etiquetas de modelo (`Image 1`, `<IMAGE_0>`, `@Image1`, `Audio 1`), ni dupliques el
diálogo en `description`, ni restates el idioma o la voz — el compilador ya lo hace. Detalle completo,
con ejemplo, en `references/14-dialogo-y-voz.md` (punto 10). El payload exacto que se enviaría se ve en
la sección «Debug · payload» del clip o con `dry_run`.

## Campos de cada clip en `plan_shots`

| Campo | Qué poner |
|---|---|
| `description` | Solo la descripción de la escena, empezando por el encuadre (punto 6), con `@alias` para mencionar elementos. Es lo que ve el usuario |
| `duration_seconds` | Dentro de los límites del modelo, según la acción y el texto |
| `characters` / `location` / `props` | Nombres exactos de los elementos que salen (o déjalos a las `@menciones` de la descripción) |
| `wardrobe` | Solo para personajes con vestuarios alternativos: cuál lleva cada uno (dos si se transforma) |
| `camera_motion` | El movimiento, en inglés, copiado del catálogo `10b-catalogo-movimientos.md` (nunca en la descripción) |
| `transition` | `continue` (encadenado) o `cut` |
| `requires_lip_sync` | `true` si alguien habla en pantalla, en un encuadre donde se le ve la cara |
| `lines` | Las intervenciones habladas del clip |
| `last_frame_context` | «Así termina»: cómo queda el último fotograma (quién, dónde, postura, objetos contados). En todos los clips; el siguiente continue parte de aquí |
| `audio_mode` | `"model"` (por defecto, voz generada desde el texto) o `"references"` (voz real de quien habla, si el modelo la admite). Ver `references/14-dialogo-y-voz.md` |

`plan_shots` **reemplaza** todos los clips del episodio: pasa siempre la lista completa. Para corregir
un solo clip, usa `update_shot`.

Ver un episodio completo planificado en `examples/episodio-planificado.md`.

## Errores típicos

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
