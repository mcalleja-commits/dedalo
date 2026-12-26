# Tamaños de plano y ángulos de cámara

El movimiento de cámara está en `10b-catalogo-movimientos.md`. Este archivo cubre las otras dos
decisiones de cada clip:

- **Tamaño de plano:** cuánto del sujeto se ve.
- **Ángulo:** desde dónde se mira.

Fuente: la guía de Kapwing *The complete AI camera prompt guide* (9 tamaños y 22 ángulos), adaptada al
formato vertical de las micro-series.

## Dónde se escriben

- **Tamaño y ángulo van en el campo `framing`** del plano, nunca en la descripción:
  `{"size": "plano_medio_corto", "angle": "contrapicado", "side": "tres_cuartos"}`. Las claves son las de
  las tablas de abajo (`size`: tamaños; `angle`: altura de la cámara y holandés; `side`: posición respecto
  al personaje). El compilador lo traduce con la geometría («medium close-up (from the chest up)…») para
  el fotograma y el vídeo, y el QA de la escena lo comprueba. Plano de dos, plano de un personaje y plano
  de situación no son claves: salen del tamaño y de quién está en cuadro (`state.characters`).
- **El movimiento va en `camera_motion`**, nunca en la descripción (ver `10-direccion-camara.md`).
- **Un tamaño y un ángulo de partida por clip.** Si el movimiento cambia el tamaño (un *dolly in* de
  plano medio a primer plano), el tamaño final se escribe en el *End* de `camera_motion` y en el «así
  termina». Los dos deben decir lo mismo.
- **El ángulo no cambia dentro del clip** salvo que lo cambie el propio movimiento (una grúa, un arco).
  Un ángulo distinto es otro clip.

## Tamaños de plano

En vertical (9:16) la pantalla es estrecha. Los planos cortos (medio, medio corto, primer plano) son la
base de una micro-serie. Los generales se usan poco y con el sujeto bien colocado en la mitad de la
pantalla, porque en un móvil se ve muy pequeño.

| Tamaño | Término (EN) | Qué se ve (escríbelo así) | Úsalo para |
|---|---|---|---|
| **Gran plano general** | extreme wide shot | El lugar domina; el personaje es muy pequeño dentro de él | Abrir un episodio, escala, soledad, espectáculo |
| **Plano general** | wide shot | El personaje entero con mucho entorno alrededor; se leen él y el lugar | Situar la acción, acción física, quién está dónde |
| **Plano entero** | full shot | El personaje de la cabeza a los pies, con espacio para moverse | Lenguaje corporal, vestuario, una pose completa |
| **Plano americano** | medium wide / cowboy shot | De medio muslo o rodillas hacia arriba | Personajes en acción con gesto y algo de entorno |
| **Plano medio** | medium shot | De la cintura hacia arriba; cara legible y gestos de las manos | Conversación, varios personajes en una mesa |
| **Plano medio corto** | medium close-up | Del pecho o los hombros hacia arriba; la cara manda, queda algo de lugar | Diálogo, la frase importante, la mayoría de las réplicas |
| **Primer plano** | close-up | La cara llena casi todo el cuadro; apenas hay entorno | Emoción, reacción, el cliffhanger |
| **Primerísimo primer plano** | extreme close-up | Un solo detalle de la cara (los ojos, la boca) llena el cuadro | Tensión máxima, darse cuenta de algo, un destello en los ojos |
| **Plano detalle** | insert / macro shot | Un objeto pequeño o un detalle clave de la historia, muy cerrado | La pista, la carta, la llave, la mano que coge algo |

Reglas de tamaño:

- **Un plano detalle no lleva cara.** Si la frase la dice alguien, ese clip no es un plano detalle.
- **Quien habla con voz de referencia necesita la boca visible.** En un plano general la boca es muy
  pequeña y el modelo puede no sincronizarla. Para una réplica, mejor plano medio corto o primer plano.
- **Varios personajes:** plano medio o americano. En un primer plano solo cabe uno.

## Ángulos de cámara

### Altura de la cámara

| Ángulo | Término (EN) | Desde dónde mira | Qué transmite |
|---|---|---|---|
| **A la altura de los ojos** | eye level | A la altura de los ojos del personaje, recta, sin inclinar | Naturalidad, igualdad; el ángulo neutro por defecto |
| **A la altura de los hombros** | shoulder level | Un poco por debajo de los ojos, casi recta | Cercanía con algo de fuerza; conversación |
| **A la altura de la cadera** | hip level | A la altura de la cintura del personaje | Físico, informal; duelos y gestos con las manos |
| **A ras de suelo** | ground level | Casi tocando el suelo; el suelo llena la parte baja del cuadro | Textura, escala, pasos que llegan |
| **Picado** | high angle | Por encima del personaje, mirando hacia abajo | Vulnerabilidad, derrota, alguien vigilado |
| **Contrapicado** | low angle | Por debajo de los ojos del personaje, mirando hacia arriba | Poder, amenaza, dominio; el antagonista |
| **Ángulo heroico** | hero angle | Un poco por debajo, con el personaje limpio contra el fondo o el cielo | Confianza, el héroe que llega, un momento icónico |
| **Vista de pájaro** | bird's-eye view | Muy alto, casi en vertical; el personaje se ve pequeño en el lugar | Geografía, escala, mirar desde lejos |
| **Cenital** | overhead / top-down | Justo encima, mirando en vertical hacia abajo | Composición gráfica: una mesa, un mapa, posiciones |
| **Vista de gusano** | worm's-eye view | Desde el suelo, justo debajo, mirando casi en vertical hacia arriba | Algo enorme, monumental, una criatura que se alza |

### Posición respecto al personaje

| Ángulo | Término (EN) | Desde dónde mira | Qué transmite |
|---|---|---|---|
| **Tres cuartos** | three-quarter angle | A unos 45° de la cara: se ven el frente y el lado | Volumen y naturalidad; el ángulo de retrato habitual |
| **De perfil** | profile | Totalmente de lado; se lee la silueta de la cara | Claridad gráfica; dos personajes enfrentados. **Ojo:** el modelo de imagen no lo dibuja hacia el lado pedido (sale de frente o de tres cuartos). Si el personaje tiene que mirar hacia algo concreto, usa tres cuartos y que mire hacia un borde del cuadro (la QA avisa) |
| **Por detrás** | from-behind angle | Detrás del personaje, mirando hacia donde él mira | Anticipación; descubrir algo con él |
| **Sobre el hombro** | over-the-shoulder | Detrás de un personaje, con su hombro o su cabeza en primer término, mirando al otro | Diálogo con profundidad; la atención en quien está enfrente |
| **Plano subjetivo** | point of view (POV) | Desde los ojos del personaje, lo que él ve | Inmersión; ver lo que él ve |
| **Contraplano** | reverse angle | Desde el lado opuesto al clip anterior, mirando hacia atrás | Respuesta en un diálogo; la reacción del otro |

### Inclinación del horizonte

| Ángulo | Término (EN) | Cómo se ve | Qué transmite |
|---|---|---|---|
| **Plano holandés** | Dutch tilt | La cámara gira un poco sobre sí misma y el horizonte queda en diagonal | Inquietud, algo va mal |
| **Holandés extremo** | extreme Dutch tilt | Horizonte muy inclinado | Caos, pánico, la cabeza que da vueltas |
| **Del revés** | upside-down angle | La imagen girada 180°, del revés | Algo irreal, un sueño, una caída |

### Cuántos personajes y para qué

| Composición | Término (EN) | Qué se ve | Úsalo para |
|---|---|---|---|
| **Plano de un personaje** | single | Un solo protagonista en el cuadro | La réplica, la emoción de uno |
| **Plano de dos** | two-shot | Dos personajes juntos, los dos legibles y con su distancia | La relación, la tensión entre dos |
| **Plano de situación** | establishing angle | El personaje y el lugar, con sitio para entender dónde ocurre | Primer clip de una escena nueva |

Reglas de ángulo:

- **Por defecto, a la altura de los ojos y de tres cuartos.** Cambia el ángulo solo si la escena lo
  pide. Para cada ángulo distinto debes poder decir qué siente el espectador.
- **Los ángulos raros cansan.** Holandés, del revés, vista de gusano y cenital: como mucho uno o dos por
  episodio.
- **Contraplano y sobre el hombro respetan el eje.** Si en el clip anterior A miraba a la derecha, en el
  contraplano B mira a la izquierda. Lo fija `state.view.left_to_right` y la mirada en la descripción
  (*«@b mira hacia @a, a su izquierda»*). El contraplano no es una clave de `framing`: es elegir la cámara
  opuesta de la escena (en la hoja, B frente a A y D frente a C); desde ella el orden de izquierda a
  derecha se invierte, y el QA avisa si no lo pones así.
- **El plano subjetivo no muestra a quien mira.** Como mucho, se ven sus manos. En un subjetivo no
  escribas al personaje en el cuadro.
- **Picado y contrapicado son ángulos, no movimientos.** Van en `framing.angle`. Si además la cámara se
  mueve (*tilt up* para presentar a alguien que impone), el movimiento va en `camera_motion`.

## Cómo combinar los tres

Tamaño y ángulo en `framing`; quién y dónde en la descripción; el movimiento en `camera_motion`.

| Intención | Tamaño + ángulo (`framing`) | Movimiento (`camera_motion`) |
|---|---|---|
| Presentar al antagonista | Plano americano en contrapicado | `tilt_up` lento, o `static` |
| La frase clave de un diálogo | Plano medio corto, tres cuartos, a la altura de los ojos | `dolly_in` muy lento, o `static` |
| Respuesta en un diálogo | Plano medio corto sobre el hombro, contraplano | `static` |
| Alguien derrotado | Plano general en picado | `dolly_out` lento |
| Llegar a un lugar nuevo | Gran plano general, plano de situación | `drone_push_in` o `crane_down` |
| Darse cuenta de algo | Primerísimo primer plano de los ojos | `slow_zoom_in`, o `static` |
| La pista que importa | Plano detalle, cenital o de tres cuartos | `static`, o `slider_left` / `slider_right` corto |
| Pánico | Primer plano en holandés | `handheld` |

Errores típicos:

- El encuadre escrito en la descripción en lugar de en `framing` (o en los dos con palabras distintas).
- Un tamaño en la descripción y otro distinto en el *End* de la cámara o en el «así termina» sin un
  movimiento que lo explique.
- Dos personajes que hablan en un primer plano: no caben.
- Todos los clips de una escena con el mismo tamaño: el episodio se vuelve plano. El QA avisa.
- Una escena de 3 o más planos sin ningún plano abierto (general o entero): nadie sabe dónde está cada
  uno. El QA avisa.
- Un corte entre dos planos de la misma cámara con el mismo tamaño y ángulo: parece un salto de montaje.
  Cambia el tamaño, el ángulo o la cámara. El QA avisa.
