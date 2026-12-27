# Paso 4 · Localizaciones

Antes de empezar, lee `elementos.md` (método imagen maestra → hoja → elemento).

## Objetivo

Que **cada lugar donde ocurre algo** tenga su ficha, su imagen maestra y su hoja de referencia. Sin
ellas, el modelo se inventa el sitio en cada clip y la escena "salta" de un plano a otro.

## Abrir el paso

Extrae del guion los lugares que ya aparecen y propón la lista: «Veo estos lugares: el laboratorio, el
aparcamiento y el bosque. ¿Los describes tú o los completo yo?». Opciones: «Los describo yo» ·
«Créalos tú a partir del guion».

Igual que con los personajes: si los describe, completa lo que falte, guarda, muestra y pregunta
«Añadir otro lugar» · «Pasar al siguiente paso». Si te los delega, créalos todos, resúmelos y sigue.

## Granularidad: un lugar real = una localización

Un edificio **no** es una localización. Dentro de una casa, el **salón**, la **cocina**, el **sótano**,
el **dormitorio** y el **exterior** son localizaciones **distintas**, cada una con su imagen. La regla:
si la cámara puede estar ahí y lo que se ve es diferente, es otra localización.

Nómbralas de forma que se entienda la relación: *Salón de La Solana*, *Cocina de La Solana*.

No crees localizaciones que la historia no usa: cada una cuesta dos imágenes.

## La ficha de la localización

| Campo | Qué poner |
|---|---|
| **Nombre** | Su `@nombre` en los clips |
| **Tipo** | Interior / exterior |
| **Descripción** | Arquitectura, materiales, mobiliario y atrezo fijo, tamaño del espacio |
| **Época y estado** | Coherente con el estilo visual (nuevo, decadente, abandonado…) |
| **Luz por defecto** | Hora del día, fuentes de luz (ventana, fluorescente, antorcha), temperatura |
| **Atmósfera** | Niebla, polvo, humedad, sonido ambiente característico |
| **Elementos fijos** | Lo que debe estar siempre en su sitio (la ventana a la izquierda, la mesa de acero en el centro) |
| **Disposición fija** (`layout`) | **Después de generar la hoja, mirándola**: una frase de ≤ 30 palabras de dónde está cada cosa respecto a las demás («Puerta metálica en la pared opuesta a la ventana redonda; mesa de cobre delante de la ventana; estanterías a la izquierda»). Va pegada a la referencia del sitio en cada clip; sin ella el modelo mueve la puerta o los muebles entre planos. Si la hoja no enseña algo que el guion necesita (un taburete, una segunda puerta), o se nombra aquí o no se usa en los planos |

Si un lugar aparece **de día y de noche** con aspecto muy distinto, crea una variante por luz
(`Laboratorio · noche`) en lugar de esperar que el modelo cambie la luz bien.

## Prompt bloqueado de la localización

Un párrafo en inglés, sin viñetas: tipo de plano (*cinematic wide establishing shot*), el lugar con sus
materiales y elementos fijos, la luz, la atmósfera y el medium del estilo visual. **Sin personajes**:
la localización tiene que estar vacía para servir de fondo a cualquier escena.

> Cinematic wide establishing shot of an isolated underground research laboratory, brushed steel
> walls, a reinforced glass containment cell in the center, a cluttered steel workbench on the left,
> cold fluorescent ceiling panels with one flickering tube, faint haze in the air, empty room with no
> people, photorealistic film still, 35mm.

## Imagen maestra y hoja

Encarga → `wait_for_jobs` → enseña → aprueba (`13-seguimiento-trabajos.md`).

1. **Imagen maestra** (`generate_location_image`): Nano Banana, 2K, con el prompt bloqueado.
   Muéstrala y ajusta hasta que el usuario la apruebe.
2. **Hoja de la localización** (`generate_location_sheet`), con la maestra como referencia:

> A professional location reference sheet of the exact same place shown in the reference image. A grid
> of six equally sized panels of the same empty location, with no people: wide establishing view,
> reverse angle looking back from the opposite side, left side view, right side view, a medium shot of
> its key feature, and a close detail of its main materials and textures. Reproduce every element
> exactly across all panels: architecture, layout, furniture, props, materials, colors and lighting.
> Same time of day and the same light sources in every panel. Every panel must be perfectly consistent
> in place, scale and lighting. Location scouting sheet, environment design sheet, cinematic film
> still quality.

   Adapta el acabado al medium del estilo visual si no es fotorrealista.

3. **Guardar** la hoja en la localización. Desde ese momento es `@Laboratorio`.

## El `alias` de la localización

Cada localización tiene, además de su `name`, un `alias` (slug único en toda la serie, auto-generado
y editable): mismo mecanismo que personajes y objetos, explicado en `elementos.md`. Sirve para
mencionarla con `@alias` en el guion de un clip (ver `09-planificacion-clips.md`), en vez de poner su
nombre exacto en `location`.

## Asignar las localizaciones (lo harás en el paso 6 y en la planificación)

- Cada episodio (nodo) lleva su **localización dominante**.
- Cada clip que ocurre en **otro** lugar lleva su propia localización.

Si una localización existe pero no se asigna a ningún nodo ni clip, **no se usa** como referencia:
es un fallo frecuente. La checklist antes de generar lo comprueba.

## Errores típicos

- Una sola localización para toda una casa.
- Incluir personajes en la imagen de la localización.
- Crear localizaciones y no asignarlas a los episodios ni a los clips.
- Esperar que el modelo cambie de día a noche sin una variante de luz.
