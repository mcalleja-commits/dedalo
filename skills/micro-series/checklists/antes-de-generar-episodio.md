# Checklist · Antes de generar un episodio

Pásala completa antes de pedir aprobación de gasto para un episodio. Si algo falla, corrígelo antes
(casi todo es gratis de corregir; un clip mal generado no).

## Serie

- [ ] El usuario ha **validado el storyboard completo** (`approve_storyboard`) y no se ha cambiado nada
      desde entonces.
- [ ] Los episodios tienen su resumen y su guion compuestos desde los clips (`compose_scene_from_shots`).

- [ ] Estilo visual guardado, con `medium`, y con `Era & world` y `Avoid` si la serie es de época.
- [ ] Ajustes de producción guardados: modelo, límites del modelo, resolución, ratio y banda sonora
      (`plan_shots` los estampa en cada clip al crearlo; desde ahí el clip es su único dueño).
- [ ] `get_series_checklist` → `planos.voz_sin_referencia` está vacío. Si no lo está: dilo al usuario
      y ofrécele **añadir la voz que falta** al personaje (`update_character`) o **cambiar esos clips
      a `audio_mode:"model"`** (`update_shot`). Nunca generes ignorando este aviso (ver
      `references/14-dialogo-y-voz.md`).

## Elementos

- [ ] Cada personaje que sale en el episodio tiene **hoja de referencia** aprobada.
- [ ] Cada localización usada tiene **hoja de referencia** aprobada.
- [ ] Cada objeto clave usado tiene **hoja de referencia** aprobada.
- [ ] Cada vestuario alternativo que se usa en el episodio está descrito en la ficha y tiene **su
      propia hoja** aprobada (misma cara que el retrato). `get_series_checklist` lista los que faltan.

## Episodio

- [ ] Tiene resumen, cliffhanger, **localización dominante** y **continuidad**.
- [ ] Si es interactivo: las decisiones de salida existen, con 2+ opciones y su `decision_prompt`.

## Clips

- [ ] La suma de duraciones se acerca a la duración acordada (±15 %).
- [ ] Ningún clip supera la **duración máxima** del modelo ni baja de la mínima.
- [ ] Cada clip con personajes los lista en `characters`; los lugares distintos del dominante, en
      `location`; los objetos clave, en `props`.
- [ ] **Un hablante por clip**, con el habla entre llaves y `requires_lip_sync: true`.
- [ ] Cada frase cabe en su clip (~2,5 palabras/s de diálogo, ~2 de voz en off).
- [ ] El **movimiento de cámara** está en las primeras 8-10 palabras de la descripción, y es uno solo.
- [ ] Clips encadenados (`continue`): el anterior termina en **pose quieta con cámara fija** y este
      empieza **manteniendo esa pose un segundo**.
- [ ] Ninguna cadena supera **4 clips** seguidos sin un corte que reancle.
- [ ] Ningún contraplano está marcado como `continue`.
- [ ] Los clips de una misma escena distinta a la dominante comparten **exactamente** el mismo `context`.
- [ ] Los rasgos clave de cada personaje se repiten con las palabras de su prompt bloqueado.
- [ ] Cada clip en el que un personaje lleva un vestuario alternativo lo indica en `wardrobe` (dos
      vestuarios si se transforma) y lo escribe en el texto con las palabras de la ficha.
- [ ] El clip que sigue a una transformación es un corte (`cut`).
- [ ] El primer episodio abre con clips de establecimiento, rótulo y voz en off.
- [ ] El último clip es el cliffhanger.

## Coste

- [ ] Estimación hecha con `estimate_production_cost` y comunicada al usuario.
- [ ] Aprobación explícita del usuario para ese importe.
