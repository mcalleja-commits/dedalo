# Doblaje a otros idiomas

Los clips se generan **una sola vez**, en el idioma de la serie (los labios cuadran con esa voz). Para otro
idioma no se vuelve a rodar: se traduce cada frase, se genera la voz de cada personaje en ese idioma y el
montaje la coloca donde estaba la original, sobre el fondo del clip sin voz. El vídeo, los efectos, el
ambiente y la música son los mismos. Plan técnico: `docs/doblaje-y-voces.md`.

## Cuándo ofrecerlo

- Cuando el usuario pida otra versión de idioma, subtítulos y voces en otro idioma, o «llegar a más público».
- Cuando el original de al menos un episodio esté **montado** (`assemble_episode` sin idioma) y le guste:
  el doblaje se monta encima de ese montaje (recortes y tiempos de cada voz). No lo propongas antes.
- No lo ofrezcas a cada paso: una vez, al terminar un episodio, basta.
- Idiomas posibles: inglés, español, francés, alemán, italiano, portugués, polaco, turco,
  ruso, neerlandés, checo, árabe, chino, japonés, húngaro, coreano e hindi. Nunca el idioma de la serie (ni
  otra variante suya: la voz no cambia de acento). Usa BCP-47 («fr-FR», «en-US», «pt-BR»).

## Flujo

1. **Traducir** — `create_dub {language}` 💰. Enseña el coste (céntimos) y espera el sí. Traduce todas las
   frases y los rótulos de todos los episodios, cada frase ajustada a lo que dura la original, con los nombres
   propios intactos y el registro de cada personaje. Repetirla solo traduce lo que falte (episodios nuevos,
   rótulos de un montaje rehecho, frases cuyo original cambió).
2. **Revisión del texto por el usuario (obligatoria)** — antes de gastar en voces, enséñale la traducción
   (por episodio, con quién habla) y pídele que la revise. Sus cambios, con `update_dub_line`: quedan
   marcados como editados y no se vuelven a traducir. Si una frase te parece larga para su tiempo, propón
   acortarla. Entre trozos muy cortos, comas y no puntos («Pas un mot sur le gant, à personne.»): la voz se
   come o repite las frases cortas separadas por punto.
3. **Voces** — `generate_dub_voices {language}` 💰, siempre con el coste confirmado (~0,005 $ por frase).
   Cada frase con la voz de SU personaje, clonada desde la muestra de su ficha con ElevenLabs Voice Clone v4 (por Wiro) en cada llamada
   (la narración, con la del narrador). **Nunca se crean ni se guardan voces en nuestra cuenta de ElevenLabs** (la clonación va por Wiro) ni se usa una voz de
   catálogo. Si un personaje no tiene voz confirmada, la tool lo dice: confírmala en su ficha antes.
   Cada toma se comprueba sola (se escucha y se compara con el texto) y se repite una vez si no lo dice.
   Sigue los trabajos como siempre (`13-seguimiento-trabajos.md`).
4. **Tomas fallidas** — `get_dub_status` las lista con lo que se oyó. Casi siempre es el texto: propón
   reescribir la frase (más larga o con comas, `update_dub_line`) y vuelve a generar solo esas (la tool
   encarga únicamente las que no tienen toma vigente).
5. **Golpes bajo la voz** — `prepare_dub_sfx {node_id, language}`: repone los golpes del clip que sonaban
   debajo de una frase (el fondo sin voz los pierde). Si avisa de que un plano no describe su sonido,
   propón describirlo (`update_shot` con `sound`) y repetir.
6. **Montar** — `assemble_episode {node_id, language}`. Exige todas las frases con su toma vigente (si no,
   devuelve cuáles faltan) y encarga el audio pendiente del montaje con su coste. El render es gratis.

Cambiar el texto de una frase ya doblada deja su toma **vieja**: hay que generarla otra vez antes de montar.

## Ficha, portada y publicación (lo que ve el espectador del portal)

Un idioma no está terminado solo con el vídeo: en el portal también se leen el título, la sinopsis, los
títulos y resúmenes de temporadas y episodios, las opciones de un film interactivo y la portada.
- `create_dub` traduce también la ficha en la misma pasada: el título se adapta como un título de estreno en
  ese mercado, no se calca. Enséñale al usuario el título y la logline traducidos y pídele que los revise.
  Sus cambios van con `update_dub_text {language, entity, entity_id, field, text}`.
- **Portada** — `generate_dub_cover {language}` 💰 (~0,17 $, con el coste confirmado). Edita la portada
  original cambiando solo el título dibujado; si el título es igual en ese idioma, reutiliza la original
  gratis. Cuando esté, enséñala. Si cambia la portada original o el título traducido, hay que rehacerla.
- **Publicar** — `set_language_published {language, published}`, solo cuando el usuario lo pida. Avisa de
  lo que falta (episodios sin vídeo en ese idioma, ficha, portada): díselo antes de publicar.
- `get_dub_status` resume, por idioma, la ficha (textos traducidos y desactualizados), la portada y si
  está publicado.

## Costes orientativos (episodio de ~20 frases)

| Paso | Coste |
|---|---|
| Traducción (LLM) | ~0,05 $ por episodio e idioma |
| Voces (ElevenLabs Voice Clone v4) | ~0,005 $ por frase → ~0,10 $ por episodio e idioma |
| Comprobación de cada toma | < 0,001 $ |
| Golpes bajo la voz (efectos) | los del montaje (céntimos por golpe) |
| Render | gratis |

## Lo que no se hace

- No se regeneran clips para doblar ni se hace lipsync (mejora futura, solo si el usuario la pide).
- No se borran doblajes sin que el usuario lo pida (`delete_dub` pide confirmación: lo gastado no se recupera).
- No se generan voces sin que el usuario haya revisado el texto y confirmado el coste.
