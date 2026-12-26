# Catálogo de tools · micro-series

Las tools que usa la Dirección IA en cada fase. Todas leen o escriben la serie activa. Las marcadas con
**💰** cuestan dinero real: estima antes y pide aprobación (regla 1 de `SKILL.md`).

## Núcleo (todas las fases)

| Tool | Qué hace |
|---|---|
| `get_series_checklist` | Estado del asistente (paso actual y pasos completados) y lo que falta en cada fase: elementos sin hoja, episodios sin localización, clips sin generar, y `planos.voz_sin_referencia` (clips en `audio_mode:"references"` cuyos hablantes no tienen voz utilizable para el modelo elegido, o cuyo modelo no admite referencias de voz). Revísala siempre antes de generar un episodio: ver `14-dialogo-y-voz.md` |
| `set_wizard_step` | Marca un paso del asistente como `in_progress`, `completed` o `skipped` |
| `get_series_overview` | Resumen completo de la serie: guion, estilo, elementos, episodios, ajustes |
| `present_options` | Muestra opciones al usuario y termina el turno. Admite una imagen por opción (catálogo de estilos, variantes de portada) |
| `read_skill_reference` | Carga un archivo de `references/` de la skill activa |
| `wait_for_jobs` | Espera a que terminen uno o varios jobs (`job_ids`) o un lote entero (`batch_id`), hasta `max_seconds` (máx. 150). Devuelve estado/URL/error/coste real por job. Úsala SIEMPRE tras encargar una imagen de elemento; para clips/episodios, en rondas, sin bloquear el turno entero. Ver `13-seguimiento-trabajos.md` |
| `get_jobs_status` | Foto fija (sin esperar) de lotes/jobs activos y recientes: por `batch_id`, por `node_code`, o de toda la serie si no se indica nada |
| `cancel_jobs` | Para/cancela trabajos de la serie activa. **Sin confirmación**: cancelar nunca cuesta dinero, llámala en cuanto el usuario pida parar o cancelar. Sin parámetros, cancela TODO lo activo de la serie; con `batch_ids` o `job_ids`, solo eso. Lo que ya esté en el proveedor (`submitting`/`running`/`persisting`) no se puede abortar a mitad: termina y se guarda igual. Devuelve cuántos se cancelaron, qué sigue en marcha y el coste real gastado hasta ahora |

## Paso 1 · Idea y guion

| Tool | Qué hace |
|---|---|
| `create_series` | Crea la serie (título provisional) |
| `import_script` | Extrae el texto de un guion adjunto: admite una URL pública de un `.txt`/`.md`, o texto ya pegado por el usuario. Para PDF o DOCX no hay extractor: pide al usuario que pegue el texto directamente en el chat |
| `save_series_script` | Guarda el guion base completo: título, logline, sinopsis, protagonista y deseo, secreto, pistas, verdad, género, tono, época |
| `set_series_format_and_language` | Registra la respuesta EXPLÍCITA del usuario a las dos preguntas obligatorias del paso 1 (formato interactiva/lineal, idioma de la serie). `set_wizard_step` no deja cerrar "idea" sin esto |
| `update_series_script` | Modifica campos sueltos del guion base |
| `update_series` | Modifica campos generales de la serie |
| `set_age_rating` | Fija la clasificación por edad |

## Paso 2 · Estilo visual

| Tool | Qué hace |
|---|---|
| `get_visual_styles` | Catálogo de estilos. Sin `id`: lista breve para decidir cuáles recomendar. Con `id`: el estilo completo con su ficha ya analizada |
| `show_visual_style_picker` | Enseña el catálogo como cuadrícula de tarjetas (fotograma + nombre) con 1-3 recomendados primero. Termina el turno |
| `analyze_visual_style` | Con `style_id` (catálogo): devuelve la ficha ya analizada para adaptarla al tono de la serie. Con `image_url` (imagen propia): prepara el análisis con el tono de la serie. Sin coste de generación, no requiere aprobación |
| `propose_music_kit` | Propone el **kit musical** de la serie (identidad sonora, tema principal, leitmotivs, cues por función dramática con su instrumentación). Solo LLM, sin generar audio. Nunca nombres de obras ni compositores reales (ver `17-musica.md`) |
| `update_music_kit` | Corrige cues/leitmotivs del kit (por id, añadir o quitar) sin rehacerlo; vuelve a pendiente de aprobación |
| `approve_music_kit` | Guarda como aprobado el kit que el usuario ha validado |
| `generate_music_demo` 💰 | Demo corta de un cue o del tema (Eleven Music). Exige el coste confirmado por el usuario |
| `set_visual_style` | Guarda la ficha de estilo en la serie: medium, palette, light, texture, characters, effects, references, identity, era & world, avoid, imagen de origen (ver `02-estilo-visual.md`: qué campos llegan a cada clip) |

## Pasos 3-5 · Personajes, localizaciones y objetos

El usuario también puede crear/editar/generar estos elementos a mano desde las pestañas del estudio
("Personajes", "Localizaciones", "Objetos"), con estas MISMAS tools (botón "Completar con IA"
incluido). Antes de crear uno nuevo, consulta la serie para no duplicar lo que el usuario ya haya
hecho desde ahí.

| Tool | Qué hace |
|---|---|
| `create_character` · `update_character` | Ficha del personaje: `alias` (slug único, auto-generado y editable, ver `elementos.md`), `kind` (`"character"` por defecto o `"narrator"`, ver `14-dialogo-y-voz.md`), rol, edad, personalidad, rostro, pelo, complexión, vestuario por defecto, **vestuarios alternativos** (`wardrobe_variants`, por nombre), rasgo distintivo, `voice` (`description`/`sample_url`/`voice_ids`) y prompt bloqueado. `update_character` añade o actualiza vestuarios por nombre sin borrar los demás; `remove_wardrobe_variants` los elimina |
| `delete_character` | Elimina un personaje |
| `generate_character_portrait` 💰 | Retrato con el prompt bloqueado. Nano Banana, 2K, TextToImage. No se usa con personajes `kind: "narrator"` (sin retrato) |
| `generate_character_sheet` 💰 | Hoja de referencia con el retrato como imagen de entrada. Nano Banana, 2K, ImageToImage. Sin `wardrobe_variant_name`, la del vestuario por defecto; con él, la de ese vestuario alternativo, que se guarda aparte. Una llamada por vestuario. No se usa con el narrador (sin hoja) |
| `design_character_voice` | Diseña (o rediseña) la muestra de voz del personaje (o del narrador) con ElevenLabs Voice Design vía Vulcano: CREA la voz desde `voice_prompt` (descripción EN INGLÉS, 30-1000 caracteres) y devuelve 3 previews TEMPORALES a partir de `sample_text` (en personaje, idioma de la serie, 100-1000 caracteres, sin etiquetas v3). Nunca se guarda en ElevenLabs. Sin coste real (Vulcano reporta 0 $), síncrona (sin `wait_for_jobs`). Guarda las previews en `voice.design` |
| `choose_character_voice` | Elige una de las 3 previews de `voice.design.previews` (`preview: 1\|2\|3`): la copia a nuestro S3 de forma permanente en `voice.sample_url` (referencia real de voz para R2V, ver `14-dialogo-y-voz.md`). Gratis, sin confirmación |
| `show_voice_samples` | Vuelve a enseñar en el chat la tarjeta con las 3 muestras ya generadas (reproductor + «Elegir»). Sin coste. Úsala si el usuario pide oírlas otra vez: nunca pegues los enlaces en el texto |
| `list_provider_voices` | Candidatas del catálogo de voces de un proveedor R2V (hoy solo `xai`/Grok, que SOLO acepta voces de su propio catálogo, nunca audio propio). Con `character_id`, las ordena por cercanía a `voice.description` del personaje (sexo inferido o dado en `gender`) con sus descriptores (tono/ritmo/expresividad/energía) y la URL de su preview. Gratis |
| `set_character_provider_voice` | Fija la voz de catálogo de un proveedor (hoy `xai`) para un personaje: valida contra el catálogo y la guarda en `voice.voice_ids.xai`, sin tocar el resto de `voice`. Gratis, sin confirmación |
| `create_location` · `update_location` | Ficha de la localización: `alias` (slug único, ver `elementos.md`), tipo, descripción, época y estado, luz, atmósfera, elementos fijos, prompt bloqueado |
| `delete_location` | Elimina una localización |
| `generate_location_image` 💰 | Imagen maestra del lugar. Nano Banana, 2K |
| `generate_location_sheet` 💰 | Hoja de la localización con la imagen maestra como entrada |
| `create_prop` · `update_prop` | Ficha del objeto: `alias` (slug único, ver `elementos.md`), función en la trama, forma y tamaño, materiales, rasgo distintivo, estado, prompt bloqueado |
| `delete_prop` | Elimina un objeto |
| `generate_prop_image` 💰 | Foto de producto del objeto. Nano Banana, 2K |
| `generate_prop_sheet` 💰 | Hoja del objeto con la imagen maestra como entrada |
| `relight_image` 💰 | Reilumina una imagen sin cambiar la composición (IC-Light v2). Opcional |

## Paso 6 · Episodios

En Dedalo, un episodio es un nodo del grafo.

| Tool | Qué hace |
|---|---|
| `set_episode_plan` | Nº de episodios (en una serie lineal, de la temporada `season`) y duración aproximada por episodio. También admite `language`/`format` para corregirlos, pero la confirmación del usuario (idioma y formato) ya se hizo en el paso 1 con `set_series_format_and_language`: no se vuelve a pedir aquí |
| `create_episode` · `update_episode` | Nodo del episodio: código, título, resumen, cliffhanger, localización dominante, inicio o final, y su temporada/acto (`season`) con su número dentro de ella. En una serie lineal, el primer episodio de una temporada 2+ se enlaza solo con el último de la anterior. El episodio ya NO tiene ajustes de producción propios: el modelo/resolución/ratio son solo del plano (`plan_shots` los estampa al crearlo) |
| `delete_episode` | Elimina un episodio y sus conexiones |
| `create_season` · `update_season` · `delete_season` | Temporadas de una serie lineal (arco, logline, gancho final, episodios planificados, estado) o actos de un film interactivo (solo agrupan). Borrar una temporada no borra sus episodios |
| `list_seasons` | Temporadas o actos con su arco, su gancho final y sus episodios en orden (T1·E1, T1·E2…) |
| `add_choice` · `update_choice` · `delete_choice` | Decisiones entre episodios, con su texto y su efecto sobre variables |
| `link_scene` | Flujo lineal entre dos episodios, sin decisión |
| `create_variable` | Variable invisible para recordar decisiones |
| `write_scene` | Guarda el guion del episodio |
| `compose_scene_from_shots` | Devuelve los guiones de los clips para redactar el resumen y el guion del episodio |

## Sala de guion (Fase B, paso 0)

| Tool | Qué hace |
|---|---|
| `write_episode_script` | Escribe o reescribe el **guion estructurado** del episodio (`script_doc`): escenas con objetivo, conflicto, cambio, beats, diálogo (`on_screen` o voz en off), lo que sabe el espectador antes/después, misterios, rótulo, ambiente, música y estados de continuidad. Valida y guarda como borrador. Ver `06b-sala-de-guion.md` |
| `update_script_scene` | Cambia una escena. El guion vuelve a borrador |
| `review_episode_script` | **Editor a ciegas**: lee SOLO el guion (sin la biblia) y devuelve lo que entiende un espectador, sus confusiones y hallazgos. Ver `06c-editor-de-guion.md` |
| `approve_episode_script` | Aprueba el guion (si el editor lo recomienda, o `force:true` si el usuario decide seguir con hallazgos). Sin guion aprobado, `plan_shots` no planifica |

## Paso 7 · Producción

| Tool | Qué hace |
|---|---|
| `list_video_models` | Modelos de vídeo de la fuente configurada (`source`: `json` lista blanca o `vulcano` en vivo) con sus límites: duración mínima y máxima, resoluciones, ratios, audio nativo, precio por segundo y, en la lista blanca, referencias admitidas, `r2v` y `verified`; `clip_modes` dice si admite Start & end frame (`first_last`) además de Omni Reference (`r2v`) |
| `set_production_settings` · `get_production_settings` | Ajustes de la serie: proveedor, modelo, límites del modelo, resolución, ratio y banda sonora (activada y descripción) |
| `check_video_setup` | Comprueba que el proveedor de vídeo está conectado (Buzzy) |
| `estimate_production_cost` | Coste real (precio del modelo en Vulcano) de la serie o de los episodios indicados: desglose por episodio, pendiente frente a ya generado, y el modelo efectivo de cada episodio. Los clips encadenados no suman fotograma. No gasta nada |

## Paso 8 · Portada

| Tool | Qué hace |
|---|---|
| `propose_cover` | Gratis y OBLIGATORIA antes de generar: guarda la propuesta de portada y devuelve el resumen por partes que le enseñas al usuario (qué se ve, personajes y vestuario, lugar y luz, título, por qué funciona, referencias, coste), con el PROMPT FINAL y el NEGATIVE PROMPT que se usarán tal cual. Para cambiar una parte, vuelve a llamarla con esa parte cambiada |
| `generate_cover` 💰 | Genera la portada (key art vertical 9:16, 4K, título integrado como tipografía diseñada) a partir de la última propuesta de `propose_cover`. Bloquea sin propuesta, si se propuso en este mismo turno (el usuario aún no la ha visto) o si el último mensaje del usuario no confirma el coste |
| `set_cover` | Guarda como portada la variante aprobada por el usuario |

## Fase B · Storyboard, validación y producción

| Tool | Qué hace |
|---|---|
| `plan_shots` | **Exige el guion estructurado aprobado** y planifica desde sus escenas y beats (cada clip con `scene_id`, `beat_ids` y `continuity_states`; avisa de los beats sin plano). Reemplaza todos los clips de un episodio. Por clip: descripción (admite **`@alias`** para mencionar personajes/localizaciones/objetos; un alias desconocido vuelve como aviso), duración, personajes, **vestuario de cada personaje** (`wardrobe`: decide qué hoja se adjunta; dos si se transforma), localización, objetos, **encuadre** (`framing`: `size`, `angle`, `side`; se guarda como etiqueta en `shot_type`), movimiento de cámara, transición, contexto, lip-sync, líneas de diálogo (`lines`), `audio_mode` (`"model"` por defecto o `"references"`, ver `14-dialogo-y-voz.md`) el **«así termina»** (`last_frame_context`: cómo queda el último fotograma; el clip `continue` siguiente parte de ahí, ver `09-planificacion-clips.md`), la **línea de tiempo** (`timeline`: 1 o 2 tramos `{from, to, action}` en un clip de 5–6 s; los normaliza a la duración y avisa de huecos, solapes o diálogo dentro), el **sonido** (`sound`: ambiente y efectos, sin música) y el **rótulo** (`on_screen_text`: no se envía al modelo, se incrusta en el montaje). Avisa si un `continue` sigue a un clip sin «así termina». Valida la duración contra los límites del modelo de la serie y avisa de cadenas de más de 4 clips. **Estampa en cada clip** el proveedor/modelo/resolución/ratio de los ajustes de producción de la serie: desde ahí, el PLANO es el único dueño de su producción (cambiar luego los ajustes de la serie no afecta a planos ya creados) |
| `update_shot` | Modifica un solo clip sin replanificar el episodio (también `framing`, `wardrobe`, `@alias` en la descripción, `audio_mode` y el modo: `generation_mode` `"r2v"` Omni Reference / `"first_last"` Start & end frame con `start_frame_url` y `end_frame_url`, ver `07-produccion.md`). También `lines` (reemplaza solo las de ese clip), `last_frame_context`, `timeline`, `sound`, `on_screen_text` e `ignore_continuity_conflicts: true` (solo si el usuario decide generar igualmente un `continue` bloqueado porque su guion contradice el último fotograma real del anterior) e `ignore_review_blockers: true` (solo si el usuario decide generar igualmente un clip con bloqueos del revisor de coherencia) |
| `split_shot` | `{node_code, shot_order, first_duration_seconds, lines_to_second?, second_transition?}`. Parte un plano en dos seguidos (el modelo deriva la cámara en un plano largo, o cabe mejor en dos encuadres). Reparte la línea de tiempo y las frases, renumera los siguientes y deja los dos a rehacer. Después, `update_shot` de cada mitad (descripción, cámara, `state`, «así termina»). Solo si el usuario lo pide o acepta |
| `review_shots` | **QA de la escena** de un clip (`shot_order`) o de todo el episodio, sin generar nada: comprobaciones fijas (hojas, voces, imágenes, fotogramas) y revisión de coherencia del prompt compilado entero por un modelo de texto (contradicciones, hora y luz, «así termina» alcanzable, continuidad con el anterior, personajes, rasgos, habla). Devuelve por clip BLOQUEOS y AVISOS con dónde y cómo arreglarlos. La revisión se guarda por clip y solo se repite si el clip cambió (`force:true` la repite). Reglas: `15-qa-escena.md` |
| `review_scene_continuity` | **Hoja de continuidad** de cada escena del episodio, sin generar nada (~0,05-0,15 $ por escena): lee todos los planos de la escena en orden y devuelve el estado tras cada plano (quién está a qué lado y junto a qué, vestuario, objetos, luz, sonidos), los fallos entre planos (lados cambiados, alguien en otro sitio sin verse llegar, un estado que cambia sin verse, acción brusca sin preparar, frase pegada al final) y los sonidos que cruzan el corte (al montaje con `update_montage.add_sfx`). También corre sola al generar. Se guarda por escena (`force:true` la repite) |
| `approve_shots` | Aprueba (o quita la aprobación de) clips concretos de un episodio, **solo** cuando el usuario lo dice («el 3 me vale»). Un clip aprobado no se rehace en lote aunque esté desfasado; `generate_shot` solo lo rehace con `override_approval:true` si el usuario lo pide expresamente. La aprobación caduca si el clip cambia |
| `set_scene_setup` | `{node_code, scene_id, layout?, cameras?: {id, position}[], lighting?, environment?: {item,state}[], continues_previous_scene?, location_id?}`. Decorado de una escena: distribución fija respecto a la habitación (orientación + cada mueble por paredes; inventario cerrado, coherente con la imagen de la localización), 2-3 cámaras situadas, luz y entorno al empezar. Va en el prompt de todos sus clips. Gratis. Ver `20-continuidad-de-escena.md` |
| `check_scene_continuity` | `{node_code}`. Gratis: escenas sin decorado o sin cámaras, planos sin `state` o sin vista (`state.view`), cámara que no es de la escena, posiciones respecto al cuadro, cruces de eje con la misma cámara y la cadena de estados (vestuario/accesorios/heridas = bloqueo; manos/objetos = aviso). `data.ready` = se puede rodar; `generate_*` aplica lo mismo y no rueda con bloqueos |
| `prepare_storyboard` 💰 | `{node_code, scene_ids?, user_confirmed_cost?}`. **Fotograma primero**: la imagen de DECORADO de cada escena que falte y la viñeta de cada plano de corte (~0,05 $ cada una), con una sola confirmación de coste. Solo hace falta con `frame_review: "manual"`: en automático (por defecto) `generate_episode`/`generate_shot` ya los dibujan en la cadena del vídeo y se aprueban solos |
| `generate_storyboard_masters` / `generate_storyboard_frames` 💰 | Rehacen decorados (`scene_ids`) o viñetas (`shot_orders`) sueltos, con su coste. Las viñetas salen del decorado APROBADO |
| `approve_storyboard_images` | Aprueba decorados (`masters`), viñetas (`shot_orders`) o una escena entera (`scene_id`). **Solo** con las palabras del usuario en su último mensaje. Solo en `frame_review: "manual"`; en automático se aprueban solas |
| `redo_storyboard_image` | Guarda la nota del usuario («la puerta va a la derecha») para rehacer un decorado o una viñeta y le quita la aprobación. Gratis; después, `prepare_storyboard` |
| `generate_shot` 💰 | Genera UN clip (sin `shot_order`, el que indiques). Si ya tiene clip, no hace nada salvo `regenerate:true`. Si su transición es `continue` y el anterior todavía no está generado, no inventa nada: pide elegir entre generar también los anteriores pendientes de la cadena o generar este con fotograma nuevo (rompe la cadena solo esta vez). **Nunca por iniciativa propia**: exige `user_confirmed_cost` + `estimated_cost_usd` (no hay validación del storyboard) |
| `generate_episode` 💰 | Genera los clips PENDIENTES (sin clip, o `clip_stale`) de un episodio, respetando el orden de las cadenas, y monta el vídeo final cuando todos tengan clip. No regenera los ya hechos (usa `generate_shot` con `regenerate:true` sobre ese clip). Mismas condiciones que `generate_shot` |
| _(QA antes de generar)_ | `generate_shot`, `generate_episode` y `generate_episodes` pasan el QA de la escena de los clips que van a generar **antes** de enseñar el coste. Con bloqueos devuelven `scene_qa_blockers` con el informe y no generan: enséñalo al usuario y propón corregir. `ignore_scene_qa: true` solo si el usuario decide generar igualmente (no vale para los bloqueos de comprobación fija). Los avisos del QA llegan con el coste |
| `generate_episodes` 💰 | Igual que `generate_episode` pero para varios episodios o `all:true` (la serie entera) en un solo encargo: un lote por episodio, en orden (el siguiente no empieza hasta que el anterior esté montado), con el mismo tope de 2 clips a la vez entre todos. Sin confirmar, devuelve el coste TOTAL de todos los episodios |

| `review_take` | **Revisión de rodaje** de un clip ya generado: fotogramas clave, defectos de movimiento (saltos, congelaciones) y visión frente al guion. Guarda la toma en `take_reviews` con `ok` / `retake` / `accept_with_notes`. Máximo 3 tomas; a la tercera fallida, diagnóstico y decide el usuario. No regenera. Ver `18-revision-de-rodaje.md` |
| `build_montage` | Crea (o con `rebuild:true` rehace) la línea de tiempo de montaje del episodio: recortes, rótulos, subtítulos, narración, ambiente por escena y tramos de música. Gratis |
| `update_montage` | Edita recortes, rótulos, subtítulos, mezcla y la posición/ganancia de los tramos de audio (`audio:[{id, from, to, gain_db}]`); añade efectos anclados a planos que cruzan el corte (`add_sfx`) y quita tramos (`remove_audio`) |
| `render_montage` | Renderiza el episodio: `mode:"final"` o `"animatic"` (fotogramas fijos donde falte clip). Gratis (ffmpeg local), como un job de montaje |
| `assemble_episode` 💰 | «Montar episodio» en un paso: exige todos los clips generados y el kit musical aprobado; construye el montaje si falta o cambiaron los planos (si no, conserva los retoques), encarga el audio pendiente con UNA confirmación de coste y encola el render final dependiente de ese audio (arranca solo al terminar; se cancela si un audio falla). `dry_run:true` para ver qué haría |
| `generate_montage_audio` 💰 | Encola el audio que falte en el montaje: narración con la **voz confirmada del narrador** (su muestra de la ficha, clonada en cada frase con XTTS-v2 a partir de su muestra completa; sin muestra, su voz de catálogo de Grok), ambientes (efectos en bucle) y música (Eleven Music con la duración exacta). Exige el coste confirmado. Si el narrador no tiene voz confirmada ni de catálogo, no encola la narración y avisa. La narración va en el idioma de la serie (`language_code`). `redo:["narration"|"ambience"|"music"]` rehace esas pistas aunque ya tengan audio (de pago, solo si el usuario lo pide) |

Interno, sin tool para la Dirección IA: al terminar cada clip, el backend **extrae su último fotograma**,
lo guarda en el clip y lo usa como fotograma inicial del siguiente clip encadenado. Si el episodio no
tiene línea de tiempo de montaje, al terminar se unen los clips sin más (montaje simple); con ella, se
usa `render_montage`.

Desde el estudio, los botones Generar/Regenerar de cada clip y "Generar episodio" del nodo llaman a
estas MISMAS tools (`generate_shot`/`generate_episode`) vía `POST /api/series/[id]/tools/[name]`: mismo
`run`, mismos validadores, mismo coste. El usuario ve el mismo diálogo de confirmación (coste, avisos,
o las opciones de la cadena) que tú verías como texto.

## Doblaje (otro idioma sin volver a rodar)

Los clips se generan una vez; el doblaje cambia las voces, los subtítulos y los rótulos. Flujo y reglas
en `references/19-doblaje.md`. La interfaz llama a estas mismas tools por `POST /api/series/<id>/tools/<nombre>`.

| Tool | Qué hace |
|---|---|
| `create_dub` 💰 | `{language, node_id?, retranslate?, dry_run?, user_confirmed_cost?}`. Añade el idioma (BCP-47, uno de XTTS-v2, distinto del de la serie) como doblaje de la serie y traduce con el LLM todas las frases, los rótulos del montaje y la ficha del portal (título adaptado, logline, sinopsis, género, temporadas, episodios y opciones): cada frase ajustada a lo que dura la original (segundos y sílabas), nombres propios intactos, registro de cada personaje, sin añadir ni quitar nada, comas entre trozos muy cortos. Céntimos (~0,05 $ por episodio): sin confirmar devuelve la tabla de coste por episodio. Nunca retraduce las frases editadas a mano; al repetirla solo traduce lo que falte o cuya frase original cambió (`retranslate:true` rehace las demás) |
| `update_dub_line` | `{line_id, language, text}`. Corrige la traducción de una frase: queda `edited` (no se vuelve a traducir) y, si cambia el texto, su toma de voz queda vieja. Gratis |
| `generate_dub_voices` 💰 | `{language, node_id?, dry_run?, user_confirmed_cost?}`. Encola la toma de voz de cada frase sin toma, con la toma vieja o fallida (~0,003 $ por frase, con confirmación): XTTS-v2 clona la voz desde la muestra de la ficha del personaje (narración: la del narrador) en cada llamada, **sin crear voces en ElevenLabs**. Error con la lista si alguna frase no tiene personaje con voz. Cada toma se limpia (silencios fuera, pausas a 0,3 s), se transcribe para comprobar que dice el texto y, si no, se repite UNA vez con comas; si vuelve a fallar queda «fallida» con lo que se oyó |
| `prepare_dub_sfx` | `{node_id, language}`. Repone en el montaje los golpes del clip que sonaban DEBAJO de una frase y que el fondo sin voz pierde: un efecto `dub_only` (solo suena en los doblajes) con un impacto en cada golpe, diseñado desde las notas de sonido del plano. Sin notas o si no son un impacto, avisa y no crea nada. Sus audios se generan con `generate_montage_audio` (o al montar) |
| `get_dub_status` | `{language?}`. Por idioma y episodio: frases traducidas y editadas, con voz, en curso, viejas y fallidas (con lo que se oyó), rótulos traducidos y si hay render. Gratis |
| `delete_dub` | `{language, user_confirmed?}`. Borra el idioma: traducciones, tomas, rótulos y renders de ese idioma (cancela las tomas en cola). Pide confirmación: lo gastado no se recupera |
| `assemble_episode {language}` | Con `language`, renderiza el episodio en el doblaje sobre el montaje del original (que tiene que estar montado y al día): exige todas las frases con su toma vigente (si no, devuelve la lista), encarga el audio pendiente del montaje (también los efectos `dub_only`) y deja el render en `montage.outputs[idioma]` |
| `update_dub_text` | `{language, entity: series\|season\|episode\|choice, entity_id?, field, text}`. Corrige un texto de la ficha en ese idioma (queda `edited`, no se retraduce); `text:""` lo quita (sale el original). Gratis |
| `generate_dub_cover` 💰 | `{language, dry_run?, user_confirmed_cost?}`. Portada del idioma: la original editada cambiando SOLO el título dibujado por el traducido (~0,17 $, con confirmación). Si el título es igual, reutiliza la original gratis |
| `set_language_published` | `{language, published}`. Publica o retira la serie del portal en un idioma (también el original). Al publicar avisa de lo que falta. Solo cuando el usuario lo pida |

## Fase C · Tráiler y difusión

| Tool | Qué hace |
|---|---|
| `plan_trailer`, `trim_clip`, `generate_trailer_shot`, `add_title_card`, `merge_trailer` | **Todavía no disponibles.** Hasta que existan, ofrece el plan del tráiler como texto (ver `references/11-trailer.md`), sin llamarlas. |
| `export_share` | Publica la serie en un enlace público, una página por idioma: `…/share/<id>/<token>/<locale>/index.html` (ficha, portada, vídeo y subtítulos de ese idioma; sin doblaje, el original con subtítulos en ese idioma) y una raíz que abre el idioma del navegador. Devuelve el enlace de cada idioma y avisa de lo que falta en cada uno |
