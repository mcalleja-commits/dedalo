# DEDALO — Decisiones tomadas en el build nocturno (2026-12-08, sesión autónoma)

El usuario se fue a dormir y pidió dejar la **Fase 1 completa** construida sin interrupciones.
Estas son las decisiones por defecto que tomé para no bloquear. Todas son reversibles.

## Arquitectura
- **App Next.js nueva y limpia** (no `next_template`), misma pila: Next 16 + React 19 +
  Tailwind v4 + shadcn-style. Elegido por el usuario.
- **LLM Director**: Claude **Opus 5.5** vía abstracción `LlmProvider`. Backends:
  `bedrock` (por defecto en prod, `eu.anthropic.claude-opus-5-5`, como Trazzo), `anthropic`
  (clave directa) y `demo` (sin credenciales, respuestas scriptadas) — **demo es el default
  en local** para que arranque sin claves.
- **Tool-calling**: tool runner del SDK + Zod + `strict`, `tool_choice: auto` (Opus 5.5
  rechaza el forzado). Todas las tools del Director implementadas (ver `src/lib/director/tools.ts`).
- **Datos**: abstracción `Repo`. Backends: `mysql` (argo, tablas `dedalo_*`) y `json`
  (almacén local en `.data/`, **default en local**). Elegido con `DEDALO_DATA`.
- **Streaming**: el endpoint `/api/director` emite SSE (eventos `delta`, `tool`, `options`,
  `patch`, `done`) — mismo espíritu que `turno_sdk.py` de Trazzo.

## Por qué modo demo/offline por defecto
No tengo credenciales de Claude ni acceso de escritura a la `argo` real (lo que veo es la
réplica BI de solo lectura, sin grant de DDL). Para que el usuario **vea el producto
funcionando al despertar**, el default arranca con almacén JSON + Director demo y datos
sembrados ("El contrato", el microdrama del spike).

## Pendiente de la intervención del usuario (Fase 1)
1. Aplicar `db/migrations/0001_init.sql` en la `argo` real (dev).
2. Poner credenciales en `.env.local` y cambiar `DEDALO_LLM=bedrock` / `DEDALO_DATA=mysql`.
3. Autorizar (o no) gasto de generación real para la Fase 2.

---

# Fase 2 — MVP de producción (2026-12-09, Opus + subagentes Sonnet)

**Modelo de trabajo**: Opus diseña/revisa; subagentes **Sonnet** implementan, un brief
autocontenido por épico, con la regla de `AGENTS.md` (leer `node_modules/next/dist/docs`
antes de código Next). Opus revisa cada entrega y corrige antes de integrar.

**Entregado y verificado** (`tsc` 0 + `npm run build` OK):
- **E0** datos — migración `0002_fase2.sql`: `type`/`age_rating` en series; `decision_prompt`/
  `decision_cue` en nodes; shots mode-aware (`generation_mode`, `last_frame_url`,
  `reference_audio_urls`, `model`, `resolution`, `reference_*`); tablas `props`,
  `character_refs`, `dedalo_jobs` + tipos + repo json/mysql.
- **E1** proyectos/skills — dashboard "Mis creaciones", `/studio/[projectId]` aislado por
  `series_id`, `/studio/new?type=`, tipos serie/cuento/audiolibro, `set_age_rating`, system
  prompt componible (base + skill del tipo), chip + placeholder por skill.
- **E2** chat del Director en **streaming propio** (SSE: delta/thinking/tool/options/patch/
  cost/done). Sin `assistant-ui` ni Assistant Cloud: el usuario no quiere pagar nada.
- **E3** proveedores (`Video/Image/AudioProvider` + descriptor de capacidades con modos) +
  cola `dedalo_jobs` + `POST /api/jobs/tick`. Buzzy 1º / Vulcano 2º.
- **E4** producción por plano **en el inspector** (`ShotEditor`), storyboard, polling
  `useJobsPolling`, merge **FFmpeg server-side** (`src/lib/merge.ts`).
- **E5** reproductor `PlayerView` con **pausa de decisión** (opciones solo en el `decision_cue`,
  congela hasta elegir; aplica `effect` sobre variables y salta de nodo).

**Decisiones nuevas de Fase 2**:
- **Buzzy vía cliente MCP** (`@modelcontextprotocol/sdk`), **no** API HTTP REST — coherencia
  con el stack (ya usamos el Claude SDK). Mismo enfoque futuro para Vulcano.
- **Modos de generación** de primera clase por plano: `t2v`/`i2v`/`r2v`/`first_last`.
- **Edición dentro del inspector del nodo** (no timeline horizontal).
- **Decisiones = evento de pausa** en el `decision_cue`, no overlay permanente.
- **Cola propia** (`dedalo_jobs` + tick por polling del cliente); worker = Fase 2 futura.
- **MockProvider** por defecto sin credenciales → el flujo completo funciona en local sin gasto.

**Pendiente del usuario (Fase 2)**: aplicar `0002_fase2.sql` en argo; credenciales
`BUZZY_MCP_URL`/`BUZZY_TOKEN` (+ Vulcano); autorizar gasto (tope `DEDALO_BUDGET_CAP_USD`);
`ffmpeg` disponible en el servidor para el merge.

*(Los informes de progreso `INFORME_MANANA.md` e `INFORME_E1.md` se refundieron aquí y se
eliminaron; el detalle vive en el código y en `PLAN_FASE2.md`.)*

---

# Fase 2 — Addendum (2026-12-09): login, proveedores reales y trazabilidad

Tras el MVP E0–E5, añadido y verificado (`tsc` 0 + `npm run build` OK):

- **Login corporativo (corpauth)**, patrón de Trazzo (`puerta.php`): usuarios internos entran
  con su cuenta corporativa. `src/proxy.ts` (⚠️ Next 16 usa **`proxy.ts`**, no `middleware.ts`),
  `/api/auth/{entrar,callback,yo,salir}`, sesión propia JWT (jose, cookie `dedalo_sesion`),
  políticas `abierto`/`propio`/`corpauth` (**fail-closed**; sin config = puerta apagada en dev).
- **Buzzy = OAuth MCP** (no Bearer): cliente propio `@modelcontextprotocol/sdk` con DCR+PKCE+
  refresh; token server-side en el repo (tabla `dedalo_provider_auth`, migración `0003`); botón
  "Conectar Buzzy" en `/settings` + `/api/providers/buzzy/{auth,callback,status,disconnect}`.
- **Vulcano = HTTP interno** (patrón `_vulcano` de Trazzo), **sin token** (confianza de red):
  `DEDALO_VULCANO_URL` activa el proveedor; imagen síncrona (`result.content`), vídeo async
  (`async_job_struct.id` → `tool/get_async_response`). Corrige la decisión previa de "todo MCP":
  Buzzy sí es MCP (OAuth), Vulcano es HTTP interno.
- **Trazabilidad/auditoría**: migración `0004_audit.sql` (`created_by`/`updated_by` + tabla
  `dedalo_audit`), `AsyncLocalStorage` (actor por request), sellado en ambos backends y enganche
  en `/api/edit` **y** `/api/director` (toda escritura, manual o del Director, queda atribuida).

**Pendiente del usuario (corregido)**: aplicar `0001`+`0002`+`0003`+`0004` en argo (sin grant
`ddl`); conectar Buzzy (OAuth) y/o definir `DEDALO_VULCANO_URL` para salir de Mock; autorizar
gasto (`DEDALO_BUDGET_CAP_USD`); `ffmpeg` en el servidor. Al desplegar: ticket a Sistemas para
dar de alta "DEDALO" en corpauth (+ URL de retorno) y poner `DEDALO_SESSION_SECRET` / `DEDALO_ACCESO`.
