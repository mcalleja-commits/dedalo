# Dirección de cámara

La mayoría de los vídeos generados con IA fracasan por una cámara aleatoria que deambula sin rumbo. Aquí
**el movimiento de cámara es una decisión narrativa**: cada clip tiene un movimiento elegido a
propósito por lo que debe sentir el espectador.

## Vocabulario de movimientos

Usa el **verbo exacto** de la columna "Escribe" en el prompt del clip.

| Movimiento | Escribe (en el prompt) | Emoción que transmite | Úsalo para |
|---|---|---|---|
| Acercamiento | *slow dolly push-in* / lento travelling de avance | Intimidad, revelación, tensión que crece | Una frase clave, darse cuenta de algo, una amenaza que se acerca |
| Alejamiento | *slow dolly pull-out* / lento travelling de retroceso | Soledad, abandono, consecuencia | El final de una escena, el personaje queda solo con lo que ha pasado |
| Órbita | *camera slowly orbits around* | Tensión, confusión, momento decisivo | Un personaje atrapado entre dos opciones, una confrontación |
| Elevación con grúa | *crane up and back* | Pequeñez frente al mundo, épica, distancia | Revelar el entorno, cerrar una secuencia, establecer un lugar |
| Contrapicado | *low-angle tilt up* | Poder, amenaza, dominio | Presentar al antagonista, un personaje que impone |
| Picado | *high-angle looking down* | Vulnerabilidad, derrota | El personaje en el suelo, vigilado, superado |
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
| Amenaza o antagonista | Contrapicado | Acercamiento lento |
| Persecución, huida o pelea | Cámara en mano | Seguimiento |
| Momento decisivo | Órbita lenta | Acercamiento |
| Soledad o derrota | Alejamiento | Grúa hacia arriba, o picado |
| Cliffhanger | Acercamiento rápido a la cara o cámara fija sobre la reacción | Cambio de foco a la amenaza |

## Las tres reglas

1. **El verbo de movimiento va primero.** Colócalo entre las **primeras 8-10 palabras** del prompt. Si lo
   dejas al final, se ignora.
2. **Un movimiento por clip.** La mayoría de los modelos hacen mucho mejor un único movimiento limpio que
   dos. Si necesitas un acercamiento y luego una órbita, son **dos clips** (encadenados si es la misma
   toma). Algunos modelos (p. ej. MiniMax H3) pueden encadenar movimientos dentro de un clip si se da a
   cada uno su propio segmento de tiempo; úsalo solo si el modelo lo admite y de verdad hace falta.
3. **Añade una palabra de ritmo:** *lento*, *suave*, *slow*, *gentle*. Los movimientos lentos se
   renderizan nítidos; los rápidos tienden a deformar y difuminar el fotograma.

## Cámara y encadenado

- En un clip que se va a **encadenar** con el siguiente, la cámara debe **quedar fija** en el último
  segundo. Si el movimiento sigue en el punto de corte, el clip siguiente no puede alinearse.
- El clip encadenado arranca con la **cámara fija** durante el segundo de pausa y después hace su
  propio movimiento.

## Ejemplo: el mismo sujeto, tres emociones

Con la misma imagen inicial (una figura sola al borde de un acantilado), solo cambia la línea de cámara:

1. *"Slow dolly push-in on the figure at the cliff edge. Wind moves the grass. Ambient sound: wind,
   distant gulls."* → intimidad, algo va a pasar.
2. *"Camera slowly orbits the figure at the cliff edge, left to right. The sea churns below. Ambient
   sound: wind, waves."* → duda, momento decisivo.
3. *"Crane up and back from the figure at the cliff edge, revealing the full coastline. Golden-hour
   light. Ambient sound: wind."* → pequeñez frente al mundo.

## Errores típicos

- Ningún movimiento indicado: la cámara deambula al azar.
- Dos o tres movimientos en el mismo clip.
- Movimientos rápidos sin necesidad: imagen deformada.
- El mismo movimiento en todos los clips del episodio: el episodio se vuelve plano.
