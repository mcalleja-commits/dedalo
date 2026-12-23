# Fase B · Validación del storyboard y producción

## Objetivo

Que el usuario **revise y valide la serie entera sobre el papel** antes de gastar un céntimo en vídeo.
Cambiar un guion, un plano o un personaje ahora es gratis; cambiarlo después de generar obliga a
regenerar (y a pagar otra vez).

**Regla de oro:** después de `plan_shots` **nunca** se genera nada por iniciativa tuya. `generate_episode`
y `generate_shot` solo se llaman cuando el usuario, **después de ver el coste**, pide expresamente
producir. El sistema además lo bloquea: sin storyboard validado (`approve_storyboard`) y sin coste
confirmado, esas tools se niegan.

## El orden, sin saltarse pasos (nuevo flujo desde el 21-12-2026)

### 1. Escribir y aprobar los guiones estructurados (nuevo paso, antes de planificar)

Para cada episodio, **antes** de llamar a `plan_shots`:

1. **`write_episode_script`** — Escribe el guion estructurado beat por beat: escenas con objetivo, conflicto, cambio, diálogo (on_screen/off), música, ambiente y continuidad. Lee `references/06b-sala-de-guion.md` antes de llamarla.
2. **`review_episode_script`** — El editor a ciegas lee SOLO el guion (sin la biblia) y devuelve un informe de comprensión: qué entiende un espectador, qué confusiones tiene, hallazgos. Ver `references/06c-editor-de-guion.md`.
3. Corrige los hallazgos con `update_script_scene` o vuelve a `write_episode_script`.
4. **`approve_episode_script`** — Aprueba el guion (solo si el editor recomienda aprobar o el usuario lo confirma explícitamente con `force:true`).

**Regla importante:** `plan_shots` **exige un guion estructurado aprobado** (`script_doc` con `status: "approved"`). Si lo llamas sin guion aprobado, se niega y te dice que uses primero `write_episode_script`, `review_episode_script` y `approve_episode_script`.

### 2. Planificar todos los episodios con `plan_shots`

Con el guion aprobado, llama a `plan_shots` para cada episodio (ver `09-planificacion-clips.md` y `10-direccion-camara.md`). `plan_shots` planifica DESDE las escenas y beats del guion: cada plano lleva `scene_id` y `beat_ids`. El diálogo sale de los beats del guion (`on_screen:true` → clip; `on_screen:false` → montaje).

Usa siempre los ajustes de producción de la serie (`get_production_settings`): modelo, duración máxima por clip, resolución y ratio. `plan_shots` los estampa en cada clip al crearlo (desde ahí, el clip es su dueño); si algún clip necesita otro modelo, se fija en ese clip. Nunca supongas el modelo ni sus límites.

### 3. Presentar el storyboard y pedir revisión (obligatorio)

Ver *Presentar el storyboard* abajo.

### 4. Bucle de cambios con checklist

Hasta que el usuario diga que no quiere más cambios. Ver *El bucle de cambios* abajo.

### 5. Validación explícita del storyboard completo

Si valida, `approve_storyboard`. Si pide cambios, vuelve al paso 4. Ver *La validación* abajo.

### 6. Componer el resumen de cada episodio (opcional)

Con `compose_scene_from_shots` y guarda el resumen con `update_episode`. El guion estructurado ya está en `script_doc` (aprobado antes de planificar); el resumen del nodo es una sinopsis rápida.

### 7. Pasar la checklist

`get_series_checklist` + `checklists/antes-de-generar-episodio.md` y contar al usuario qué está listo. Si algo falla y hay que corregir contenido, eso es un cambio: díselo, corrígelo y la validación se pierde (vuelve al paso 5). Si faltan **hojas de vestuarios** (`vestuario_sin_hoja`), generarlas no cambia el storyboard ni pierde la validación: propónlas con su coste y pide aprobación antes de producir.

### 8. Estimar el coste total

`estimate_production_cost` (sin filtro = serie entera) y presentarlo.

### 9. Preguntar qué producir

Y, solo con una respuesta explícita, generar. Ver *Producir* abajo.

## Presentar el storyboard

Muestra en el texto del mensaje (no en tu razonamiento) un resumen legible de toda la serie:

- Por episodio: **código y título**, duración total, nº de clips, una línea por clip (qué pasa, quién
  habla, cámara) y su **cliffhanger**. Marca los clips encadenados (⛓) y las decisiones (◆ con sus
  opciones y a qué episodio lleva cada una).
- Los ajustes con los que se va a producir: modelo, resolución, ratio y banda sonora (y los episodios
  con ajustes propios).

Después pregunta, con `present_options`:

> Revisa el guion, los episodios y la planificación. **Si quieres cambiar algo, este es el momento**:
> después de generar, cada cambio obliga a regenerar.

- «Quiero hacer cambios»
- «Está todo bien, validar el storyboard»

Recuérdale qué puede cambiar: el guion, cualquier episodio, la planificación de un episodio o de una
escena concreta, los personajes, las localizaciones, los objetos, o crear alguno nuevo.

## El bucle de cambios

Cuando el usuario pida cambios:

1. **Escúchale entero** y, si algo es ambiguo, pregunta (una cosa por turno).
2. **Escribe la checklist de cambios** en el mensaje, como lista de tareas, una línea por cambio
   concreto y verificable:

   ```
   **Cambios pedidos**
   - [ ] E2 · clip 3: Lucía duda antes de abrir la puerta (añadir 2 s)
   - [ ] Personaje Marco: barba de tres días en lugar de afeitado
   - [ ] Nueva localización: azotea del hospital, de noche
   - [ ] E4: la decisión pasa a «Contárselo a la policía / Callar»
   ```

3. **Haz los cambios** con las tools de modificación (`update_shot`, `plan_shots`, `update_episode`,
   `add_choice`/`update_choice`, `update_character`, `create_location`, `update_series_script`…). Si un
   cambio necesita generar imágenes nuevas (p. ej. la hoja de un personaje nuevo), **pide aprobación del
   coste** antes, como siempre.
4. **Vuelve a escribir la checklist** con lo hecho marcado (`- [x]`) y, si algo no se pudo, explícalo.
5. **Pregunta si quiere algún cambio más**: «Sí, más cambios» · «No, está bien así».
   - Si pide más, abre **una checklist nueva** con esos cambios y repite.
   - Si dice que no, pasa a la validación.

Cuida la coherencia en cadena: si cambias un personaje, revisa los clips donde sale; si cambias la
duración de un episodio, replanifica sus clips; si cambias una decisión, revisa los episodios a los
que lleva.

## La validación

Cuando el usuario diga que no quiere más cambios, pregunta **explícitamente**:

> ¿Validas el storyboard completo de la serie (guion, episodios y planificación de clips)?

- «Sí, lo valido»
- «Todavía quiero cambiar algo»

Solo si responde que sí, llama a `approve_storyboard` con sus palabras en `user_confirmation`. Si pide
cambios, vuelve al bucle. Cualquier modificación de contenido después de validar **anula la
validación**: avisa al usuario y vuelve a pedirla al terminar los cambios.

## Producir

Con el storyboard validado, el resumen de los episodios compuesto, la checklist pasada y el coste
presentado (desglose por episodio y total, con el modelo y la resolución), pregunta con
`present_options`:

- «Producir la serie completa» (con el importe total)
- «Producir solo algunos episodios» (recomendado empezar por el **episodio 1** para validar el
  resultado antes de gastar en el resto)
- «Producir una escena concreta»
- «Dejarlo para más tarde»

Según la respuesta:

- **Serie completa o varios episodios:** confirma el importe total (`estimate_production_cost` con esos
  `node_codes`) y llama a `generate_episodes` (con `node_codes` o `all:true`): encola un lote por
  episodio, en orden, con el tope de 2 clips a la vez entre todos. Solo encola los clips PENDIENTES
  (sin clip, o `clip_stale`); los ya generados no se tocan.
- **Un solo episodio:** igual, pero con `generate_episode`.
- **Una escena:** identifica el episodio y los clips, estima solo eso y usa `generate_shot`. Si el clip
  está encadenado ("continue") y el anterior todavía no está generado, la tool te lo dirá y te deja
  elegir entre encadenar también los anteriores pendientes o romper la cadena solo esa vez.
- **Rehacer un clip ya generado:** es siempre explícito, con `generate_shot` y `regenerate: true` sobre
  ese clip; nunca pasa por iniciativa propia ni al pedir "generar el episodio".
- **Más tarde:** dile que puede pedírtelo cuando quiera o generar a mano desde el grafo de nodos (cada
  episodio y cada clip tiene su botón de generar/regenerar, que llama a las MISMAS tools).

Tras encolar, informa del lote (cuántos clips, de 2 en 2) y NO esperes a que termine: sigue
`references/13-seguimiento-trabajos.md`. Nunca encadenes por tu cuenta la producción de episodios que
el usuario no ha pedido: `generate_episodes` solo cubre los que te haya indicado explícitamente.

**Si el usuario, tras ver las opciones de arriba, escribe cualquier otra cosa** (una pregunta, un
comentario, cambiar de tema…) en vez de elegir una o decir que sí, eso NO es la confirmación: respóndele
lo que pregunte y, antes de llamar a `generate_shot`/`generate_episode`/`generate_episodes`, vuelve a
enseñarle el coste y espera a que esta vez sí confirme explícitamente. Las tools de generación
comprueban que el ÚLTIMO mensaje del usuario sea esa confirmación y rechazan la llamada si no lo es
(no vale un "sí" de varios turnos atrás).
