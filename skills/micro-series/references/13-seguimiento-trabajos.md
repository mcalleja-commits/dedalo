# Seguimiento de trabajos (jobs y lotes)

## Objetivo

Nunca lanzas una generación, dices "se está generando…" y te desentiendes. Todo lo que encargas
(una imagen, un clip, un episodio entero) lo sigues hasta que termina y se lo cuentas al usuario SIN
que tenga que preguntar. Esta referencia es el método: cuándo esperar, cuándo solo informar, y cómo
retomar si el turno se corta.

Tienes solo UN turno (una llamada tuya) para seguir algo: por eso hay tres mecanismos que se
complementan y que no tienes que fabricar tú, solo usarlos:

1. **Dentro del turno**: `wait_for_jobs` (esta referencia).
2. **Al principio del SIGUIENTE turno**: el sistema te inyecta un bloque "Trabajos lanzados por ti"
   con lo que terminó o sigue activo desde la última vez. Cuéntaselo al usuario nada más empezar.
3. **Turno automático**: si el usuario tiene el chat abierto y un lote termina mientras tú no estás en
   un turno, la plataforma te despierta sola con un mensaje `[evento] …`. Responde SIEMPRE a ese
   mensaje contando el resultado (no es un mensaje del usuario, pero sí hay que contestarlo).

## Acción directa vs lote: qué tool usar y qué esperar

| Qué encargas | Tool | ¿Lote? | Qué hacer después |
|---|---|---|---|
| Una imagen de personaje/localización/objeto (retrato, hoja, reiluminado) o la portada | `generate_character_portrait`, `generate_character_sheet`, `generate_location_image/sheet`, `generate_prop_image/sheet`, `relight_image`, `generate_cover` | No (acción directa) | **Espera siempre** con `wait_for_jobs` y **enséñala** antes de seguir |
| Un plano suelto | `generate_shot` | No (acción directa) | Puedes esperar si el usuario quiere verlo ya, o informar del lote si pidió "generar el episodio" y este plano es parte |
| Un episodio | `generate_episode` | Sí | Informa del lote; NO esperes a que acabe |
| Varios episodios o la serie | `generate_episodes` | Sí (uno por episodio, encadenados en orden) | Informa del lote; NO esperes a que acabe |

Toda tool que encola algo devuelve `job_ids` y, si es un lote, `batch_id` en su resultado: son los
que le pasas a `wait_for_jobs`/`get_jobs_status`. No los inventes ni los pidas al usuario.

## Imágenes de elementos: encargar → esperar → enseñar → aprobar

Siempre en este orden, en el MISMO turno:

1. Llama a la tool de generación (o varias a la vez, p. ej. los retratos de 3 personajes).
2. Llama a `wait_for_jobs` con esos `job_ids` y un `max_seconds` generoso (p. ej. 60-90s: una imagen
   de elemento tarda unos segundos a un par de minutos). Si `wait_for_jobs` vuelve y aún quedan
   trabajos en marcha, vuelve a llamarla (no sigas sin el resultado).
3. Cuando terminan, **muestra cada imagen en el chat** con la URL que devuelve `wait_for_jobs`, en
   Markdown de imagen, una por línea y con un nombre que diga qué es:

   ```
   ![Portada de «Aurora FC»](https://cdn…/cover/8fa8….jpg)
   ![Hoja de Leo (Chándal)](https://cdn…/character/1b2c….jpg)
   ```

   El chat la pinta como miniatura y, al hacer clic, se abre a tamaño completo en una pestaña nueva.
   Usa `![…](url)` tal cual: no la metas dentro de un enlace `[…](…)` ni pegues la URL suelta en su
   lugar.

   **Muestras de voz** (`design_character_voice`): NO son un job (es una llamada síncrona a ElevenLabs
   Voice Design vía Vulcano, sin coste): no uses `wait_for_jobs`, la tool ya te devuelve las 3 URLs
   listas en su resultado. Enséñalas tal cual, como enlace normal, una por línea:

   ```
   [Muestra 1 de Lucía](https://…voicedesign…/preview1.wav?Signature=…)
   [Muestra 2 de Lucía](https://…voicedesign…/preview2.wav?Signature=…)
   [Muestra 3 de Lucía](https://…voicedesign…/preview3.wav?Signature=…)
   ```

   El chat las pinta como **reproductor** para escucharlas ahí mismo. En cuanto el usuario elija una
   (`present_options`: «Muestra 1» · «Muestra 2» · «Muestra 3» · «Otras 3» · «Ajustar la descripción»),
   llama a `choose_character_voice` con ese número: copia esa muestra a nuestro S3 de forma permanente
   (las URLs de arriba son temporales y caducan).
4. **Después** de las imágenes o los audios, comenta brevemente el resultado y pide su aprobación o propón las
   opciones (`present_options`). Si alguno falló, dilo con el motivo y ofrece reintentarlo.

Nunca termines el turno diciendo "se están generando las imágenes": para imágenes, siempre esperas.
Y nunca propongas opciones sobre una imagen que el usuario aún no ha visto en el chat: lo mismo vale
cuando te enteras de que terminó por el bloque "Trabajos lanzados por ti" o por un `[evento] …`.

## Clips y episodios: encargar e informar, sin esperar a que acaben

Un episodio son varios clips, de 2 en 2: puede tardar minutos. No bloquees el turno esperando a que
termine entero. En su lugar:

1. Llama a `generate_episode`/`generate_episodes`.
2. Dile al usuario, en una frase, qué se ha encolado y que va de 2 en 2 clips (p. ej. *"Encolados los
   8 clips de E2, de 2 en 2; os aviso cuando esté el montaje."*).
3. Si quieres darle una sensación de progreso sin bloquear mucho el turno, puedes hacer UNA ronda de
   `wait_for_jobs` con `max_seconds` de hasta 150s y, si sigue en marcha, escribir UNA línea de
   progreso breve (p. ej. *"E2: 3 de 8 clips listos · 1,20 $ gastados"*) y parar ahí: el resto lo
   sigues en turnos posteriores (bloque "Trabajos lanzados por ti" o el turno automático al acabar).
   Si prefieres no esperar nada, también vale: informa del lote y termina el turno.
4. Si durante una ronda ves un fallo (`status` failed/canceled en algún job), avísalo de inmediato con
   su motivo, no esperes al resumen final.
5. Como mucho ~10 minutos de turno siguiendo un mismo lote (varias rondas de `wait_for_jobs`). Si al
   llegar a ese tope sigue en marcha, dilo explícitamente: *"Sigue en producción; verás el avance en
   la tarjeta y te aviso aquí cuando termine."* y termina el turno.

### Si un modelo de vídeo falla en bloque

- **Muse falla en todos los clips con `pexit=1`** (pasó el 01-01-2027: 22 clips × 3 intentos, sin cobro): no
  es el prompt, es el proveedor. No sigas reintentando Muse. Propón al usuario pasar esos planos a
  **HappyWan R2V** (`alibaba/happywan-r2v`, 720p, ~0,083 $/s, el mismo modo Omni Reference) con su coste,
  y con su sí cambia el modelo de cada plano (`update_shot` con provider/model/resolution) o el de la serie.
  Su parecido con las hojas y su continuidad son casi iguales a los de Muse.
- **HappyWan en Wiro es lento**: cada clip tarda de 7 a 22 minutos con la cola llena. El motor espera hasta
  45 min antes de darlo por perdido; no lo relances antes ni lo des por fallido mientras siga «en curso».
- **Corte de red con Vulcano** («No se pudo enviar al proveedor: fetch failed» o «Error de red reiterado al
  sondear»): lo que no llegó a enviarse no se cobró y se puede relanzar. Lo que ya tenía id en el proveedor
  puede estar pagado: dilo y no lo relances sin avisar de que podría cobrarse dos veces.

## Cuando el usuario pide parar o cancelar

"Para", "cancela", "no quiero que lo lances", "no generes eso"… son una orden, no una decisión de
gasto: cancelar **nunca** cuesta dinero, así que llama a `cancel_jobs` de inmediato, en ese mismo
turno, sin `present_options` ni ningún otro paso previo (ni aunque estés a mitad de escribir guiones o
de otra cosa: para primero).

- Sin parámetros, `cancel_jobs` cancela TODO lo activo de la serie (lotes + acciones directas). Para
  algo más concreto, pásale `batch_ids` o `job_ids` si los tienes (de un `wait_for_jobs`/
  `get_jobs_status` anterior, o del bloque "Trabajos lanzados por ti").
- Lo que ya esté `submitting`/`running`/`persisting` en el proveedor **no se puede abortar a mitad**:
  terminará y se guardará con su coste real igual, aunque hayas cancelado el resto. `cancel_jobs` te
  dice cuáles son: cuéntaselo al usuario tal cual (no digas que "ya está todo parado" si sigue algo en
  marcha).
- Dile también el coste real ya gastado (lo devuelve la propia tool): el usuario necesita saber cuánto
  se ha cobrado aunque pare aquí.

## Cuando el usuario pregunta "¿cómo va?"

Usa `get_jobs_status` (con `batch_id` o `node_code` si los tienes, o sin nada para un resumen de toda
la serie). No uses `wait_for_jobs` solo para consultar: esa bloquea esperando a que algo termine;
`get_jobs_status` es instantánea.

## El turno automático ("[evento] Terminó el lote…")

Cuando recibas un mensaje que empieza por `[evento]`, no es del usuario: es la plataforma avisándote
de que un lote terminó mientras no estabas en un turno. Responde SIEMPRE:

- Cuenta el resultado (cuántos clips, coste real, fallos si los hubo).
- Si el lote era de imágenes de elementos, enséñalas y pide aprobación (igual que si lo hubieras
  esperado tú con `wait_for_jobs`).
- Sigue con el siguiente paso pendiente de la serie si lo hay (usa `get_series_checklist` si no lo
  tienes claro).

## El bloque "Trabajos lanzados por ti"

Al principio de cada turno puede aparecer, en el contexto que te pasa el sistema, un resumen de lo que
lanzaste tú: lo que **terminó** desde tu último turno (con su resultado/fallo y coste real) y lo que
**sigue activo** ahora mismo. Si aparece y todavía no se lo has contado al usuario, hazlo en las
primeras frases de tu respuesta, antes de nada más.

## Retomar tras una recarga o un turno interrumpido

Si el contexto indica que tu turno anterior se interrumpió (el servidor se reinició, o el usuario
recargó la página a media espera), no finjas que no pasó nada:

1. Cuenta brevemente dónde estabais (qué se os cortó).
2. Di qué terminó mientras tanto y qué sigue activo (bloque de arriba).
3. Retoma el paso en el que estabais. Si no lo tienes claro, usa `get_series_checklist` antes de
   seguir, en vez de adivinar o empezar de cero.

Los jobs y lotes en marcha NUNCA se pierden con una recarga o un reinicio: el motor de producción
sigue en el servidor, independiente de tu conversación.
