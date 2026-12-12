# DEDALO — Planteamiento: de estudio narrativo a estudio de series IA

> Documento vivo. Parte de la **auditoría del código real** (Fase 1 ya construida) y define
> hacia dónde va la plataforma. Lo complementa: [README.md](README.md), [DECISIONS.md](DECISIONS.md),
> [INFORME_MANANA.md](INFORME_MANANA.md), [spike/SPIKE.md](spike/SPIKE.md).

## 1. Auditoría: qué hay ya construido (es más de lo que parece)

| Capa | Estado | Dónde |
|---|---|---|
| **Director IA no-code** (Claude Opus 5.5 vía Bedrock, tool-calling, streaming SSE) | ✅ Verificado contra Claude real | `src/lib/director/` |
| **Modelo de dominio completo** (serie, personajes+biblia, localizaciones, variables, nodos, decisiones, planos, líneas de diálogo/narración, sesiones, generaciones) | ✅ Esquema cerrado | `db/migrations/0001_init.sql`, `src/lib/types.ts` |
| **Abstracción de datos** (Repo json/mysql, tablas `dedalo_*` en argo) | ✅ | `src/lib/repo/` |
| **Estudio de 3 paneles** (Director · grafo React Flow · inspector) + vistas de personajes, localizaciones, guion, diálogos, nodos, player, historial | ✅ Operativo | `src/components/studio/` |
| **Grafo interactivo** (escenas + decisiones + variables invisibles + inicio/finales) | ✅ Modelado y navegable | `dedalo_nodes`/`dedalo_choices`/`dedalo_variables` |
| **Planificación de planos + estimación de coste** | ✅ Planifica; ⏳ no genera | `plan_shots`, `estimate_production_cost` |
| **Catálogo de voces ElevenLabs (ES)** | ✅ | `src/lib/voices.ts` |
| **Spike de de-risk (Fase 0)** | ✅ Gate VERDE | `spike/SPIKE.md` |
| **Generación real de imagen/vídeo/audio** | ⏳ Hoy *stubs* que dejan constancia | `generate_character_base`, `generate_shot` |

**Conclusión:** el **AI Story Studio está ~70% hecho** y el esquema **ya anticipa producción y multi-proveedor**
(`dedalo_generations` guarda provider/model/workflow/intentos/coste/score/aprobado). Lo que falta es el
**AI Production Engine real** y enriquecer casting/storyboard.

Hallazgos del spike (ya respondidos con datos reales):
- **Consistencia de personaje: 5/5** (gpt-image-2 TextToImage→ImageToImage). Es el foso defensivo.
- **Coste/plano**: ~$0.64 Grok / ~$1.20 Veo por clip de 8s + $0.075/fotograma. Viable.
- **Moderación**: Veo (Vertex) bloquea ~70% de inputs de drama/romance; Grok no bloqueó ninguno.
  → **Abstracción de proveedor con fallback obligatoria desde el día 1.**

## 2. La visión (3 estudios) mapeada sobre lo que existe

| Estudio | Alcance | Estado | Hueco |
|---|---|---|---|
| **AI Story Studio** | Guiones, personajes, localizaciones, narrativa interactiva, diálogos | ✅ Casi completo | Falta **objetos/props** y **episodios** (hoy serie≈1 microdrama) |
| **AI Preproduction Studio** | Referencias visuales, casting, storyboards, planificación | 🟡 Parcial | **Casting enriquecido** (caras multi-ángulo, vestuario, voz+muestras emocionales) y **storyboard por plano** (generarlo) |
| **AI Production Engine** | Enrutar jobs por proveedor, recuperar vídeos, control de costes, **mergear clips→episodio** | 🔴 Bloque principal pendiente | Capa de **proveedores + colas + router + FFmpeg + presupuesto** |

Pilares tecnológicos (confrontados con el spike):

| Pilar | Propuesta | Realidad / recomendación |
|---|---|---|
| Guion y narrativa | Claude vía Vulcano | Hoy por **Bedrock** directo (`LlmProvider` ya abstraído). |
| Personajes/localizaciones | Claude vía Vulcano o ComfyUI, T2I→I2I, modelo seleccionable | ✅ Validado. Modelo seleccionable = `ImageProvider`. |
| Identidad vocal | ElevenLabs | Genera ES bien, pero **end-to-end por MCP bloqueado** → `AudioProvider` (API directa/fal.ai). |
| Producción de vídeo | Buzzy / ComfyUI | El spike usó Grok/Veo vía Vulcano. Buzzy = otro `VideoProvider`. Todos tras la misma interfaz. |
| Montaje y audio | FFmpeg | ✅ En el Production Engine (worker/sandbox). |

## 3. Arquitectura objetivo — los 3 estudios sobre una espina dorsal

```
            DIRECTOR IA (Claude) — guía por prompt las 3 fases
                          │ function-calling
   ┌──────────────┬───────┴────────┬──────────────────┐
AI STORY STUDIO  AI PREPRODUCTION  AI PRODUCTION ENGINE
 serie·episodios  casting (refs     Router de proveedores
 guion·diálogos   multi-ángulo,     colas·reintentos·fallback
 grafo+variables  voz, props)       presupuesto·scoring
 objetos·locs     storyboard/plano  FFmpeg merge→episodio
   └──────────────┴──── Repo (dedalo_*, argo/json) ────┘
                          │
   ImageProvider      VideoProvider        AudioProvider / LipSyncProvider
  (gpt-image-2,      (Grok, Veo, Buzzy,   (ElevenLabs, fal.ai,
   ComfyUI, fal)      ComfyUI)             Sync.so/LatentSync)
```

Principio: **todo proveedor detrás de una interfaz**, con **router** (capacidad/coste/fiabilidad),
**reintentos + fallback automático** y **registro en `dedalo_generations`**.

## 4. AI Production Engine (el bloque que falta)

1. **Interfaces de proveedor** con contrato común `submit(job)→jobId`, `poll(jobId)→{status,url,cost}`.
   Un adapter por proveedor: Buzzy, Vulcano(Grok/Veo), ComfyUI, fal.ai, ElevenLabs. **El patrón job+polling es
   idéntico en todos** (solo cambia el mapeo dentro del adaptador):
   - **Buzzy**: `submit`=`generate_image/video/audio`→`task_id`; `poll`=`get_task` hasta `TASK_STATE_SUCCEEDED`.
   - **Vulcano**: `submit`=`vulcano_run_model`→`async_job_id` (vídeo siempre asíncrono); `poll`=
     `vulcano_get_async_response` hasta `completed`.
   La tabla `dedalo_jobs` y `/api/jobs/tick` son **agnósticos de proveedor**.
2. **Cola asíncrona** (el vídeo tarda 1–3 min). **MVP (decidido): cola propia `dedalo_jobs` + endpoint
   `/api/jobs/tick`** que el estudio dispara cada ~3–5s mientras está abierto (submit de pendientes + poll
   `get_task` de en-curso + update en BD + emisión por el SSE ya existente). **Worker dedicado desplegado con TACO
   = Fase 2** (misma tabla y misma lógica; solo se mueve el "tick" del navegador a un proceso Node). El **merge NO
   se pide a Buzzy** (su `merge_videos` es síncrono y da timeout): se hace con **FFmpeg** como un job más. Nunca
   bloquear el HTTP.
3. **Router + presupuesto**: por capacidad, coste/segundo y fiabilidad histórica; tope por serie/episodio con
   **aprobación explícita** antes de gastar.
4. **Pipeline por plano**: `frame_prompt`→ImageProvider (ancla identidad desde ficha base)→VideoProvider
   ImageToVideo→(si `requires_lip_sync`) AudioProvider (ElevenLabs ES)+LipSyncProvider→clip.
5. **Montaje FFmpeg**: clips de un nodo→**escena**; escenas de una rama→**episodio/corte**; música+voz bajo diálogo.
6. **Audio/lip-sync desacoplado** (`AudioProvider`+`LipSyncProvider`): el lip-sync con nuestra voz ES no es
   viable solo por el MCP de Vulcano (ver spike); proveedor externo si hace falta.

## 5. Vista de producción y edición ("mesa de montaje")  ·  DECISIÓN FIJADA

**La edición se mantiene DENTRO DEL INSPECTOR DEL NODO que ya tiene DEDALO** (`src/components/studio/Inspector.tsx`),
**no** en una timeline horizontal global tipo Buzzy. Cada escena (nodo) abre en el inspector y muestra **sus planos
en una tira vertical**; cada plano es una tarjeta con sus controles de generación. Así la unidad de trabajo sigue
siendo la escena del grafo, coherente con el modelo narrativo.

Referencia de UI (captura de Buzzy aportada por el usuario): la barra de generación por clip expone
**modelo · modo de referencia · resolución · duración · ratio · velocidad · créditos · coste de la acción · Run this**.
DEDALO debe exponer lo equivalente **por plano**, dentro del inspector:

| Control (ref. Buzzy) | Qué es | Dónde va en DEDALO |
|---|---|---|
| Modelo (p.ej. MiniMax-H3) | Modelo de vídeo/imagen | `dedalo_shots.model` (override) + default de episodio; opciones del `VideoProvider` |
| Modo de referencia (p.ej. Omni Reference) | Cómo se adjuntan refs (identity-lock multi-imagen) | `dedalo_shots.reference_mode` + `reference_image_urls` (caras/props/localización) |
| Resolución (p.ej. 768p) | Resolución de salida | `dedalo_shots.resolution` (default por modelo, override por plano) |
| Duración (p.ej. 5s) | Duración del clip | Ya existe: `dedalo_shots.duration_seconds` |
| Ratio (p.ej. 9:16) | Relación de aspecto | Serie (`aspect_ratio`, 9:16 fijo en vertical) + override por plano |
| Velocidad (p.ej. 1x) | Velocidad de reproducción | `dedalo_shots.playback_speed` (nuevo, opcional) |
| Créditos + coste (549/7000 · ✦40) | Saldo + **coste de la acción** | `estimate_production_cost` por plano + presupuesto; **coste visible ANTES de generar** |
| +Ref | Adjuntar imagen de referencia | Ficha de personaje / localización / prop al plano |
| Run this | (Re)generar ese clip | **Rehacer**: encola generación → `dedalo_jobs`; historial en `dedalo_generations` |
| Clip · Upscale · Remove Audio · Capture · Analysis | Post-proceso | Capa de edición: trim/upscale/extraer fotograma/quitar audio → FFmpeg + providers |

**Modo de generación por plano (primera clase):** cada plano declara **cómo** se genera el clip, y el `VideoProvider`
traduce el modo a la llamada del motor. Es parte del **plan del clip** (lo decide el Shot Planner = `plan_shots`):

| Modo | Entrada | Uso típico |
|---|---|---|
| **T2V** (text-to-video) | solo prompt | paisajes/exteriores, planos sin personaje recurrente (poca identidad) |
| **I2V** (image-to-video) | fotograma inicial (ancla identidad) + prompt de movimiento | **por defecto** en microserie: primeros planos, reacciones |
| **R2V** (reference-to-video) | referencias de personaje/localización/objeto (+ audio opcional) + prompt; el modelo compone | conversaciones, continuidad; evita pre-generar el fotograma exacto |
| **First/Last Frame** | fotograma inicial + final + prompt | controlar cómo empieza y termina una acción; transiciones |

El `prompt` que se envía al motor **es el guion técnico del plano**: instrucciones + referencias adjuntas + (en
multiplano) la **secuencia cinematográfica** con timecodes y cortes. Multiplano = un solo clip largo (p. ej. 20s)
cuyo prompt describe varios sub-planos; alternativa a generar plano a plano (más control vs menos peticiones).

**Consecuencia de diseño clave — descriptor de capacidades:** cada modelo admite valores distintos
(MiniMax-H3: 480p/768p/2k, 4–30s, ratios incl. 9:16; Grok/Veo otros). Una generación con un valor ilegal falla
(comprobado en producción). Por tanto:
- Cada `VideoProvider`/`ImageProvider` **expone un descriptor de capacidades** (resoluciones, ratios, duraciones,
  modos de referencia, soporta lip-sync/audio nativo, coste/segundo) — equivalente al `list_model` de Buzzy.
- La UI **rellena y acota** los desplegables según el modelo elegido (no permite valores ilegales).
- El **coste se recalcula** al cambiar modelo/resolución/duración y se muestra antes de generar, descontando de un
  **presupuesto** con aprobación.

**Dos niveles de ajuste (fácil, no tedioso):**
1. **Defaults de episodio**: ratio 9:16 (fijo), modelo y resolución por defecto; se fijan una vez.
2. **Override por plano**: solo cuando un plano lo necesite (p.ej. 2k, o Grok→Veo para uno premium). Hereda del
   episodio salvo cambio explícito.

## 6. Modelo de datos: qué ampliar

- **`dedalo_props`** (objetos): hoy **no existe** (el cuaderno, el candil…). Igual que localizaciones.
- **`dedalo_character_refs`**: N imágenes por personaje (cara multi-ángulo, cuerpo/vestuario), con tipo y URL.
  Hoy solo `base_image_url`.
- **Voz enriquecida** (`dedalo_character_voices` o campos extra): `voice_id`, audios de referencia, acento/ritmo y
  **muestras por emoción** (neutra, tensa, susurro…). Hoy solo `voice_id`.
- **`dedalo_episodes`**: serie → episodios → grafo por episodio (para "mergear clips en el episodio").
- **Storyboard por plano**: ya existe `dedalo_shots.frame_image_url`; falta **generarlo** y mostrarlo por escena.
- **Campos de generación en `dedalo_shots`**: `generation_mode` ('t2v'|'i2v'|'r2v'|'first_last'), `model`,
  `resolution`, `reference_mode`, `reference_image_urls`, `reference_audio_urls`, `last_frame_url` (para
  first/last), `playback_speed` (ver §5). `frame_image_url` = fotograma inicial.
- **`dedalo_jobs`**: cola de generación (tipo, proveedor, payload, estado, intentos, coste, jobId externo);
  complementa `dedalo_generations` (histórico/scoring).
- **Interactividad avanzada**: condiciones en `dedalo_choices` sobre variables (mostrar opción si `var ≥ N`) y
  `dedalo_playthroughs` (analítica de rutas del espectador → clave para monetizar).
- **Decisión como evento puntual**: `dedalo_nodes.decision_prompt` + `decision_cue` (`'end'` | segundos). Ver §8.

## 7. Flujo de creación guiado por prompt (fases visibles)

1. **Idea** → premisa; el Director crea serie/episodio.
2. **Narrativa** → logline, sinopsis, tono; esqueleto del grafo (inicio, ramas, ≥2 finales), variables.
3. **Casting** → personajes+biblia, objetos, localizaciones; fichas base y refs multi-ángulo; voz (escuchable).
4. **Guion y diálogos** → `write_scene` + líneas narración/diálogo con voz y dirección interpretativa.
5. **Preproducción** → `plan_shots` + **storyboard** (fotograma por plano).
6. **Producción** → estimación → **aprobación** → Production Engine (fotogramas, clips, voz, lip-sync).
7. **Montaje** → FFmpeg ensambla escena y episodio por rama; música+voz.
8. **Publicación** → reproductor interactivo (desde `spike/index.html`) + analítica.

En cada escena (dentro del inspector): **storyboard + clip generado**, con **rehacer/modificar** (regenerar plano,
cambiar prompt, cambiar proveedor).

## 8. Narrativa interactiva (árbol de decisiones)

Ya modelada (nodos+decisiones+variables+inicio/finales). Añadir: **condiciones por variable** en las opciones,
efectos (campo `effect` ya existe), convergencia de ramas (contiene coste) y un **runtime** que evalúe variables y
registre la ruta del espectador.

### Decisiones como evento puntual con pausa (REGLA FIJADA)

Las opciones de ramificación **no son un overlay permanente**: aparecen en **un momento concreto** y la historia
**se congela** hasta que el espectador elige. Nunca salen al inicio ni la escena continúa mientras están visibles.

Modelo (limpio y uniforme para vídeo/cuento/audiolibro): **la decisión ocurre en el límite de un nodo**. La
escena-nodo **termina en el instante del freeze**; **no hay contenido narrativo después de las opciones** en ese
nodo — la continuación vive en los **nodos destino**. Una decisión a mitad de escena se modela **dividiendo la
escena en dos nodos** en ese punto (ej.: "Cocina-desayuno" → N1 hasta el freeze → opciones → N2A/N2B).

Reproductor: reproduce la escena → en el cue (por defecto, el final) **congela el último fotograma** (o mantiene la
ilustración / pausa el audio) y muestra el overlay de opciones → **pausa total** → al elegir, aplica `effect` sobre
variables y **salta al nodo destino**.

Esquema (ampliación mínima):
- `dedalo_nodes.decision_prompt` — pregunta mostrada al congelar (null = no es nodo de decisión).
- `dedalo_nodes.decision_cue` — `'end'` por defecto (MVP), o segundos (refinamiento: pausar a mitad de un clip
  largo sin dividir).
- Opciones = `dedalo_choices` salientes (label + effect + order). Un nodo de decisión **no** puede ser `is_ending`.

**Conocimiento para el Director al planificar escenas**: si una escena acaba en decisión, el nodo termina en el
freeze, sin guion/planos posteriores; prepara `decision_prompt` + las `choices`; para decisiones a mitad de escena,
parte la escena en dos nodos. Esto debe ir en la skill de cada tipo de contenido (§14).

## 9. Consistencia = foso defensivo

Mismo personaje y misma voz plano a plano, escena a escena, rama a rama:
- **Visual**: ficha base → ImageToImage por fotograma (validado 5/5) + `reference_mode` multi-imagen.
- **Vocal**: `voice_id` fijo + muestras por emoción (ElevenLabs); la voz controlada **sustituye** el audio del
  modelo de vídeo (que no respeta el guion ES — hallazgo del spike).
- **Narrativa**: biblia de personaje + variables de estado.

## 10. Competencia y posicionamiento

| Producto | Qué es | Dónde no llega (nuestro hueco) |
|---|---|---|
| **LTX Studio** | Estudio IA film (guion→storyboard→planos, consistencia) | Horizontal, lineal, no interactivo, no microdrama vertical |
| **Fable/Showrunner (SHOW-1)** | Episodios TV IA, algo interactivos | Cerrado/research; no herramienta de autor controlable |
| **Runway/Kling/Pika/Sora** | Modelos de vídeo + edición ligera | Son motores, no estudio de serie con BD/casting/grafo |
| **Invideo/Fliki/Reelmind** | Social/faceless | Sin narrativa ramificada ni consistencia de reparto |
| **Buzzy** | Pipeline multi-skill por MCP | Lineal; sin BD de serie interactiva ni casting persistente |
| **ReelShort/DramaBox** | Microdramas verticales (humanos) | Producción humana cara y lenta; no interactivo, no IA |
| **Eko/Late Shift/Bandersnatch** | Vídeo interactivo (humano) | Carísimo de producir; no IA, no escala |

**Tesis:** *"ReelShort × Bandersnatch, producido por un showrunner de IA."* Mercado del microdrama vertical ya probado
(cientos de M$); la IA recorta el coste ~100× y la interactividad dispara retención y monetización por decisión.
DEDALO es el único que junta: **vertical + interactivo + IA no-code + consistencia de reparto/voz + agnóstico de
proveedor + control de coste**.

## 11. Roadmap por fases

- **Fase 1 — Estudio narrativo** ✅ hecho.
- **Fase 2 — Production Engine**: proveedores + cola + router + presupuesto; ImageProvider (gpt-image-2) y
  VideoProvider (Grok principal, Veo premium con fallback, Buzzy alternativo); storyboard por plano; FFmpeg
  merge escena→episodio; **vista de producción en el inspector (§5)**. Objetivo: un episodio lineal de extremo a
  extremo con aprobación de gasto.
- **Fase 3 — Voz y lip-sync**: ElevenLabs ES vía `AudioProvider`, sustitución de audio, lip-sync desacoplado;
  casting enriquecido (refs multi-ángulo, emociones) + props + episodios.
- **Fase 4 — Interactivo y publicación**: runtime del reproductor, condiciones por variable, analítica de
  playthroughs, publicación y monetización.

## 12. Negocio

- **SaaS creadores/estudios**: suscripción + **créditos de generación** (markup sobre coste real; ya modelado).
- **Plataforma B2C** (el premio): catálogo propio de microdramas verticales interactivos; monetización por
  episodios/decisiones (unlock, pay-per-branch, suscripción).
- **B2B/marca**: campañas interactivas verticales (encaja con los portales existentes).

## 13. Proyectos y aislamiento (dashboard)

- **Todo el estudio trabaja sobre un proyecto.** El entidad raíz es el **proyecto** (hoy `dedalo_series`),
  con un campo `type` (ver §14) y `age_rating` (ver §15).
- **Dashboard "Mis creaciones"**: grid de proyectos del usuario (portada, título, tipo, estado, edad).
- **Aislamiento estricto**: ruta `/studio/[projectId]` que carga **solo** ese proyecto; el Director lo fija como
  activo y **nada de otro proyecto es visible**. Barato porque el repo **ya scopea todo por `series_id`**
  (`getGraph(seriesId)`); solo falta dashboard + routing + columnas nuevas.

## 14. Multiformato: skills de contenido

La **espina dorsal narrativa es compartida** (proyecto, personajes, localizaciones, grafo, variables, decisiones,
escenas, líneas). Lo que cambia por tipo es **qué produce cada escena** y **qué fases se activan**:

| Tipo (`type`) | Cada escena produce | Fases activas | Interactivo | Placeholder del chat (ejemplo) |
|---|---|---|---|---|
| **serie** (vídeo) | planos → fotogramas → clips → merge | todas | ✅ | "Help me create a short drama in the story of:" |
| **cuento** (ilustrado) | 1 ilustración + narración de voz + subtítulos | casting·guion·imagen·voz (sin vídeo) | ✅ | "Cuéntame el cuento ilustrado que quieres crear…" |
| **audiolibro** (solo audio) | narración + diálogos en audio | casting·guion·voz | ✅ (audio ramificado) | "Cuéntame la historia que quieres narrar…" |

El esquema actual **ya soporta los tres**: `dedalo_nodes.frame_image_url` (ilustración del cuento),
`dedalo_lines` (narración/diálogo con voz y audio), `dedalo_shots` (solo vídeo). El tipo de contenido es un
**perfil de capacidades** que enciende/apaga fases.

**Skills del Director (documentadas, componibles)** — mismo patrón que las skills de Claude Code / `load_workflow`
de Buzzy: cada tipo = un documento de skill que define objetivo, fases/stages, tools a llamar, qué produce una
escena, **placeholder del chat**, tono y guía de edad. El system prompt del Director = base de showrunner +
skill seleccionada. Extensible (cómic, curso…). El **chip de skill** se muestra en el chat (como "Drama Series" en
Buzzy) y determina el placeholder.

## 15. Clasificación por edad

- Campo `age_rating` en el proyecto (TODOS / 7+ / 12+ / 16+ / 18+).
- El Director **lo propone a partir del guion** (tool para fijarlo/actualizarlo).
- Usos: filtro del **catálogo B2C** y **enrutado a proveedores tolerantes** (el spike: Veo bloquea ~70% de
  drama/romance; edad + flags de contenido ayudan a elegir motor).

## 16. Director chat tipo Claude Code (streaming)

**El backend ya emite streaming**: el runner manda SSE con `delta · tool · options · patch · done`
(`src/lib/director/runner.ts`, `src/lib/director/events.ts`). Lo flojo es el **front**, que no lo renderiza como
chat vivo. No se rehace el backend; se construye el chat encima.

Debe mostrar en todo momento (nunca "silencio"):
- **Texto en streaming** (deltas) + bloque **"pensando/decisiones"** colapsable.
- **Actividad de herramientas** agrupada ("Trabajó 23s" → detalle de cada tool, p.ej. *Creando personaje Lucía…*).
- **Opciones inline** (ya existe `present_options`: *"Usar este clip / Rehacer"*, *"Merge"*).
- **Tarjetas de asset** (Ep01 Shot 3, Final Video) y **@-menciones** de elementos (personajes/localizaciones).
- **Chip de skill** + selector de modelo (Auto).

**Componentes — DECISIÓN FIJADA:** **`@assistant-ui/react` (OSS, MIT), self-host, con runtime externo**
(`ExternalStoreRuntime`/a medida) alimentado por nuestro **SSE propio** (`delta·tool·options·patch·done`) y
**persistencia en argo** (`dedalo_sessions`/`dedalo_messages`). Estilado con **shadcn** (ya en uso); **AI Elements**
(ai-sdk.dev) solo como referencia visual.
- **Sin coste**: NO usamos **Assistant Cloud** (el add-on de pago de hosting de hilos). Solo la librería gratis.
- Capacidades OSS aprovechadas: streaming, reasoning, tools, **approval** (encaja con la puerta de aprobación de
  gasto), branching, attachments, voice, generative UI.
- **No** migrar el backend al Vercel AI SDK solo por la UI; el runner se mantiene.
- Confirmar licencia/línea gratis en su repo al montar el spike (1 día) contra el SSE real.

## 17. Decisiones abiertas

1. **Prioridad Production Engine**: ¿vídeo (Grok end-to-end) o voz/diálogo (ElevenLabs) primero?
2. **Cola**: Trigger.dev vs cola propia en argo + worker.
3. **Proveedor de arranque**: Grok vía Vulcano (recomendado por el spike); ¿entra Buzzy como 2º `VideoProvider` ya?

### Decisiones ya tomadas
- **Cola MVP: `dedalo_jobs` + `/api/jobs/tick`** disparado por el estudio; worker dedicado (TACO) en Fase 2; merge con FFmpeg propio (§4).
- **Decisiones de ramificación = evento puntual con pausa, en el límite del nodo** (no overlay permanente); mid-escena = partir en dos nodos (§8).
- **Edición dentro del inspector del nodo** (no timeline horizontal global). Ver §5.
- **Proyecto = entidad raíz; estudio aislado por proyecto** (§13).
- **Multiformato por skills de contenido** (serie/cuento/audiolibro) sobre espina dorsal compartida (§14).
- **Clasificación por edad** por proyecto, propuesta por el Director (§15).
- **Chat del Director en streaming tipo Claude Code** sobre el SSE ya existente (§16).
- **`@assistant-ui/react` (OSS, gratis, self-host)** como UI del chat, runtime externo sobre nuestro SSE; **sin
  Assistant Cloud** (§16).
- Abstracción de proveedor con fallback desde el día 1 (spike).
- Motor de vídeo principal: Grok; Veo como premium con reintento/fallback.
