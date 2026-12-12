# DEDALO — Plan de Fase 2 (producción MVP, provider-agnóstico)

> Diseñado en Opus. **Implementación con subagentes Sonnet 5.5** (ver [[dedalo-modelo-por-fase]] en memoria):
> Opus planifica/revisa, Sonnet codifica. Build note: `AGENTS.md` exige leer `node_modules/next/dist/docs`
> antes de escribir código Next. Base: [PLANTEAMIENTO.md](PLANTEAMIENTO.md).

## Objetivo de la Fase 2
Pasar del estudio narrativo (Fase 1) a un estudio que **genera y monta de verdad**, con **Buzzy como primer
proveedor** (Vulcano 2º), cola propia, y las decisiones de producto ya acordadas (proyectos/tipos/edad, chat
assistant-ui, edición en el inspector, decisiones con pausa).

**Primer hito producible**: desde el estudio, generar **un plano de extremo a extremo con Buzzy** (fotograma → clip)
con coste visible y aprobación; luego montar un nodo con FFmpeg.

---

## E0 · Fundamentos de datos (migración 0002)
Archivos: `db/migrations/0002_fase2.sql`, `src/lib/types.ts`, `src/lib/repo/{types,json,mysql}.ts`.
- `dedalo_series`: + `type ENUM('serie','cuento','audiolibro') DEFAULT 'serie'`, + `age_rating VARCHAR(8)`.
- `dedalo_nodes`: + `decision_prompt TEXT NULL`, + `decision_cue VARCHAR(12) DEFAULT 'end'`.
- `dedalo_shots`: + `model`, `resolution`, `reference_mode`, `reference_image_urls JSON`, `playback_speed`.
- Nueva `dedalo_props` (objetos): igual forma que `dedalo_locations`.
- Nueva `dedalo_character_refs`: `id, character_id, kind('face'|'body'|'wardrobe'|'emotion'), url, note`.
- Nueva `dedalo_jobs`: `id, series_id, kind('image'|'video'|'audio'|'merge'), provider, model, payload JSON,
  ext_job_id, status('pending'|'running'|'done'|'failed'), attempts, cost_usd, result_url, error, node_id,
  shot_id, created_at, updated_at`.
- Actualizar interfaz `Repo` + los dos backends (json y mysql) para las nuevas entidades.
- ⚠️ El DDL en argo lo aplica el usuario (MCP con DDL bloqueado) — dejar el `.sql` listo.

## E1 · Proyectos, multiformato y skills del Director
Archivos: `src/app/page.tsx` (o `/studio`), nuevo dashboard, `src/app/studio/[projectId]/`, `src/lib/director/*`.
- **Dashboard "Mis creaciones"**: grid de proyectos (portada, título, tipo, estado, edad). Ruta de estudio por
  proyecto `/studio/[projectId]`; el Director fija ese proyecto activo; **aislamiento** (todo por `series_id`, ya lo hace el repo).
- **Tipo y edad**: `create_series`/`update_series` aceptan `type` y `age_rating`; tool `set_age_rating` que el
  Director propone desde el guion.
- **Skills de contenido** (nuevo `src/lib/director/skills/{serie,cuento,audiolibro}.md` + loader): system prompt
  componible = base showrunner + skill del `type`. Cada skill define fases activas, qué produce una escena,
  **placeholder del chat** y la **regla de decisiones con pausa** (§8 del planteamiento). Chip de skill en la UI.

## E2 · Chat del Director con assistant-ui (OSS)
Archivos: `src/components/studio/ChatPanel.tsx` (reescritura), dep `@assistant-ui/react`.
- Integrar `@assistant-ui/react` con **runtime externo** alimentado por el **SSE actual** (`delta·tool·options·
  patch·done`) — sin tocar `runner.ts`. **Sin Assistant Cloud.**
- Render: texto en streaming, **bloque de pensamiento/decisiones colapsable**, **actividad de tools agrupada**
  ("Trabajó Xs"), **opciones inline** (de `present_options`), **tarjetas de asset**, **@-menciones** de elementos,
  chip de skill, selector de proveedor/modelo.
- Spike de 1 día: validar que el runtime externo encaja con `tool`/`options`/`patch`.

## E3 · Abstracción de proveedores + cola (Buzzy 1º)
Archivos: `src/lib/providers/{types,buzzy,vulcano}.ts`, `src/app/api/jobs/tick/route.ts`, tools.
- **Interfaces** `VideoProvider`/`ImageProvider`/`AudioProvider`: `submit(job)→extId`, `poll(extId)→{status,url,cost}`,
  y **descriptor de capacidades** (modelos; por modelo: resoluciones/ratios/duraciones/modos de generación soportados/coste·s).
  El `job` de vídeo lleva un **`generation_mode`** (`t2v`|`i2v`|`r2v`|`first_last`) y el adapter lo mapea a la
  llamada real del motor (Buzzy/Vulcano) con las referencias correspondientes (imágenes/audio/first+last frame).
- **BuzzyProvider**: mapea `submit`→`generate_*`, `poll`→`get_task`; capacidades vía `list_model`.
  ✅ **Decisión cerrada**: el backend llama a Buzzy como **cliente MCP** (`@modelcontextprotocol/sdk`,
  transporte streamable HTTP contra `BUZZY_MCP_URL`), **no** API REST propia — coherente con el stack
  Claude SDK. Mismo enfoque futuro para Vulcano.
- **VulcanoProvider** (2º): `submit`→`vulcano_run_model`→`async_job_id`, `poll`→`vulcano_get_async_response`.
- **Cola MVP**: `dedalo_jobs` + `POST /api/jobs/tick` (lanza pendientes, pollea en-curso, guarda, emite SSE). El
  estudio llama al tick cada ~3–5s mientras está abierto. (Worker TACO = después.)
- **Conectar tools**: `generate_character_base` y `generate_shot` dejan de ser stubs y **encolan jobs**; respetan
  **presupuesto + aprobación** antes de gastar.

## E4 · Producción por plano, storyboard y montaje
Archivos: `src/components/studio/Inspector.tsx`, `NodeEditor.tsx`, job de merge.
- **Controles por plano en el inspector** (§5): proveedor·modelo·resolución·ratio·duración·velocidad, coste
  recalculado y **visible antes de generar**, refs (+Ref), botón **Rehacer**. Desplegables **acotados por el
  descriptor de capacidades** del modelo elegido.
- **Modos de generación por plano (del Shot Planner `plan_shots`)**: cada plano declara su `generation_mode` y lo
  que el motor necesita:
  - **T2V**: solo prompt (exteriores/paisajes).
  - **I2V** (por defecto): fotograma inicial (ancla identidad) + prompt de movimiento (primeros planos, reacciones).
  - **R2V**: referencias de personajes/localización/objeto (+ audio) + prompt; el modelo compone (conversaciones, continuidad).
  - **First/Last**: fotograma inicial + final + prompt (transiciones controladas).
  - **Multiplano**: un clip largo cuyo prompt lleva la **secuencia cinematográfica** (timecodes + cortes).
  El `plan_shots` elige el modo según el tipo de plano y rellena `generation_mode`, referencias y el guion técnico.
- **Pipeline por plano** (según modo): si hace falta fotograma (I2V/First-Last) → ImageProvider; luego VideoProvider
  con el modo correspondiente → guardar en `dedalo_shots`. **Storyboard** = fotograma por plano en el inspector.
- **Merge con FFmpeg** como job: planos de un nodo→escena; escenas de una rama→episodio; música+voz por debajo.
  ⚠️ **Decisión técnica abierta**: dónde corre FFmpeg (server-side propio vs sandbox). MVP sugerido: FFmpeg en el
  servidor de DEDALO.
- TTS/voz (ElevenLabs) y lip-sync → **Fase 3** (el modelo `dedalo_lines` ya está listo para ello).

## E5 · Reproductor interactivo con pausa de decisión
Archivos: `src/components/studio/PlayerView.tsx`, base `spike/index.html`.
- Runtime: reproduce la escena del nodo → en `decision_cue` (por defecto, el final) **congela** y muestra el
  overlay de opciones → **pausa total** → al elegir, aplica `effect` sobre variables y **salta al nodo destino**.
- Evalúa condiciones por variable para mostrar/ocultar opciones. Registra la ruta (base de analítica).

---

## Orden de hitos
1. **M1 — Fundamentos**: E0 + E1 (migración, tipos/repo, dashboard, tipo/edad, skills). Estudio aislado por proyecto y multiformato.
2. **M2 — Chat**: E2 (assistant-ui sobre el SSE). Gran salto de UX, independiente del resto.
3. **M3 — Producción**: E3 + controles de E4. **Hito clave**: generar un plano end-to-end con Buzzy desde el estudio, con coste y aprobación.
4. **M4 — Montaje + reproductor**: resto de E4 (merge FFmpeg) + E5 (player con pausa de decisión). Episodio navegable completo.

## Decisiones técnicas a cerrar al arrancar
- ~~Cómo llama el backend a **Buzzy**~~ → **cerrado: cliente MCP** (`@modelcontextprotocol/sdk`), no HTTP REST.
- Dónde corre **FFmpeg** (server propio vs sandbox).
- Formato del **descriptor de capacidades** común (normalizar `list_model` de Buzzy y `vulcano_get_model`).
- UX de **aprobación de presupuesto** (por episodio / por lote de generación).

## Cómo se ejecuta (modelos)
- **Plan y revisión**: Opus (esta sesión).
- **Implementación**: subagentes **Sonnet 5.5**, un brief autocontenido por tarea (E0…E5), con la nota de
  `AGENTS.md` (leer `node_modules/next/dist/docs`). Opus revisa cada entrega antes de integrar.
