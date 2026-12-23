# Checklist · Antes de generar un episodio

Pásala completa antes de pedir aprobación de gasto para un episodio. Si algo falla, corrígelo antes
(casi todo es gratis de corregir; un clip mal generado no).

## Serie

- [ ] El usuario ha **validado el storyboard completo** (`approve_storyboard`) y no se ha cambiado nada
      desde entonces.
- [ ] Los episodios tienen su resumen y su guion compuestos desde los clips (`compose_scene_from_shots`).

- [ ] Estilo visual guardado, con `medium`, y con `Era & world` y `Avoid` si la serie es de época.
- [ ] Ajustes de producción guardados: modelo, límites del modelo, resolución, ratio y banda sonora
      (`plan_shots` los estampa en cada clip al crearlo; desde ahí el clip es su único dueño).
- [ ] `get_series_checklist` → `planos.voz_sin_referencia` está vacío. Si no lo está: dilo al usuario
      y ofrécele **añadir la voz que falta** al personaje (`update_character`) o **cambiar esos clips
      a `audio_mode:"model"`** (`update_shot`). Nunca generes ignorando este aviso (ver
      `references/14-dialogo-y-voz.md`).

## Elementos

- [ ] Cada personaje que sale en el episodio tiene **hoja de referencia** aprobada.
- [ ] Cada localización usada tiene **hoja de referencia** aprobada.
- [ ] Cada objeto clave usado tiene **hoja de referencia** aprobada.
- [ ] Cada vestuario alternativo que se usa en el episodio está descrito en la ficha y tiene **su
      propia hoja** aprobada (misma cara que el retrato). `get_series_checklist` lista los que faltan.

## Episodio

- [ ] Tiene resumen, cliffhanger, **localización dominante** y **continuidad**.
- [ ] Si es interactivo: las decisiones de salida existen, con 2+ opciones y su `decision_prompt`.

## Clips

- [ ] La suma de duraciones se acerca a la duración acordada (±15 %).
- [ ] Ningún clip supera la **duración máxima** del modelo ni baja de la mínima.
- [ ] Cada clip con personajes los lista en `characters`; los lugares distintos del dominante, en
      `location`; los objetos clave, en `props`.
- [ ] Clips con **varios hablantes**: van en `audio_mode: "references"`, todos salen en el encuadre y no
      pasan del límite de voces del modelo (`14-dialogo-y-voz.md`, punto 1). Si no, un hablante por clip.
- [ ] Diálogo en pantalla con `requires_lip_sync: true` solo si se ve la cara de quien habla.
- [ ] Cada frase cabe en su clip (~2,5 palabras/s de diálogo, ~2 de voz en off).
- [ ] La **descripción es solo la escena** (encuadre, quién, dónde, qué hace, luz): sin estilo, sin
      movimiento de cámara y sin diálogo. El **movimiento de cámara** está en `camera_motion`, del
      catálogo `10b-catalogo-movimientos.md`, y es uno solo. Si el payload avisa de que la descripción
      habla del movimiento de cámara, límpiala.
- [ ] Clips encadenados (`continue`): el anterior termina en **pose quieta con cámara fija** (un
      movimiento que cierra con «sí» o «con pausa» en el catálogo); la pose mantenida del siguiente la
      añade el compilador.
- [ ] **Todos** los clips tienen su «así termina» (`last_frame_context`): quién se ve y dónde, postura,
      qué tiene en las manos, objetos contados.
- [ ] Cada clip `continue` **parte del «así termina» del anterior**: nadie que ya está en cuadro entra,
      llega o se vuelve a sentar; si hace falta una entrada, es un corte.
- [ ] **Ninguna línea da por hecho algo que la descripción contradiga** (cantidades, estados, lugares,
      quién está): «la última manzana» → «queda UNA manzana en el plato».
- [ ] Cada hablante tiene un **sitio fijo y distinto** en el encuadre, escrito en la descripción; como
      mucho 2 hablantes en una conversación importante y nunca dos muy parecidos en el mismo clip.
- [ ] Ninguna cadena supera **4 clips** seguidos sin un corte que reancle.
- [ ] Ningún contraplano está marcado como `continue`.
- [ ] Los clips de una misma escena describen el lugar y la luz con **las mismas palabras**.
- [ ] Los rasgos clave de cada personaje se repiten con las palabras de su prompt bloqueado.
- [ ] Cada clip en el que un personaje lleva un vestuario alternativo lo indica en `wardrobe` (dos
      vestuarios si se transforma). El texto no enumera la ropa: solo nombra la prenda que la acción usa
      o la que cambia.
- [ ] El clip que sigue a una transformación es un corte (`cut`).
- [ ] El primer episodio abre con clips de establecimiento y voz en off; el rótulo va en
      `on_screen_text`, nunca en la descripción.
- [ ] Cada clip tiene `timeline` (2-4 tramos que cubren su duración, sin diálogo) y el último tramo acaba
      en su «así termina»; el tramo en que alguien habla lo dice con un verbo («@x le contesta»), sin la frase.
- [ ] Cada clip tiene `sound` (ambiente y efectos) y ninguno pide música: la música va en el montaje.
- [ ] Ninguna descripción lleva segundos, sonido, rótulos ni movimientos de cámara.
- [ ] Cada descripción compone en capas (primer término, medio, fondo), dice hacia dónde mira cada
      personaje y deja libre el tercio inferior.
- [ ] La hora del día está descrita con lo que se ve (sol, cielo, sombras), no solo con la palabra.
- [ ] En los tramos donde alguien habla en cuadro, se dice que mueve los labios si la frase es «en voz
      baja» o «con media sonrisa».
- [ ] Cada tramo que hace protagonista a un rasgo de identidad (ojos, pelo) dice su color, y ningún
      efecto lo deja cambiado: el tramo dice que pasa y el «así termina» describe el rasgo normal.
- [ ] El último clip es el cliffhanger.

## QA de la escena

- [ ] `review_shots` del episodio sin **bloqueos** (ver `references/15-qa-escena.md`). Cada bloqueo se ha
      enseñado al usuario con su arreglo y se ha corregido (`update_shot` + `review_shots`), o el usuario
      ha decidido generar igualmente (`ignore_review_blockers` / `ignore_scene_qa`).
- [ ] Los **avisos** del QA se han contado al usuario (no frenan, pero los decide él).
- [ ] Ninguna frase sin personaje: la narración la dice el **narrador**, creado como personaje con su voz.

## Coste

- [ ] Estimación hecha con `estimate_production_cost` y comunicada al usuario.
- [ ] Aprobación explícita del usuario para ese importe.
