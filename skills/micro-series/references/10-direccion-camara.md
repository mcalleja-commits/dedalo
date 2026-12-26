# Dirección de cámara

La mayoría de los vídeos generados con IA fracasan por una cámara aleatoria que deambula sin rumbo. Aquí
**el movimiento de cámara es una decisión narrativa**: cada clip tiene un movimiento elegido a
propósito por lo que debe sentir el espectador.

## Vocabulario de movimientos

El movimiento va en el campo **`camera_motion`** del clip, **nunca en la descripción**. El tamaño de
plano (plano medio, primer plano…) y el ángulo (picado, contrapicado, sobre el hombro…) sí van en la
descripción, al empezar: son parte de la escena. Su vocabulario, qué se ve en cada uno y cuándo
usarlo, está en `references/10c-encuadres-y-angulos.md`. Picado y contrapicado son ángulos, no
movimientos. El compilador
pone la cámara justo detrás del estilo, que es donde el modelo la obedece.

Esta tabla es el resumen para decidir. El **texto exacto** de 46 movimientos (barridos, crash zoom, pedestal, slider, arco, walk-and-talk, snorricam, FPV, time-lapse…), con su prompt de cámara en inglés listo para `camera_motion` y si sirve para cerrar un clip que se encadena, está en `references/10b-catalogo-movimientos.md`.

| Movimiento | Verbo (en `camera_motion`) | Emoción que transmite | Úsalo para |
|---|---|---|---|
| Acercamiento | *slow dolly push-in* / lento travelling de avance | Intimidad, revelación, tensión que crece | Una frase clave, darse cuenta de algo, una amenaza que se acerca |
| Alejamiento | *slow dolly pull-out* / lento travelling de retroceso | Soledad, abandono, consecuencia | El final de una escena, el personaje queda solo con lo que ha pasado |
| Órbita | *camera slowly orbits around* | Tensión, confusión, momento decisivo | Un personaje atrapado entre dos opciones, una confrontación |
| Elevación con grúa | *crane up and back* | Pequeñez frente al mundo, épica, distancia | Revelar el entorno, cerrar una secuencia, establecer un lugar |
| Cámara en mano | *handheld tracking shot, following* | Urgencia, caos, realismo | Persecuciones, huidas, peleas, pánico |
| Seguimiento | *smooth tracking shot alongside* | Acompañar, ritmo, determinación | Caminar y hablar, un personaje que va hacia algo |
| Paneo | *slow pan left/right* | Descubrir, vigilar | Recorrer un espacio, descubrir quién está en la sala |
| Cámara fija | *static locked-off shot* | Calma tensa, observación, peso de las palabras | Diálogos, reacciones, **el final de un clip que se encadena** |
| Cambio de foco | *rack focus from … to …* | Desviar la atención, revelar | Pasar de un objeto (la pista) a la cara del personaje |
| Aérea | *aerial drone shot slowly descending* | Situar, escala | Clips de establecimiento al abrir un episodio |

## Qué movimiento para cada tipo de escena

| Escena | Primera opción | Alternativa |
|---|---|---|
| Establecer un lugar | Aérea o grúa | Paneo lento |
| Diálogo (plano de dos) | Acercamiento muy lento hacia la frase clave | Plano fijo; contraplano corto solo en la réplica clave |
| Revelación o giro | Acercamiento lento | Cambio de foco |
| Amenaza o antagonista | Plano en contrapicado con cámara fija o *tilt up* | Acercamiento lento |
| Persecución, huida o pelea | Cámara en mano | Seguimiento |
| Momento decisivo | Órbita lenta | Acercamiento |
| Soledad o derrota | Alejamiento | Grúa hacia arriba, o plano en picado |
| Cliffhanger | Acercamiento rápido a la cara o cámara fija sobre la reacción | Cambio de foco a la amenaza |

## Las reglas

1. **La cámara va en su campo, nunca en la descripción.** Escribe el movimiento en `camera_motion`; el
   compilador lo pone **justo detrás del estilo**, al principio del prompt. Si va al final, el modelo lo
   ignora: el 16/17-12-2026, el mismo clip con «truck right» en Seedance
   2.5 Reference hizo el movimiento con la cámara detrás del estilo y se quedó quieto con la cámara
   detrás de la descripción. Si además lo escribes en la descripción, se duplica o se contradice.
2. **Un movimiento por clip.** La mayoría de los modelos hacen mucho mejor un único movimiento limpio que
   dos. Si necesitas un acercamiento y luego una órbita, son **dos clips** (encadenados si es la misma
   toma). Algunos modelos (p. ej. MiniMax H3) pueden encadenar movimientos dentro de un clip si se da a
   cada uno su propio segmento de tiempo; úsalo solo si el modelo lo admite y de verdad hace falta.
3. **Añade una palabra de ritmo:** *lento*, *suave*, *slow*, *gentle*. Los movimientos lentos se
   renderizan nítidos; los rápidos tienden a deformar y difuminar el fotograma.

4. **Motivada.** Cada movimiento responde a la intención del plano (ver `09-planificacion-clips.md`,
   punto 6): se acerca cuando crece la tensión o alguien descubre algo, se aleja para aislar o revelar,
   acompaña a quien se mueve, se queda fija cuando lo importante es la interpretación. Si no sabes decir
   por qué se mueve, déjala fija.
5. **Di dónde acaba.** Termina `camera_motion` con el encuadre final (*"…ending on a medium close-up of
   Aristeo, camera still for the last second"*): así el «así termina» y la cámara cuentan lo mismo.

## Cámara y encadenado

- En un clip que se va a **encadenar** con el siguiente, la cámara debe **quedar fija** en el último
  segundo. Si el movimiento sigue en el punto de corte, el clip siguiente no puede alinearse.
- El clip encadenado arranca con la **cámara fija** durante el segundo de pausa y después hace su
  propio movimiento.

## Ejemplo: el mismo sujeto, tres emociones

Con la misma descripción (*"Una figura sola al borde del acantilado; el viento mueve la hierba. Luz
dorada de atardecer. Sonido: viento y gaviotas lejanas."*), solo cambia `camera_motion`:

1. `dolly_in`: *"Camera: dolly in. Movement: move the camera physically forward in a straight line toward
   the main subject…"* → intimidad, algo va a pasar.
2. `orbit_cw`: *"Camera: clockwise orbit. Movement: circle clockwise around the main subject at a
   consistent radius…"* → duda, momento decisivo.
3. `crane_up`: *"Camera: crane up. Movement: travel smoothly upward through open space…"* → pequeñez
   frente al mundo.

La descripción no cambia: es la escena. Los textos completos de cada movimiento están en
`10b-catalogo-movimientos.md`.

## Cobertura: planificar para contar, no para rellenar

Un episodio no es una sola cámara fija que graba la acción: cada **beat** del guion puede llevar varios
planos. La cobertura es el reparto de la acción en tomas que se montan juntas para que el espectador
entienda, sienta y recuerde. Es la diferencia entre «filmar» y «contar».

### Plano de situación

Al entrar en un lugar nuevo, **el primer plano lo sitúa**: UN plano general corto (≤ 5 s), con la cámara
quieta o lenta y los personajes ya en su sitio. Es el único general de la escena (v5, como Buzzy): el resto,
planos medios, primeros planos y detalles, que no enseñan la habitación y no dan pie a que el modelo la invente.

### Diálogos

**Escena montada (por defecto):** plano y contraplano dentro del clip. Cada réplica en el primer plano o
plano medio corto de quien habla (o sobre el hombro del que escucha), una frase por plano, y la reacción
del otro cuando importa. El modelo genera todos los planos juntos, así que cortar ya no rompe la
continuidad. Cada encuadre va en `timeline[].shot`, en inglés («Close-up of @bibo, static»,
«Over-the-shoulder of @elian toward @bibo»). Respeta el eje: quien está a la izquierda mira a la derecha
del cuadro en su primer plano, y al revés.

**Plano a plano:** una conversación entre personajes que están juntos se rueda por defecto en **un plano de dos** (o de
grupo), con un solo movimiento de cámara que acompañe la tensión: un acercamiento lento hacia la frase
clave, un paneo suave entre los dos o un plano fijo. Caben varias réplicas y el clip dura lo que dure ese
plano (hasta el máximo del modelo; ver `09-planificacion-clips.md`, «Un clip = un plano»). Escribe dónde
está cada uno (izquierda / derecha) y quién habla en cada tramo.

Corta a un **primer plano** (o a un over-the-shoulder) solo cuando una réplica o una reacción tiene peso
dramático propio: la frase que cambia la escena, la cara que se descompone. Ese plano es corto (3-6 s) y
luego se vuelve al plano de dos si la conversación sigue. Cada corte es un riesgo de continuidad, así que
el plano/contraplano réplica a réplica es la excepción, no la regla.

### Inserto del objeto

Cuando un personaje nombra, coge o lee un objeto clave, un **inserto** (PP de la mano con el objeto, o
PP del objeto solo con rack focus) lo ancla para que el espectador lo recuerde. Sin inserto, el
espectador no ve qué es y el objeto no "existe" en la trama.

### Plano de reacción

Tras una revelación o un giro, un **plano de reacción** (PMC o PP de la cara de quien lo escucha)
muestra el impacto. No hace falta que hable: su expresión dice todo. Sin reacción, el espectador no
siente que el giro importa.

### Eje de 180°

La cámara debe quedarse de un solo lado de la línea imaginaria que une a los dos personajes (el eje).
Cruzar el eje sin motivo (un tercer plano desde el otro lado) desorienta: quien miraba a la derecha
ahora mira a la izquierda. Cuándo se puede cruzar: con un plano neutral de por medio (cenital, perfil de
ambos), o siguiendo a un personaje que se mueve de un lado al otro, o tras un corte de tiempo/lugar.

Coherencia práctica: en el plano/contraplano, A mira **hacia la derecha** del cuadro y B mira **hacia la
izquierda**, siempre. Si A cambia de lado, el espectador piensa que A y B se movieron o que son otras
personas.

### Duraciones mixtas y ritmo

No todo a 5 s. Los insertos y las reacciones suelen ser más cortos (2-4 s): lo justo para que se vea.
Los planos de acción, diálogo o tensión pueden alargar a 6-10 s. La variedad de duraciones da ritmo; la
monotonía (todos a 5 s) aplana el episodio.

### Cortar dentro de la acción

Nunca cortes en reposo: corta **mientras algo se mueve**. El espectador sigue el gesto (la mano que
empieza a coger el vaso en el plano 1 termina de cogerlo en el plano 2) y el corte desaparece. Si
cortas en reposo (el personaje quieto, luego otro quieto), el corte se siente como un salto sin causa.

### Cómo se traduce a plan_shots

Un **beat del guion** («Max entra, se sienta, abre el sobre y lee la carta en silencio. Su expresión
cambia») puede desglosarse en:

1. Plano general: Max entra por la puerta del bar y se acerca a la mesa (situación, 5 s).
2. Plano medio: Max se sienta, coge el sobre de la mesa y lo abre (3 s).
3. Inserto: PP de la carta en sus manos mientras la lee, con rack focus del sobre al texto (3 s).
4. Plano medio corto: la cara de Max, su expresión pasa de curiosidad a alarma (4 s).

Los cuatro se encadenan (`continue`). **Un beat, cuatro planos:** situación, acción, inserto del objeto
clave, reacción. Sin inserto, la carta no existe; sin la reacción, el contenido no importa.

## Errores típicos

- Ningún movimiento indicado: la cámara deambula al azar.
- El movimiento de cámara escrito en la descripción en vez de en `camera_motion`.
- Dos o tres movimientos en el mismo clip.
- Movimientos rápidos sin necesidad: imagen deformada.
- El mismo movimiento en todos los clips del episodio: el episodio se vuelve plano.
- Un beat complejo (diálogo de tres turnos + un objeto + una revelación) resuelto en un solo plano de
  12 s: el espectador no sabe a dónde mirar y la trama no se fija. Separa en planos cortos.
