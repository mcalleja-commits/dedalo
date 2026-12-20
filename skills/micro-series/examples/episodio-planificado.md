# Ejemplo · Episodio planificado

Serie: *La Sustancia*. Episodio **E1 · La celda**. Duración acordada: ~60 s. Modelo con clips de
**1 a 10 s**.

- **Localización dominante:** Laboratorio subterráneo.
- **Lugar y luz** (iguales en la descripción de cada clip de la escena): *"en el @laboratorio, de noche,
  bajo fluorescentes fríos con un tubo parpadeando"*.
- **Cliffhanger:** el cristal de la celda se raja y la sustancia se pega a él con la forma de una mano.

## Clips

| # | Relación | Dur. | Cámara | Qué pasa |
|---|---|---|---|---|
| 1 | Escena nueva (exterior) | 7 s | Aérea descendiendo | Establecimiento: un edificio aislado en el bosque de noche. Voz en off. `on_screen_text`: «CENTRO DE INVESTIGACIÓN · 03:12» (va en el montaje) |
| 2 | Escena nueva (dominante) | 10 s | Travelling de avance lento | José Agustín ante la celda; la sustancia negra se mueve sola. Termina **quieto, mirándola, cámara fija** |
| 3 | **Encadenado** con 2 | 10 s | Cámara fija → acercamiento lento | Mantiene la pose un segundo; se acerca al cristal y habla a la sustancia |
| 4 | Corte (misma escena) | 4 s | Plano detalle fijo | Inserto: la sustancia se estira hacia el cristal, como si le oyera |
| 5 | Corte (misma escena) | 9 s | Primer plano fijo | Reacción de José Agustín; susurra. Termina **inmóvil, conteniendo el aliento** |
| 6 | **Encadenado** con 5 | 10 s | Cámara fija | Mantiene la pose; un crujido; levanta la vista despacio |
| 7 | Corte (misma escena) | 8 s | Acercamiento lento | Cliffhanger: el cristal se raja; la sustancia toma forma de mano |

Total: **58 s** (la duración acordada era ~60 s). Cadenas: 2→3 y 5→6 (ninguna supera 4 clips). El
inserto 4 y la reacción 5 son cortes porque cambian de encuadre: no pueden salir del último fotograma
del clip anterior.

## Descripciones de dos clips encadenados

La descripción es solo la escena, lo que ve el usuario, empezando por el encuadre. El movimiento de
cámara va en `camera_motion` y el compilador lo pone justo detrás del estilo.

**Clip 2** (`transition: cut`, abre la escena dominante):

- `camera_motion` (catálogo, `dolly_in`, con la pausa final para encadenar): *"Camera: dolly in.
  Movement: move the camera physically forward in a straight line toward José Agustín. Speed: slow and
  gentle. … The camera comes to a complete stop for the last second."*

> Plano medio de @jose_agustin, pelo canoso despeinado y gafas de seguridad en la frente. En primer
> término, desenfocado, el borde metálico de la celda de contención de cristal blindado; en el término
> medio, él, de pie a la derecha del encuadre, con la mirada clavada en el interior; al fondo, el
> @laboratorio en penumbra. Dentro de la celda, una masa de sustancia negra y brillante se mueve sola,
> ondulando como si respirara. Él sostiene el bolígrafo detenido sobre la libreta, sin escribir.

`timeline`:

```
0-4:  la sustancia ondula despacio; @jose_agustin la observa sin parpadear.
4-8:  @jose_agustin baja la libreta unos centímetros y entorna los ojos.
8-10: @jose_agustin se queda completamente inmóvil, mirándola fijamente.
```

`sound`: *"zumbido eléctrico, un tubo fluorescente chisporroteando."*

`last_frame_context` («así termina»): *"@jose_agustin de pie en el centro, a un metro de la celda de
cristal, de perfil, con la libreta en la mano izquierda y el bolígrafo en la derecha; la sustancia negra
dentro de la celda; nadie más en cuadro."*

**Clip 3** (`transition: continue`): parte de ese estado. José Agustín ya está ante la celda, así que
no «llega»: da un paso.

- `camera_motion` (catálogo, `dolly_in`, más lento): *"Camera: dolly in. Movement: move the camera
  physically forward in a straight line toward José Agustín. Speed: very slow. …"*
- La pose mantenida del primer segundo no se escribe: la añade el compilador porque el clip lleva el
  último fotograma del 2.

> Plano medio corto de @jose_agustin a la derecha del encuadre, frente al cristal de la celda; dentro,
> a la izquierda, la sustancia negra. Al fondo, el @laboratorio en penumbra.

`timeline`:

```
0-3:  @jose_agustin da un paso hacia el cristal.
3-8:  @jose_agustin acerca la cara a la celda y le habla en voz baja.
8-10: la sustancia se pega al otro lado del cristal, frente a su cara.
```

`sound`: *"zumbido eléctrico, su respiración."*

`lines`: `[{ kind: "dialogue", character: "José Agustín", text: "¿Qué eres… y por qué me estás mirando?" }]`
(el diálogo va **solo** aquí, nunca dentro de `description`; su voz sale de la ficha).

`last_frame_context`: *"@jose_agustin en primer plano, la cara casi pegada al cristal, a la derecha del
encuadre; la sustancia negra pegada al otro lado del cristal, a la izquierda."*

## Por qué está planificado así

- **Clip 1** abre el mundo con voz en off y el rótulo en `on_screen_text` (se incrusta en el montaje):
  es el primer episodio.
- **2 → 3** es la misma toma: el clip 2 termina en pose quieta con la cámara fija y el 3 la mantiene un
  segundo antes de moverse. El corte no se nota.
- **4 y 5** son cortes: cambia el encuadre, así que no heredan imagen y arrancan desde las referencias,
  con el mismo lugar y luz en la descripción. Además, el clip 5 reancla la cara del protagonista.
- **Un hablante por clip** (aquí solo habla José Agustín; en una conversación con varios personajes en el mismo plano y `audio_mode: "references"`, podrían hablar por turnos en un solo clip) y cada frase cabe en su duración (clip 3: 8 palabras en 10 s, con el segundo de pausa inicial).
- **Un movimiento por clip**, en `camera_motion` y nunca en la descripción.
