# Dédalo — Mini-historia interactiva del spike: "El contrato"

Thriller romántico vertical (9:16), español de España, estética hiperrealista
cinematográfica, 8s por plano. Grafo mínimo: 1 decisión → 2 ramas → 2 finales.

## Personajes (biblia de referencia — anclaje de identidad)

### Lucía Marín, 28
Mujer española, 28 años, pelo castaño ondulado largo hasta los hombros, ojos
marrones expresivos, piel clara, complexión delgada, facciones suaves. Vestido
elegante azul marino de tirantes. Expresión base: determinación con un punto de
vulnerabilidad. Iluminación que la favorece, cálida.

### Adrián Montenegro, 36
Hombre español, 36 años, pelo negro corto peinado hacia atrás, barba corta
recortada, ojos oscuros intensos, mandíbula marcada, 1,85 m. Traje gris marengo
sin corbata, camisa blanca. Expresión base: control y misterio, mirada penetrante.

### Localización: Villa Montenegro
Gran salón de una mansión moderna de lujo al atardecer: ventanales del suelo al
techo, suelo de mármol, mobiliario minimalista oscuro, luz dorada cálida que entra
de lado, al fondo luces de ciudad. De noche en los finales.

## Grafo narrativo

```
                 ┌─────────────────────────┐
                 │ N1 · "La propuesta"      │
                 │ Adrián ofrece el contrato│
                 └───────────┬─────────────┘
          [Aceptar]          │          [Investigar]
        ┌────────────────────┴────────────────────┐
        ▼                                          ▼
┌───────────────────┐                   ┌────────────────────┐
│ N2A · "La         │                   │ N2B · "Los         │
│ habitación"       │                   │ documentos"        │
│ fotos de su       │                   │ el teléfono suena: │
│ familia; Adrián   │                   │ es su madre        │
│ aparece detrás    │                   └─────────┬──────────┘
└─────────┬─────────┘                             ▼
          ▼                            ┌────────────────────┐
┌───────────────────┐                  │ FINAL B · "La      │
│ FINAL A · "Un     │                  │ verdadera heredera"│
│ amor imposible"   │                  │ Lucía toma el      │
│ deciden huir      │                  │ control del imperio│
│ juntos            │                  └────────────────────┘
└───────────────────┘
```

Variable invisible de ejemplo: `confianza_adrian` (+ en Aceptar/Amor, − en Investigar).

## Planos (shot list) con prompts

Para cada nodo: (a) prompt de PRIMER FOTOGRAMA (gpt-image-2, desde ficha base del
personaje), (b) prompt de MOVIMIENTO (Veo ImageToVideo, 8s, 9:16).

### N1 · La propuesta
- Fotograma: "Lucía Marín de pie en el gran salón de Villa Montenegro al atardecer,
  luz dorada lateral, sostiene un documento, expresión de duda; al fondo desenfocado
  un hombre de traje gris. Plano medio, vertical 9:16, cinematográfico."
- Movimiento: "La cámara se acerca lentamente a Lucía mientras baja la mirada al
  contrato y luego levanta los ojos con determinación; leve brillo de las luces de
  la ciudad al fondo. Tono íntimo y tenso."

### N2A · La habitación (rama Aceptar)
- Fotograma: "Lucía Marín en una habitación en penumbra de la mansión, de noche,
  mirando una pared con fotografías enmarcadas de una familia; su rostro
  sorprendido e inquieto. Vertical 9:16."
- Movimiento: "Lucía recorre con la mirada las fotos; detrás de ella, desenfocado,
  aparece la silueta de Adrián Montenegro acercándose. Suspense."

### N2B · Los documentos (rama Investigar)
- Fotograma: "Lucía Marín sentada a un escritorio de noche, examinando documentos a
  la luz de una lámpara, teléfono móvil sonando sobre la mesa iluminando su cara.
  Vertical 9:16."
- Movimiento: "Lucía pasa documentos, se detiene alarmada en uno; el teléfono vibra y
  ella lo mira dudando si contestar. Tensión creciente."

### FINAL A · Un amor imposible
- Fotograma: "Lucía Marín y Adrián Montenegro frente a frente muy cerca en el salón
  de noche, mirándose, expresión de entendimiento y alivio. Vertical 9:16."
- Movimiento: "Se acercan lentamente, Adrián le toma la mano; la cámara gira
  suavemente alrededor. Romántico, cálido."

### FINAL B · La verdadera heredera
- Fotograma: "Lucía Marín sola de pie en el salón de la mansión de noche, postura
  firme y segura, luces de ciudad al fondo, expresión de poder y calma. Vertical 9:16."
- Movimiento: "La cámara retrocede revelando el gran salón ahora suyo; Lucía avanza
  un paso con seguridad. Triunfal, frío."

## Textos de decisión (para el reproductor)
- Tras N1: «¿Firmas el contrato?» → [Aceptar el matrimonio] · [Investigar a Adrián]
