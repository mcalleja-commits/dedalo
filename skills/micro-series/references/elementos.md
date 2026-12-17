# Método común · Crear un elemento visual consistente

Vale para **personajes, localizaciones y objetos clave**. Léelo antes de crear el primer elemento.
Las particularidades de cada tipo (qué preguntar, qué prompt de hoja usar) están en
`03-personajes.md`, `04-localizaciones.md` y `05-objetos.md`.

> La **voz** de un personaje (incluido el narrador) NO sigue este método: no tiene maestra ni hoja.
> Se genera aparte con `design_character_voice` + `choose_character_voice` (ElevenLabs Voice Design),
> ver `03-personajes.md`.

> El usuario también puede crear, editar y generar estos elementos a mano desde las pestañas
> "Personajes", "Localizaciones" y "Objetos" del estudio (incluido "Completar con IA" para que tú
> mismo propongas una ficha a partir de una descripción libre). Usan las MISMAS tools que tú: si el
> usuario ya ha creado algo ahí, consulta la serie (`get_series_overview`) antes de crear duplicados y
> sigue a partir de lo que ya exista.

## Por qué hace falta un método

**El modelo de imagen no tiene memoria.** Cada generación empieza desde cero. Lo único que une todas
las generaciones de un personaje en una sola persona es:

1. **El prompt escrito**, cuanto más preciso mejor (rostro, pelo, vestuario, cámara), y
2. **Una hoja de referencia** que se pasa como imagen a todas las generaciones posteriores, para que
   el modelo no tenga que adivinar cómo es de perfil o de espaldas.

Si el modelo tiene que adivinar un ángulo, lo adivinará distinto cada vez. Por eso se crea la hoja
**una sola vez** y se reutiliza siempre.

Cada generación (maestra u hoja) es un job: encárgala y síguela con `wait_for_jobs` antes de
enseñarla (nunca digas "se está generando" y sigas sin más) — método completo en
`13-seguimiento-trabajos.md`.

## El `alias` de cada elemento

Personajes, localizaciones y objetos tienen, además de su `name`, un `alias`: un slug corto, en
minúsculas y sin acentos (`max`, `habitacion_max`, `espada`). Las tools de creación
(`create_character`/`create_location`/`create_prop`) lo generan solas a partir del nombre; las de
actualización (`update_character`/`update_location`/`update_prop`) lo pueden cambiar.

Es **único en toda la serie**, cruzando los tres tipos: un personaje, una localización y un objeto
nunca pueden compartir alias (si lo intentas, la tool lo rechaza o lo ajusta). Sirve para las
**`@menciones`** en el guion de un clip (`@max mira a @maria mientras @laura entra en @salon`): es la
forma preferida de referenciar elementos al planificar, en vez de (o junto a) los campos
`characters`/`props`/`location` por nombre. Mencionar un alias que no existe (typo, o un elemento que
todavía no se ha creado) vuelve como aviso: resuélvelo creando el elemento que falta o corrigiendo el
alias, nunca lo ignores. Detalle de uso en `09-planificacion-clips.md`.

## Los cuatro pasos

### 1. Ficha → prompt bloqueado (gratis)

Con la ficha del elemento (lo que dio el usuario + lo que completaste tú), escribe un **prompt
bloqueado**: **un único párrafo en inglés, sin viñetas**, que fije cada capa visual. Es el núcleo
reutilizable de todo lo que se genere de ese elemento. Guárdalo en el elemento (`locked_prompt`).

- Respeta el **medium** del estilo visual (paso 2): fotorrealista, ilustrado, 3D…
- En una serie **no fotorrealista** no uses jerga de cámara ni de foto en el prompt bloqueado
  (lente, 35mm, Hasselblad, RAW, *film still*, *product photo*, poros de la piel): arrastra la
  imagen a foto.
- El sistema añade **solo** el estilo visual guardado de la serie al final de cada retrato, imagen
  maestra y hoja. En series dibujadas también cambia las colas fotográficas de las hojas por «mismo
  estilo de dibujo que la referencia». Por eso el estilo tiene que estar guardado
  (`set_visual_style`) **antes** de generar ningún elemento.
- **Si cambias el estilo de la serie, regenera primero la imagen maestra y después la hoja.** La
  hoja copia la maestra: rehacer solo la hoja con una maestra del estilo viejo vuelve a dar el estilo
  viejo.
- Fondo **neutro de estudio con luz suave y uniforme** para personajes y objetos (la hoja tiene que
  aislar al elemento, no al mundo). Las localizaciones son la excepción: ellas son el mundo.

### 2. Imagen maestra (cuesta dinero: pide aprobación)

Genera la imagen maestra con el prompt bloqueado:

- **Modelo:** Nano Banana (`google/nano-banana-3` vía Wiro), **calidad 2K**, TextToImage.
- Personaje → retrato frontal. Localización → plano general del lugar. Objeto → foto de producto.
- **Muéstrala al usuario.** Si no le convence, **corrige el prompt** y regenera la maestra. No pases a
  la hoja con una maestra que no está aprobada: la hoja copia todo, también los errores.

### 3. Hoja de referencia (cuesta dinero: va en la misma aprobación)

Genera la hoja con **la imagen maestra como referencia** (ImageToImage, mismo modelo, 2K) y el prompt
de hoja de cada tipo de elemento. Así la hoja reproduce **la misma** persona, lugar u objeto desde
todos los ángulos, con la misma luz.

### 4. Guardar como elemento

Guarda la hoja en el elemento. A partir de ahí el elemento se invoca **por su nombre** (`@nombre`) en
cualquier prompt de imagen o vídeo, en lugar de volver a describirlo:

- En la planificación de clips, lista los elementos del plano (`characters`, `location`, `props`) con
  su nombre exacto. El backend adjunta sus hojas como referencias del clip (modo Omni Reference).
- En el texto del clip, nómbralos tal como están guardados.

> **Cómo se usan las hojas en la generación.** En el modo Omni Reference (el de siempre), las hojas
> van al modelo de vídeo como **referencias**, cada una con su etiqueta en el prompt. Solo con un
> modelo que no admite referencias se usan para componer antes un fotograma inicial con Nano Banana.
> El backend lo hace solo. Ver `07-produccion.md`.

## Coste y aprobación

- Cada elemento son **2 imágenes** (maestra + hoja), ~0,034 $ cada una con Nano Banana 2K.
- Cuando el usuario termine de definir una tanda de elementos, ofrece generarlas todas juntas con su
  coste total: «Sí, genera las imágenes (≈ X $)» · «Más tarde».
- Si el usuario elige «más tarde», el elemento queda creado con su prompt bloqueado y se puede seguir
  con el guion. Recuérdalo antes de planificar clips: **sin hojas no hay consistencia**.

## Que no parezca generado por IA

Corrígelo **en el prompt**, no después:

- Piel: poros visibles, pecas suaves, alguna imperfección natural.
- Un **detalle asimétrico** (una cicatriz en una ceja, un mechón rebelde, un pendiente en un solo lado).
- Luz que viene de **una dirección concreta**, no "iluminación perfecta".

Si en una imagen terminada solo está mal la luz, se puede **reiluminar sin regenerarla** con
`relight_image` (IC-Light v2), que cambia la luz sin tocar la composición.

## Errores típicos

- Generar la hoja directamente desde texto, sin imagen maestra: cada panel sale una persona distinta.
- Pasar a la hoja sin que el usuario haya aprobado la maestra.
- Retratos fotorrealistas en una serie de estilo ilustrado (o al revés).
- Describir de nuevo al personaje en cada clip con palabras distintas a las del prompt bloqueado. Si
  repites rasgos en un clip, usa **las mismas palabras** del prompt bloqueado.
