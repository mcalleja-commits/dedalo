# Paso 5 · Objetos clave

Antes de empezar, lee `elementos.md`.

## Objetivo

Dar identidad visual fija a los **objetos que importan a la trama**, para que el maletín, el colgante o
la carta salgan iguales en cada clip. Es un paso **opcional**: muchas series no lo necesitan.

## ¿Qué objeto merece ficha?

Solo los que cumplen al menos una de estas condiciones:

- Son una **pista** o forman parte del secreto (la carta, el frasco, el anillo).
- Aparecen en **varios episodios** y el espectador debe reconocerlos.
- Se ven en **primer plano** o los personajes los manipulan en escenas clave.

El atrezo de fondo (vasos, sillas, coches de la calle) **no** necesita ficha: se describe en el clip o
forma parte de la localización.

## Abrir el paso

Propón los candidatos que salen del guion: «Para tu historia, el frasco con la sustancia negra y el
deportivo de José Agustín serían objetos clave. ¿Los creamos, añades otros o pasamos?». Opciones:
«Crear estos» · «Los describo yo» · «No hace falta, seguimos».

Si el usuario decide que no hay objetos, marca el paso como completado y sigue.

## La ficha del objeto

| Campo | Qué poner |
|---|---|
| **Nombre** | Su `@nombre` en los clips |
| **Función en la trama** | Por qué importa (es la pista 2, es el arma, es el regalo) |
| **Forma y tamaño** | Dimensiones aproximadas y escala respecto a una mano o una persona |
| **Materiales y colores** | Con acabado (metal cepillado, cuero gastado, cristal ahumado) |
| **Rasgo distintivo** | Lo que lo hace único (una abolladura, unas iniciales grabadas, una etiqueta) |
| **Estado** | Nuevo, gastado, roto… y si cambia durante la historia |

## Prompt bloqueado del objeto

Un párrafo en inglés, sin viñetas, estilo foto de producto: el objeto aislado, sus materiales, el rasgo
distintivo, fondo neutro, luz suave de estudio, el medium del estilo visual.

> Product photo of a small hand-blown glass vial with a black cork stopper, filled with a thick
> glossy black liquid that clings to the glass, a faded paper label with handwritten numbers "07-B",
> a hairline crack near the base, on a neutral grey studio background, soft even studio lighting,
> photorealistic, ultra-detailed glass and liquid texture, 100mm macro lens.

## Imagen maestra y hoja

Encarga → `wait_for_jobs` → enseña → aprueba (`13-seguimiento-trabajos.md`).

1. **Imagen maestra** (`generate_prop_image`): Nano Banana, 2K. Muéstrala y ajusta.
2. **Hoja del objeto** (`generate_prop_sheet`), con la maestra como referencia:

> A professional object reference sheet of the exact same object shown in the reference image, on a
> plain white background. Six equally sized panels: front view, back view, left side view, top view,
> a close-up of its most distinctive detail, and the object held in a human hand to show its real
> scale. Reproduce every detail exactly across all panels: shape, proportions, materials, colors,
> surface wear, labels and markings. Soft, neutral studio lighting, flat and even across all panels,
> no shadows and no background elements. Every panel must be perfectly consistent in object, scale
> and lighting. Product design sheet, orthographic reference, ultra-sharp detail.

3. **Guardar** la hoja en el objeto. Desde ese momento es `@Frasco`.

## El `alias` del objeto

Cada objeto tiene, además de su `name`, un `alias` (slug único en toda la serie, auto-generado y
editable): mismo mecanismo que personajes y localizaciones, explicado en `elementos.md`. Sirve para
mencionarlo con `@alias` en el guion de un clip (ver `09-planificacion-clips.md`), en vez de poner su
nombre exacto en `props`.

## Uso en los clips

En la planificación, lista los objetos del plano en `props` (nombre exacto). Su hoja se adjunta para
componer el fotograma inicial, junto con la del personaje y la de la localización.

No pongas más de **uno o dos objetos** por clip: cada referencia extra diluye la fidelidad de las
demás, y la cara del personaje es la que más importa.

## Objetos de estado del personaje

Si un objeto **lo lleva puesto el personaje** (una corona, un arma, una capa o un yelmo) y solo lo usa en
ciertos planos, **NO lo pongas en la hoja de referencia del personaje**: la hoja debe ser neutra (pose de
pie, manos vacías, sin accesorios). Ese objeto:
- Va como **Prop** con su propia ficha si se ve en primer plano o es una pista.
- Va en `continuity_states` del plano para indicar su estado («corona puesta», «espada envainada»).
- Si es parte fija del vestuario (el personaje siempre lo lleva), se describe en el vestuario en la ficha.

## Errores típicos

- Crear ficha para objetos de fondo que no importan.
- No indicar la escala: el objeto sale gigante o diminuto según el clip.
- Cargar un clip con cinco referencias de objetos.
