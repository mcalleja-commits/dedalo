# DEDALO 🎬

Plataforma para crear **microdramas verticales (9:16) interactivos** generados con IA.
Un director de IA (Claude) convierte un prompt en serie, guion, personajes y un grafo
ramificado con varios finales. Fase 1 = estudio narrativo.

## Arrancar

```bash
npm install
npm run dev      # http://localhost:3000  (landing)  ·  /studio (estudio)
```

Con la configuración por defecto de `.env.local` el **Director usa Claude real (Bedrock)**
y los datos se guardan en un almacén JSON local (`.data/db.json`). No necesitas más.

### Datos de ejemplo
```bash
node scripts/seed.mjs    # siembra el microdrama "El contrato" en .data/db.json
```

## Configuración (`.env.local`)
- `DEDALO_LLM` = `bedrock` (real) | `anthropic` | `demo` (sin credenciales).
- `DEDALO_LLM_MODEL` = `us.anthropic.claude-opus-5-5` (perfil de inferencia Bedrock).
- `DEDALO_LLM_EFFORT` = `low|medium|high` (razonamiento del Director).
- `DEDALO_DATA` = `json` (local) | `mysql` (BD argo, tablas `dedalo_*`).

## Base de datos (producción)
Las tablas van en la BD **argo** con prefijo `dedalo_`. Esquema en
[`db/migrations/0001_init.sql`](db/migrations/0001_init.sql). Hay que aplicarlo en la argo
real (el MCP de esta sesión tiene el DDL bloqueado). Luego pon `DEDALO_DATA=mysql` y las
credenciales `DEDALO_DB_*`.

## Arquitectura
- **Director** (`src/lib/director/`): `llm.ts` (proveedor Bedrock/Anthropic/demo con streaming),
  `tools.ts` (todas las function-calling), `prompt.ts`, `runner.ts` (bucle agéntico + SSE).
- **Datos** (`src/lib/repo/`): interfaz `Repo` + backends `json` y `mysql`.
- **UI** (`src/app`, `src/components/studio`): estudio de 3 paneles (Director · grafo React Flow · inspector).

Ver [`DECISIONS.md`](DECISIONS.md) e [`INFORME_MANANA.md`](INFORME_MANANA.md).
