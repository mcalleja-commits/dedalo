# Paso 6 · Episodios

## Objetivo

Decidir la **forma de la serie** (cuántos episodios y cuánto dura cada uno — el idioma y si es lineal
o interactiva ya se fijaron en el paso 1) y construir el **esqueleto del grafo**: un nodo por episodio,
con su resumen, su gancho final, su localización dominante y su continuidad.

En Dedalo, **un episodio es un nodo del grafo**. En una serie interactiva, las ramas son episodios
alternativos y las decisiones son las flechas entre ellos.

## Qué preguntar (una cosa por turno)

1. **Número de episodios.** Si el usuario no lo sabe, recomienda según la historia: 5-8 para una
   historia cerrada, 10-12 si tiene muchas pistas. Recuerda que cada episodio multiplica el coste.
2. **Duración aproximada por episodio.** Lo habitual en microdrama vertical es **60-120 segundos**.
   La duración decide cuántos clips tendrá cada episodio (ver `09-planificacion-clips.md`).

El **idioma** de la serie (`series.language`: diálogos, narración, títulos y texto en pantalla) y el
**formato** (interactiva o lineal) ya quedaron fijados y confirmados por el usuario en el paso 1
(`references/01-idea-y-guion.md`, con `set_series_format_and_language`): **no los vuelvas a preguntar
aquí**. Al cerrar este paso, menciona de pasada en qué idioma se va a escribir todo (ver
`references/14-dialogo-y-voz.md` para cómo se usa al escribir el diálogo de cada clip). Si, por lo que
sea, llegas a este paso y alguno de los dos sigue sin confirmar (una serie antigua, el paso 1
saltado…), pregúntalo **ahora, antes que nada**, igual que en el paso 1 (`present_options`, una
pregunta por turno) y guárdalo con `set_series_format_and_language`.

Guarda el número de episodios y la duración con `set_episode_plan`; para cambiar el idioma más
adelante, sin tocar el resto del plan, usa `update_series` (eso ya no pide confirmación: la pregunta
obligatoria es cosa del paso 1).

Da al usuario un **orden de magnitud** en cuanto sepas episodios y duración: p. ej. 8 episodios × 90 s
= 12 minutos de vídeo (más los episodios alternativos si es interactiva). El importe exacto llega en la
Fase B, cuando los clips estén planificados (`estimate_production_cost`).

## Construir el esqueleto

Para cada episodio, crea un nodo (`create_episode`) con:

| Campo | Qué poner |
|---|---|
| **Código** | Corto: `E1`, `E2`, `E3A`, `E3B`, `FINAL_A` |
| **Título** | Con gancho |
| **Resumen** | 2-3 frases: qué pasa y qué cambia |
| **Cliffhanger** | El momento exacto en el que corta el episodio |
| **Localización dominante** | Nombre exacto de una localización del paso 4 |

El lugar, el momento del día y la luz no van en el episodio: se escriben en la descripción de cada clip,
con las mismas palabras en todos los clips de una misma escena (ver `09-planificacion-clips.md`).

### Reparto de la fórmula entre episodios

- **Episodio 1:** la sospecha. Planta protagonista, deseo, conflicto y pregunta narrativa.
- **Episodios centrales:** una pista por episodio (o por rama), con la tensión subiendo.
- **Penúltimo:** la protagonista está a punto de saber la verdad; todo se complica.
- **Final(es):** la verdad.

### Serie interactiva: diseña la ramificación con la serie entera delante

Antes de crear un solo nodo, **lee la serie completa** con `get_series_overview`: logline, sinopsis (con
el dilema y los finales del paso 1), secreto, pistas, verdad, personajes con su deseo, localizaciones y
objetos. Las ramas salen de ahí, no de cada episodio por separado.

**Dónde ramificar:**

- En los **picos de tensión**: el cliffhanger de un episodio es el mejor sitio para una decisión,
  porque el espectador ya quiere intervenir.
- **No en el episodio 1**: primero hay que enganchar (planta el secreto). La primera decisión suele ir al
  final del episodio 2 o 3.
- Cada decisión **nace de la historia**: del dilema central, de un personaje en quien confiar o no, de
  una pista que se puede seguir o ignorar. Nunca una elección decorativa («¿izquierda o derecha?»).
- Para 6-8 episodios, **2 o 3 decisiones** bastan; para 10-12, 3 o 4. Más decisiones = más episodios
  alternativos = más coste.

**Qué cambia cada rama:**

- Cada opción debe cambiar **algo que se ve**: qué pista descubre la protagonista, con quién se alía,
  qué pierde, qué sabe el antagonista. Si las dos ramas acaban igual sin que nada cambie, no es una
  decisión.
- La **verdad** es la misma en todas las ramas; cambia cómo se llega a ella y qué cuesta.
- Las decisiones que no merecen un episodio propio se guardan en **variables** y matizan los finales.

**Antes de construir, propón el mapa** en el texto del mensaje (un árbol sencillo con los episodios,
dónde está cada decisión, sus opciones y los finales) y explica en una frase por qué ramificas ahí.
Pide aprobación con `present_options` («Me gusta, constrúyelo» · «Quiero cambiar la estructura»). Solo
entonces crea los nodos y las decisiones.

Reglas del grafo:

- Un **nodo de inicio** (`is_start`) y **al menos dos finales** (`is_ending` con su `ending_label`).
- **Grafo convergente**: las ramas deben volver a juntarse en episodios comunes. Si cada decisión abre
  dos caminos que nunca se juntan, el número de episodios (y el coste) explota. Usa **variables
  invisibles** (`create_variable`) para recordar lo que eligió el espectador y matizar los finales
  sin duplicar episodios.
- **Decisión** (`add_choice`) solo en ramificaciones reales, con 2 o más opciones. Cada opción con un
  texto corto y tentador, y el `effect` sobre variables si aplica.
- **Flujo lineal** entre episodios (`link_scene`) cuando uno lleva al siguiente sin elegir. Nunca pongas
  un "Continuar" como si fuera una decisión.
- La decisión aparece **al final del episodio** y la historia se congela hasta que el espectador
  elige (`decision_cue: 'end'`). Si una decisión tiene que ocurrir a mitad de la acción, parte el
  episodio en dos nodos. El `decision_prompt` es la pregunta que verá el espectador.

### Serie lineal

Una cadena de episodios unidos con `link_scene`, el primero con `is_start` y el último con `is_ending`.

## Guionizar un episodio: dramatiza, no resumas

Esto se hace cuando llega su turno de producción (Fase B), pero las reglas son de los episodios:

- Un episodio **no es una sinopsis** ("Valeria descubre que su marido la engaña"). Es una escena que el
  espectador **entiende y siente** sin leer nada: pasa algo, alguien dice algo y la situación cambia.
- **Estructura de beats:** gancho (atrapa en los primeros 3 segundos) → contexto (dónde y quién) →
  conflicto → escalada → revelación o decisión → **cliffhanger**.
- **Diálogo con subtexto:** los personajes rara vez dicen lo que sienten. Cada línea revela carácter,
  mueve la trama o sube la tensión. Escribe las frases reales, nunca "hablan del tema".
- **Lugar y época** se sitúan con un **rótulo corto** en el clip de apertura (*«ROMA · 95 d.C.»*,
  *«Tres días después»*), escrito en el campo `on_screen_text` del clip (se incrusta en el montaje, nunca
  dentro del vídeo), y/o una **voz en off**. Subtítulos, títulos y música también van en el montaje del
  episodio, no en los clips.

El resumen y el guion del nodo **se derivan de sus clips**: cuando estén planificados, componlos con
`compose_scene_from_shots` y guárdalos. Vuelve a componerlos cada vez que cambie un clip.

## Errores típicos

- Nodos sin continuidad ni localización dominante: los clips salen sin ancla.
- Ramas que nunca convergen.
- Un episodio que termina en calma.
- Decisiones con una sola opción.

## Cierre del paso

Muestra el esqueleto (una línea por episodio: código, título, gancho) y pregunta: «Me gusta, seguimos»
· «Quiero cambiar algo». Al confirmar, pasa a producción.
