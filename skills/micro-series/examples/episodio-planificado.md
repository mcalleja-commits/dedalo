# Ejemplo · Episodio planificado (escena montada)

Serie: *La Sustancia*. Episodio **E1 · La celda**. Duración acordada: ~60 s. Modelo con clips de
**4 a 30 s** (Muse). Cada clip es una **escena montada** (`clip_kind: "scene"`, el valor por defecto): una
generación de ≤ 15 s con 2-6 planos dentro que el modelo corta solo. Ver
`references/09-planificacion-clips.md`, «Escena montada».

- **Localización dominante:** Laboratorio subterráneo (`@laboratorio`).
- **Luz** (las mismas palabras en todos los clips de la escena): *"de noche, bajo fluorescentes fríos con
  un tubo parpadeando"*.
- **Eje de la escena 2** (el mismo en sus tres clips): *"La cámara a la izquierda de la celda; @jose_agustin
  a la derecha del cuadro, la celda de cristal a la izquierda."*
- **Cliffhanger:** el cristal de la celda se raja y la sustancia se pega a él con la forma de una mano.

## Clips

| # | Escena del guion | Relación | Dur. | Planos dentro | Frases |
|---|---|---|---|---|---|
| 1 | S1 · Exterior | Escena nueva | 7 s | 2: general aéreo del edificio en el bosque → plano medio de la puerta con la luz encendida | Voz en off (va en el montaje). `on_screen_text`: «CENTRO DE INVESTIGACIÓN · 03:12» |
| 2 | S2 · La celda (1/3) | Escena nueva | 15 s | 4: general de situación → plano medio de José Agustín → detalle de la sustancia → plano medio corto, se acerca | 1 de José Agustín, en el plano 4 |
| 3 | S2 · La celda (2/3) | Corte (misma escena) | 14 s | 4: detalle de la sustancia que se estira → primer plano de él → sobre el hombro hacia la celda → primer plano, contiene el aliento | 1 de José Agustín, en el plano 2 |
| 4 | S2 · La celda (3/3) | Corte (misma escena) | 13 s | 4: plano medio, un crujido → detalle del cristal que se raja → primer plano de él → plano medio de la mano de sustancia en el cristal | — |

Total: **49 s** más la voz en off del montaje (≈ 60 s acordados). La escena 2 dura ~42 s: se parte en
tres clips de ≤ 15 s, cortando en pausas (una mirada, un silencio), nunca a mitad de una frase. Los tres
llevan el mismo `axis` y la misma luz; son `cut` porque cada uno abre con otro encuadre (el último
fotograma del anterior viaja como referencia de continuidad).

## El clip 2 completo

```
clip_kind: "scene", scene_id: "S2", beat_ids: ["S2.B1", "S2.B2"], duration_seconds: 15, transition: "cut"
characters: ["José Agustín"]
description: "De noche en el @laboratorio, bajo fluorescentes fríos con un tubo parpadeando: @jose_agustin,
  de pie a la derecha, observa la celda de cristal de la izquierda, donde una masa de sustancia negra se
  mueve sola."
axis: "La cámara a la izquierda de la celda; @jose_agustin a la derecha del cuadro, la celda de cristal a
  la izquierda."
timeline:
  0-3     shot "Wide shot, three-quarter angle, static"
          action "@jose_agustin, libreta en mano, mira la celda; dentro, la sustancia ondula como si respirara."
  3-6     shot "Medium shot of @jose_agustin, static"
          action "@jose_agustin baja la libreta unos centímetros y entorna los ojos."
  6-9     shot "Insert of the black substance behind the glass, slow push-in"
          action "La sustancia negra se estira despacio hacia el cristal."
  9-15    shot "Medium close-up of @jose_agustin, slow push-in"
          action "@jose_agustin da un paso hacia el cristal y le habla en voz baja, moviendo los labios."
lines: [{ kind: "dialogue", character: "José Agustín", text: "¿Qué eres… y por qué me estás mirando?" }]
last_frame_context: "@jose_agustin a la derecha, con la cara cerca del cristal y la libreta en la mano
  izquierda; la sustancia pegada al otro lado, a la izquierda."
sound: "Zumbido eléctrico y el chisporroteo de un tubo fluorescente."
```

Lo que **no** se escribe: ni `camera_motion` (la cámara va en el `shot` de cada plano), ni encuadres en la
descripción, ni la frase dentro de `description` o de `action`, ni «corte», el idioma o las etiquetas de
imagen. El compilador escribe la frase dentro del plano 4 (`José Agustín says: "…"`) porque su `action`
dice que habla.

## Por qué está planificado así

- **Una escena del guion = uno o varios clips de ≤ 15 s**, nunca un clip por plano: dentro de una
  generación el modelo mantiene la cara, el decorado, el eje y la luz entre los planos.
- **Cada plano tiene otro tamaño** que el anterior, desde el mismo lado del decorado, y dura 1,5-4 s (el último del clip 2, 6 s,
  porque lleva la frase: 8 palabras ≈ 3,5 s más la pausa final).
- **Un general por escena** (el primer plano del clip 2); el resto, planos medios, primeros planos,
  detalles y sobre el hombro.
- **La frase cae en su plano**: una por plano, en el de quien la dice, y cabe a ~2,5 palabras/s.
- **El «así termina»** de cada clip es el punto de partida del siguiente (aquí, la cara de José Agustín
  cerca del cristal, de donde arranca el detalle de la sustancia del clip 3).
- **El clip 1** abre el mundo sin diálogo de boca: la voz en off y el rótulo van en el montaje.
