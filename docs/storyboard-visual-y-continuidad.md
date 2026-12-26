# Storyboard visual y continuidad contra el plan

Diseño del 25-12-2026, pendiente de validar. Las fases 1 y 2 del planteamiento («motor de continuidad» y
«fotogramas primero») van juntas, sin Start & end frame salvo que el Director lo proponga para una escena.

## Idea

Hoy cada clip tiene que parecerse al **clip anterior real**, así que hay que esperar a que exista: la
generación va en serie y es lenta. Con la propuesta, cada clip tiene que parecerse al **plan aprobado**,
que es un estado estructurado más una imagen. El plan existe antes de generar, así que los clips pueden ir
en paralelo, y si uno se desvía se repite solo ese.

```
Guion ──► Planos ──► Estado estructurado ──► Imagen maestra de escena ──► Fotograma de cada plano
                                                   (apruebas)                    (apruebas: storyboard)
                                                                                         │
                     Revisión de toma ◄── Vídeo (fichas + fotograma como «así empieza») ◄┘
                     (contra fotograma + estado)        en paralelo salvo los «continúa»
```

## Los tres casos

| Caso | Cuándo | Qué recibe el vídeo | ¿Espera? |
|---|---|---|---|
| **A · continúa** | `transition: "continue"`: la acción sigue sin corte | El último fotograma REAL del anterior como primer fotograma (como hoy) | Sí, al vídeo anterior |
| **B · corte en la escena** | Corte en la misma escena (otro encuadre) | Fichas, localización y objetos, más su **fotograma aprobado** (sale de la maestra de la escena) | No |
| **C · escena nueva** | Cambia la escena o la localización | Fichas, localización y objetos, más su fotograma aprobado (sale de la maestra de SU escena) | No |

En el storyboard, el fotograma de un plano A se ve como «continúa del anterior». Al enviarlo se sustituye por
el fotograma real. El Director debe planificar pocos A y cortar en la acción, como en cine. En el E1 actual
los 19 planos son cortes.

## Modelo de datos

### Escena: `SceneSetup` (en `StoryNode.scene_setups`, uno por escena del guion)

```ts
interface SceneSetup {
  scene_id: string;                 // "S3"
  location_id: string | null;
  /** Distribución FIJA del decorado, con posiciones: lo que Muse movía. */
  layout: string;                   // "ventana redonda arriba a la derecha; banco de cobre en el centro; estantería a la izquierda; puerta al fondo a la izquierda"
  lighting: string;                 // "neón cian por la ventana, lámpara de cobre encendida sobre el banco"
  environment: { item: string; state: string }[];   // [{item:"puerta", state:"abierta"}, {item:"lámpara de cobre", state:"encendida, sobre el banco, a la izquierda"}]
  /** Sigue a la escena anterior sin salto de tiempo y en el mismo sitio: su estado inicial = el final de aquella. */
  continues_previous_scene?: boolean | null;
  master: {                         // imagen maestra de la escena
    url: string | null; prompt: string; approved_at: string | null; approved_by?: string | null;
    cost_usd?: number | null; notes?: string | null;   // notas del usuario para rehacerla
  } | null;
}
```

### Plano: `ShotState` (en `Shot.state`; amplía el `continuity_states` de hoy, que es texto libre)

```ts
interface ShotState {
  /** Estado al EMPEZAR el plano. El de cada plano sale del final del anterior (lo calcula el sistema y el planificador lo completa). */
  characters: {
    ref: string;                    // "@elian"
    look: string;                   // vestuario: "default" | nombre de la hoja de vestuario
    accessories: string[];          // ["gafas rectangulares negras, puestas"]
    injuries: string[];             // ["corte en la mejilla izquierda"]
    hands: { left: string; right: string };   // { left: "vacía", right: "@guante_resonancia, filamentos apagados" }
    position: string;               // "sentado tras el banco, a la izquierda del cuadro"
    emotion: string;                // "preocupado"
  }[];
  props: { ref: string; state: string }[];           // objetos fuera de las manos
  environment: { item: string; state: string }[];    // solo lo que cambia respecto a SceneSetup
  /** Lo que PASA en el plano (es lo único que puede cambiar). */
  allowed_changes: string[];        // ["Elian se pone de pie", "mira hacia la ventana"]
  /** Lo que NO puede cambiar. El sistema añade siempre los de serie: vestuario, accesorios, heridas, mobiliario. */
  forbidden_changes: string[];      // ["quitarse las gafas", "cambiar el guante de mano"]
}
```

El estado final de un plano es su estado inicial más sus `allowed_changes`, y es el inicial del siguiente.
El sistema lo comprueba en cadena: si el plano 12 empieza con las gafas puestas y en el 11 no se las ponía,
salta un bloqueo al planificar, antes de gastar nada.

### Plano: `ShotKeyframe` (en `Shot.keyframe`)

```ts
interface ShotKeyframe {
  url: string | null;
  prompt: string;                   // encuadre + estado (en inglés, como el resto de prompts de imagen)
  source: "scene_master" | "previous_shot";   // A: previous_shot (se rellena al enviar con el fotograma real)
  approved_at: string | null; approved_by?: string | null;
  cost_usd?: number | null; notes?: string | null;
}
```

Va aparte de `start_frame_url`, que es el primer fotograma exacto de Start & end frame. El fotograma del
storyboard es una referencia del tipo «así empieza». Si algún modelo admite imagen inicial exacta y un
plano lo necesita, se puede copiar a `start_frame_url`.

MySQL: columnas JSON `dedalo_nodes.scene_setups`, `dedalo_shots.state` y `dedalo_shots.keyframe`
(migración 0021). El JSON se migra solo.

## Generación

1. **Estado**: al planificar (`plan_shots`), el Director rellena `ShotState` y `SceneSetup` a partir del
   guion (`states_start`/`states_end` de cada escena) y de la hoja de continuidad que ya existe. Es gratis
   y entra en la revisión del storyboard.
2. **Maestras**: una imagen por escena con nano-banana-3 (Wiro), multi-referencia con la localización, las
   fichas y los objetos, y un prompt con `layout`, `lighting`, `environment` y los personajes en su posición.
   Unos 0,17 $. Las escenas van en paralelo.
3. **Fotogramas**: uno por plano B/C, editando la maestra de su escena (i2i: «mismo decorado, ahora plano
   medio desde la izquierda…»), más las fichas de quien sale. Unos 0,17 $ cada uno. Los de una misma escena
   van en paralelo, porque todos salen de la misma maestra.
4. **Aprobación** en el storyboard (ver Interfaz). Sin fotograma aprobado, un plano B/C no se rueda.
5. **Vídeo** con el modelo del plano (Muse por defecto):
   - REFERENCES: fichas, localización y objetos, más `[Image N] is the OPENING COMPOSITION of this shot:
     same set layout, positions, wardrobe and accessories. Start from it.` Es el mismo mecanismo que hoy
     lleva el fotograma anterior en los cortes; solo cambia la imagen.
   - CONSTRAINTS: los `forbidden_changes` y el estado en positivo («@elian wears his black rectangular
     glasses during the whole shot»).
   - Dependencias: un plano A espera al vídeo anterior; los B/C solo esperan a su fotograma aprobado.
     Como máximo N vídeos a la vez (`DEDALO_MAX_VIDEO_JOBS`, propuesta: 3).
6. **Revisión de toma**: compara el primer fotograma con el fotograma aprobado, y el clip con el estado,
   punto por punto. Devuelve un informe como este:

   ```
   Clip 12 · RECHAZADO
   ✔ Identidad de Elian   ✔ Vestuario   ✘ Gafas (desaparecen en 4,2 s)
   ✔ Distribución del taller   ✔ Corte en la mejilla   ✘ Guante cambia de mano sin motivo (6,0 s)
   ```

   Si sale «retake», se repite solo ese plano. Los demás no dependen de él, salvo los A que lo continúan.

`generation_order` gana un valor nuevo, `"plan"`, que ordena por dependencias reales. Es el valor por
defecto cuando el episodio tiene storyboard visual. Si no lo tiene, se queda `"strict"`, como hoy.

## Interfaz: el storyboard

Cómo se valida en cine y animación: el storyboard es una tira de viñetas por escena, tipo cómic. Cada viñeta
lleva el número de plano, el tipo de plano, flechas del movimiento de cámara, la acción y el diálogo. Se
anota viñeta por viñeta («aprobado» o «repetir: la ventana a la izquierda») y después se monta un
**animatic**: las viñetas con su duración y el audio provisional, para validar el ritmo. Para la
continuidad se usan además planos de planta: el decorado visto desde arriba, con la cámara y los personajes.

Propuesta para la pestaña de episodio:

```
┌ S3 · INT. TALLER DE ELIAN — NOCHE ─────────────────────────────────────── [Aprobar escena] ┐
│ ┌──────────┐  Decorado: ventana redonda arr. dcha · banco de cobre centro · estantería izq.   │
│ │ MAESTRA  │  Luz: neón cian + lámpara de cobre                                              │
│ │ (imagen) │  @elian  jersey · gafas puestas · guante en mano dcha                           │
│ └──────────┘  @bibo   en el taburete, a la derecha                         [Rehacer maestra]  │
│                                                                                              │
│  ┌──────┐   ┌──────┐   ┌──────┐   ┌──────┐   ┌──────┐                                        │
│  │  9   │ ▸ │  10  │ ▸ │  11  │ ⇢ │  12  │ ▸ │  13  │     ▸ corte   ⇢ continúa (espera)     │
│  │ img  │   │ img  │   │ img  │   │ ···  │   │ img  │                                        │
│  └──────┘   └──────┘   └──────┘   └──────┘   └──────┘                                        │
│  PM · fijo  PP · fijo  PG · trav.  continúa   PM · fijo                                      │
│  6 s        5 s        8 s         7 s        6 s                                            │
│  «¿Qué…»    —          «Ahora.»    —          «Bibo…»                                        │
│  ✔          ✔          ⚠ gafas     ✔          ✔                                              │
│                         se quita                                                             │
└──────────────────────────────────────────────────────────────────────────────────────────────┘
```

- **Por viñeta**: fotograma, número, tipo de plano y movimiento, duración, diálogo y transición. Debajo, los
  cambios de estado del plano en chips: «se pone de pie», y en naranja si choca con algo prohibido
  («⚠ gafas: se las quita»).
- **Acciones por viñeta**: aprobar, repetir con nota (la nota va al prompt del fotograma), editar el estado.
- **Por escena**: cabecera con la maestra y el estado, «Aprobar escena» y «Ver animatic de la escena».
- **Animatic**: el modo `animatic` del montaje ya existe (fotogramas congelados durante la duración del
  plano). Le añadimos la narración, que ya va con XTTS, y la música provisional del kit. Las voces de diálogo,
  con su voz de referencia, quedan como mejora.
- **Validar**: la aprobación del storyboard (guion y planos, como hoy) se mantiene. La aprobación visual es
  por escena: una escena aprobada ya se puede rodar aunque las demás sigan en revisión.
- **Después del rodaje** la misma vista sirve de hoja de rodaje: cada viñeta muestra su clip encima del
  fotograma y el informe de la revisión de toma.

## Prueba

Escena S3 del E1 (clips 9 a 13, taller de Elian): 1 maestra, 5 fotogramas y 5 clips con Muse, unos 4,5 $.
Se compara con lo que salió en la última pasada (retakes en 10, 12 y 13 por cámara y decorado).
Criterios: el decorado se mantiene entre clips, las gafas, el guante y la lámpara siguen como en el plan, y
hay menos «retake».

## Decisiones abiertas

1. Fotogramas desde la maestra (en paralelo) o encadenados desde el fotograma anterior (en serie, pero las
   imágenes tardan segundos). Propuesta: desde la maestra, pasando además el anterior como referencia si
   el plano repite el eje de cámara.
2. Cuántos vídeos a la vez. Propuesta: 3.
3. ¿Plano de planta generado (vista cenital del decorado) como referencia extra? Propuesta: más adelante,
   solo si la maestra no basta para fijar la distribución.
