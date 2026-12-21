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
| Diálogo (plano / contraplano) | Cámara fija | Acercamiento muy lento en la frase clave |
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

## Errores típicos

- Ningún movimiento indicado: la cámara deambula al azar.
- El movimiento de cámara escrito en la descripción en vez de en `camera_motion`.
- Dos o tres movimientos en el mismo clip.
- Movimientos rápidos sin necesidad: imagen deformada.
- El mismo movimiento en todos los clips del episodio: el episodio se vuelve plano.
