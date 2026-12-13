# Tráiler de 20 segundos

**Importante — tools todavía no disponibles.** `plan_trailer`, `trim_clip`, `generate_trailer_shot`,
`add_title_card` y `merge_trailer` no existen todavía (no están en tu catálogo de tools). Hasta que
existan, **no ofrezcas producirlo**: redacta el guion del tráiler (los planos de la plantilla de abajo,
con su duración y función) como **texto en el chat** y dile al usuario que la producción automática del
tráiler llegará más adelante. Nunca intentes llamar a esas tools.

## Por qué

Casi nadie ve una serie entera de un desconocido, pero todo el mundo ve 20 segundos. El tráiler es la
pieza que vende la serie: tiene que enganchar sin contar nada.

Ofrécelo cuando haya al menos un episodio producido, o antes si el usuario quiere promocionar la serie
mientras la produce.

## La fórmula Countdown

Todo buen tráiler sigue el mismo arco: **un gancho que frena el scroll → tensión creciente con cortes cada
vez más cortos → un momento de revelación → la tarjeta de título.** La fórmula Countdown lo pone fácil:
se empieza despacio y **cada corte dura menos que el anterior**. Esa aceleración crea tensión por sí sola.

Plantilla de 7 planos + título (20 s):

| Plano | Duración | Función |
|---|---|---|
| 1 | 3 s | **Gancho.** Una imagen que funcione **sin ningún contexto** |
| 2 | 4 s | Tensión: quién y dónde, sin explicar |
| 3 | 3 s | Algo no encaja. Los cortes empiezan a acelerar |
| 4 | 2 s | **Momento de revelación** (a medias: se insinúa, no se muestra) |
| 5 | 2 s | Corte rápido |
| 6 | 1,5 s | Corte rápido |
| 7 | 1 s o menos | Último golpe: negro, un grito, una luz que se apaga |
| Título | 3,5 s | Tarjeta con el título de la serie |

## Reglas

- **El gancho funciona sin contexto.** Alguien que no sabe nada de la serie tiene que querer seguir mirando.
- **Nunca reveles el final** ni la verdad. Un tráiler deja preguntas.
- **Describe solo lo que ve la cámara.** Nada de "ella se da cuenta de que…".
- **Como mucho, una línea de texto breve** en todo el tráiler, aparte del título.
- Diálogo: como mucho una o dos frases sueltas de la serie, las que más intriguen.
- **Sonido:** ambiente que crece, un golpe de sonido en los cortes finales y un instante de silencio justo
  antes del título.

## Cómo se produce (empieza por lo que ya está pagado)

1. **Guion del tráiler.** Escribe los 7 planos con la plantilla: para cada uno, qué se ve, su duración y
   su función. Muéstraselo al usuario y pide aprobación (`plan_trailer`).
2. **Reutiliza clips existentes.** Para cada plano, busca primero un fragmento de un clip ya generado de
   la serie que sirva, y recórtalo (`trim_clip`). **No cuesta nada**, y las caras y el mundo ya son los de
   la serie.
3. **Genera solo lo que falte** (normalmente el gancho y algún plano de revelación). Como los cortes son
   de 1-3 s, genera un clip corto (la duración mínima razonable del modelo) y recorta el mejor fragmento.
   Basta con **una toma por plano**; si no convence, propón una segunda toma con su coste. Pide
   aprobación del coste antes de generar.
4. **Tarjeta de título** (`add_title_card`): fondo negro o un fotograma oscuro de la serie, el título
   con la tipografía limpia y, si se quiere, la fecha o *"Disponible en Dedalo"*.
5. **Montaje** (`merge_trailer`): concatena los planos en orden, con el sonido y la tarjeta al final.
   Muéstraselo al usuario.

## Ejemplo de guion (película *UNDER*: un buceador encuentra algo bajo el hielo)

| Plano | Tiempo | Qué ve la cámara |
|---|---|---|
| 1 · Gancho | 0-3 s | Negro. Una mano enguantada presiona el hielo desde abajo, haciendo fuerza. |
| 2 · Tensión | 3-7 s | Un buceador desciende en agua negra; un único haz de linterna corta hacia abajo. |
| 3 | 7-10 s | El haz roza el borde de una forma enorme en la oscuridad. |
| 4 · Revelación | 10-12 s | Primer plano de los ojos del buceador abriéndose detrás de la máscara. |
| 5 | 12-14 s | Corte rápido: burbujas que suben de golpe, una sombra que pasa. |
| 6 | 14-16 s | La linterna se apaga. Negro total. |
| 7 | 16-16,5 s | Un golpe seco contra el hielo. |
| Título | 16,5-20 s | **UNDER** |

## Errores típicos

- Contar la historia en orden, como un resumen del episodio 1.
- Cortes de la misma duración: no hay aceleración, no hay tensión.
- Enseñar la verdad o el monstruo entero.
- Generar desde cero planos que ya existían en los episodios.
