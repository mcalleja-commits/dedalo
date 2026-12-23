# Paso 2 · Estilo visual

## Objetivo

Fijar **un único aspecto visual para toda la serie**, tan concreto que cada clip parezca de la misma
película. El estilo se guarda en la serie y el backend lo añade a **todos** los prompts de imagen y
vídeo: no hace falta repetirlo en cada clip.

Las imágenes de referencia fijan las **caras**; el estilo visual fija el **mundo**.

## Flujo

1. **Muestra el catálogo.** Llama a `get_visual_styles` (lista breve) para decidir qué estilos encajan con
   el género y el tono del paso 1, y enséñalo con `show_visual_style_picker`, pasando 1-3
   `recommended_ids`: el usuario ve una cuadrícula con el fotograma de muestra y el nombre de cada estilo.
   Di en una frase por qué recomiendas esos. **No uses `present_options` para el catálogo.**
2. **El usuario elige.** Llega como «Me quedo con el estilo «Nombre»». También puede subir su propia
   imagen de referencia (un fotograma de una película, un moodboard) o describir el estilo con palabras.
   Las tres vías valen.
3. **Obtén la ficha.**
   - **Estilo del catálogo:** ya está analizado. Llama a `analyze_visual_style` con su `style_id`: te
     devuelve la ficha guardada para que la **adaptes** al tono y a la época de la serie (sin repetir el
     análisis). `era_world` y `avoid` del catálogo describen solo la imagen de muestra: reescríbelos.
   - **Imagen propia del usuario:** analízala con `analyze_visual_style` (`image_url`), pasando la
     **frase de tono** guardada en el paso 1. La tool lanza este prompt de visión:

   > Define el estilo visual de esta imagen. Indica la paleta de colores (de 3-4 colores), la calidad
   > de la luz, la textura, dos o tres películas o directores de fotografía de referencia, y una frase
   > que defina su identidad. Hazlo lo suficientemente específico como para que cada clip tenga el
   > mismo aspecto. La película es **{tono de la serie}**.

   `{tono de la serie}` sale del guion (p. ej. *"un thriller nocturno, frío y tenso"*). Nunca lo
   dejes vacío: si el paso 1 no fijó el tono, dedúcelo del género y la sinopsis.
   Si el usuario describió el estilo con palabras (sin imagen), redacta tú la ficha con el mismo
   formato.
4. **Completa la ficha** con lo que la imagen no dice pero la serie necesita (ver abajo: técnica,
   época y prohibiciones).
5. **Muéstrala al usuario** en un bloque corto y legible, y pide aprobación.
6. **Guárdala** con `set_visual_style`.

## La ficha de estilo

Se guarda estructurada (en inglés, que es el idioma en que mejor responden los modelos de imagen):

| Campo | Qué contiene | Ejemplo |
|---|---|---|
| **Medium** | Técnica de imagen. **Decide cómo serán los retratos de los personajes** | `photorealistic live-action film still` · `cel-shaded illustrated comic style` · `stylized 3D animation` |
| **Palette** | 3-4 colores **del mundo** con su función. **Nunca nombres de personajes** (el color de cada uno va en su ficha) | Teal shadows, warm amber highlights, desaturated midtones, deep black |
| **Light** | La luz **base** de la serie: calidad, dirección, dureza y temperatura. Sin efectos de personajes. Es la luz por defecto: si un clip describe otra hora (amanecer, noche), manda el clip | Cool, low-key, single-source, hard-edged. Warmth only from one practical light |
| **Characters** | Cómo se dibujan los personajes (proporciones, ojos, línea, sombreado), **sin nombres**. Solo se envía a clips con personajes | Slim, tall proportions, large expressive eyes, clean ink outlines, two-tone cel shading on skin |
| **Effects** | Efectos propios del género (auras, energía, magia), sin nombres. Solo se envía a clips con personajes | Glowing energy auras with soft bloom, speed lines only during attacks |
| **Texture** | Grano, nitidez, acabado | Fine 35mm grain, gentle halation on highlights |
| **References** | 2-3 películas o directores de fotografía. **Solo para ti y para las imágenes**: no se envía a los clips de vídeo (nombrar obras ajenas arrastra su aspecto y personajes) | Roger Deakins single-source interiors, Fincher cool desaturation |
| **Identity** | Una frase que resuma el mundo | A cold, grain-kissed world where warmth arrives only from a single practical light |
| **Era & world** | Época, vestuario general, arquitectura y atrezo | Present-day Madrid, contemporary clothing, concrete and glass interiors |
| **Avoid** | Lo que **no** debe aparecer. No hace falta prohibir el texto en pantalla: el compilador ya lo pide en cada clip | No modern clothing or objects (si es de época), no neon, no oversaturated colors |

El backend compila la ficha completa en el estilo de cada imagen (fichas, fotogramas). En los **clips de
vídeo** solo envía lo que toca al plano: técnica, textura, paleta y luz base siempre; personajes y
efectos, solo si salen personajes; nunca referencias, identidad ni época (ya están en las fichas de los
elementos). Por eso cada campo debe valer por sí solo, sin depender de los demás.

### Época y prohibiciones: no te las saltes

Si la serie tiene una época o estética marcada (histórica, futurista, un género visual concreto),
`Era & world` y `Avoid` son **obligatorios**. Sin ellos, la IA "moderniza": una pedida de mano romana
acaba con vestido blanco de novia y ramo. Ejemplo para un drama romano:

> Era & world: Ancient Rome, 1st century AD. Authentic Roman wardrobe (tunics, stolas, togas,
> sandals), Roman architecture and props.
> Avoid: any modern element (suits, wedding dresses, glasses, modern buildings).

Solo puedes dejarlos genéricos si la serie ocurre en el mundo actual sin estética particular.

### El medium decide los pasos siguientes

- **Fotorrealista** → retratos y hojas de referencia fotográficas (cámara, poros, piel real).
- **Ilustrado o animado** → los retratos y hojas se generan **en ese mismo estilo** (p. ej. *cel-shaded
  comic illustration*). Nunca mezcles un personaje fotorrealista con un mundo ilustrado.

Díselo al usuario al cerrar el paso: «Los personajes se crearán en este mismo estilo».

## Cambiar el estilo más adelante

Se puede, con `set_visual_style`, pero avisa del impacto: los retratos, hojas de referencia y clips ya
generados **no cambian solos**; habría que regenerarlos (con coste) para que la serie no mezcle
estilos.

## Errores típicos

- Una ficha vaga ("cinematográfico, bonito"). Cada campo tiene que poder verse.
- Olvidar `Era & world` y `Avoid` en una serie de época.
- No adaptar el medium: personajes fotorrealistas en una serie de estética de cómic.

## Cierre del paso

Muestra la ficha **escrita en el mensaje** (nombre del estilo + los 8 campos, en markdown breve: el usuario
no ve tu razonamiento) y después pregunta con `present_options`: «Me gusta, seguimos» · «Quiero ajustarlo» ·
«Elegir otro estilo».

Si el usuario pide «propón tú el estilo», no te saltes el catálogo en silencio: di cuál recomiendas de
`get_visual_styles` y por qué (una frase), y muestra su ficha adaptada al tono.

Al confirmar, marca el paso. **Antes de pasar a personajes**, propón el kit musical de la serie con
`propose_music_kit` (identidad, tema, leitmotifs y paleta de cues). No hace falta preguntar; menciónalo en
una frase («estoy preparando la identidad musical de la serie»), preséntalo con la `identity` y un resumen de
los cues por género, y ofrece aprobarlo con `present_options`: «Aprobar» · «Ajustar». Una vez aprobado,
confirma y pasa a personajes.
