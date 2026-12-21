# Implementación de la skill `micro-series`

Especificación técnica para pasar del prompt monolítico actual (`src/lib/director/prompt.ts`) a la skill
`skills/micro-series/`. El **conocimiento** ya está escrito en `skills/micro-series/`; este documento
describe el **código** que hace falta para que las tools, el modelo de datos y el pipeline cumplan lo que
la skill promete.

La fuente de verdad de las tools es `skills/micro-series/references/tools.md`.

## Reglas para quien implemente

- **Prohibido lanzar generaciones reales** (imagen, vídeo, audio, visión) contra Vulcano, Buzzy o
  cualquier proveedor: cuestan dinero real y quedan auditadas. Implementa las llamadas, pero no las
  ejecutes. Para probar, usa funciones puras, mocks o scripts que no llamen al proveedor.
- **No modifiques las series existentes** de `.data/db.json`. Para probar tools, crea una serie de
  prueba y bórrala al terminar. Hay copia de seguridad en `.data/db.backup-2026-12-13-pre-skill.json`.
- No subas nada a S3 durante las pruebas.
- Compatibilidad: todos los campos nuevos son **opcionales**. Las series existentes deben seguir
  cargando, reproduciéndose y exportándose igual.
- Antes de terminar: `npx tsc --noEmit -p tsconfig.json` sin errores.
- No hagas commits.

## 1. Modelo de datos

En `src/lib/types.ts`, en los dos repositorios (`src/lib/repo/json.ts`, `src/lib/repo/mysql.ts`), en la
interfaz del repositorio (`src/lib/repo/types.ts`) y en una migración nueva `db/migrations/0005_skill_micro_series.sql`
(para la fase 2, con la base de datos real). En MySQL, los objetos y arrays nuevos van en columnas JSON.

### Series

```ts
skill?: string | null;                       // "micro-series"
// Guion base (paso 1)
protagonist?: string | null;
protagonist_desire?: string | null;
secret?: string | null;
clues?: string[] | null;
truth?: string | null;
era?: string | null;
// Estilo visual estructurado (paso 2). `visual_style` (texto) se mantiene: es la versión compilada
// que ya usa el pipeline; set_visual_style rellena ambos.
visual_style_spec?: VisualStyleSpec | null;
// Plan de episodios (paso 6)
episode_count?: number | null;
episode_duration_seconds?: number | null;
// Ajustes de producción (paso 7)
production_settings?: ProductionSettings | null;
// Estado del asistente
wizard?: WizardState | null;
```

```ts
export interface VisualStyleSpec {
  style_id?: string | null;          // id del catálogo, si se eligió de ahí
  source_image_url?: string | null;  // imagen analizada
  medium: string;
  palette: string;
  light: string;
  texture: string;
  references: string;
  identity: string;
  era_world?: string | null;
  avoid?: string | null;
}

export interface ModelLimits {
  min_duration_seconds: number;
  max_duration_seconds: number;
  resolutions: string[];
  aspect_ratios: string[];
  native_audio: boolean;
  cost_per_second?: number | null;
}

export interface ProductionSettings {
  provider: string;
  model: string;
  model_limits?: ModelLimits | null;
  resolution: string;
  aspect_ratio: string;              // se sincroniza también con Series.aspect_ratio
  soundtrack: { enabled: boolean; description?: string | null };
}

export type WizardStepId =
  | "idea" | "visual_style" | "characters" | "locations" | "props" | "episodes" | "production" | "cover";
export type WizardStepStatus = "pending" | "in_progress" | "completed" | "skipped";
export interface WizardState {
  steps: Partial<Record<WizardStepId, WizardStepStatus>>;
}
```

### Character

```ts
personality?: string | null;
face?: string | null;
hair?: string | null;
build?: string | null;
wardrobe?: string | null;
distinctive_trait?: string | null;
voice_description?: string | null;
locked_prompt?: string | null;     // prompt bloqueado (inglés, un párrafo)
portrait_url?: string | null;      // imagen maestra
sheet_url?: string | null;         // hoja de referencia. Al guardarla, copiar también a base_image_url (compatibilidad)
wardrobe_variants?: { name: string; wardrobe: string; sheet_url?: string | null }[] | null;
```

### SeriesLocation

```ts
kind?: "interior" | "exterior" | null;
era_state?: string | null;
default_light?: string | null;
atmosphere?: string | null;
fixed_elements?: string | null;
locked_prompt?: string | null;
sheet_url?: string | null;         // image_url sigue siendo la imagen maestra
```

### Prop

```ts
plot_role?: string | null;
shape_size?: string | null;
materials?: string | null;
distinctive_trait?: string | null;
state?: string | null;
locked_prompt?: string | null;
sheet_url?: string | null;         // image_url sigue siendo la imagen maestra
```

### StoryNode

```ts
cliffhanger?: string | null;
```

### Shot

```ts
prop_ids?: string[] | null;
music_override?: string | null;    // null = usa el ajuste de la serie; "none" = sin música; otro texto = música personalizada
```

`transition` ya existe (`"continue" | "cut"`) y `last_frame_url` también. **Cambia el valor por defecto**
de `transition`: los clips nuevos sin transición explícita se tratan como `"cut"` (componer fotograma),
salvo que `plan_shots` diga `"continue"`. Los clips existentes no se tocan.

### Repositorio

- Métodos que falten para las tools nuevas: `deleteCharacter`, `deleteLocation`, `updateProp`,
  `deleteProp`, `deleteNode` (con sus choices), `updateChoice`, `deleteChoice`, `createLine`,
  `deleteLinesOfShot` y los que hagan falta.
- `getGraph` debe devolver también los `props`.

## 2. Carga de la skill

Nuevo `src/lib/skills/loader.ts`:

```ts
export interface SkillManifest { /* forma de skills/micro-series/manifest.json */ }
export async function loadSkill(skillId: string): Promise<{ manifest: SkillManifest; skillMd: string }>;
export async function readSkillReference(skillId: string, relPath: string): Promise<string>;
// relPath relativo a skills/<id>/; rechaza rutas fuera de esa carpeta (path traversal).
export function skillIdForSeries(series: { skill?: string | null; type?: string | null } | null | undefined): string | null;
// "micro-series" si series.skill === "micro-series" o series.type === "serie" (o no hay serie todavía).
```

Lee de `skills/` en la raíz del repo (con caché en memoria). Sin dependencias nuevas para el frontmatter
YAML: basta con quitar el bloque `---…---` del principio.

En `src/lib/director/runner.ts`, el system prompt pasa a ser:

```
núcleo (src/lib/director/core.ts)
+ SKILL.md de la skill activa (sin frontmatter)
+ datos de la serie activa (seriesFactsBlock ampliado: guion base, estilo, ajustes, estado del asistente)
```

- `src/lib/director/core.ts`: identidad, alcance, consentimiento de gasto, estilo de respuesta. Sale de
  `prompt.ts` (líneas 1-25, 128-137 y 144-146). **Corrige la contradicción de la línea 132**: debe
  decir que generar imágenes **no** se hace sin permiso.
- `prompt.ts` deja de usarse para `serie`; el resto de su contenido ya está migrado a la skill.
  Mantén el fichero para los tipos `cuento` y `audiolibro`, que siguen con el sistema anterior hasta
  tener su propia skill.
- Si el manifest de la skill trae `tools`, el runner solo expone esas tools al modelo.

## 3. Tools

En `src/lib/director/tools.ts` (o partido en `src/lib/director/tools/*.ts` si crece demasiado). Contrato
de cada tool en `skills/micro-series/references/tools.md`. Notas de implementación:

- **Alias**: `add_node` → `create_episode`, `update_node` → `update_episode`,
  `get_production_checklist` → `get_series_checklist`. Mantén los nombres antiguos registrados un
  tiempo para no romper conversaciones guardadas, pero el manifest solo expone los nuevos.
- **`read_skill_reference`**: `{ file: string }` → contenido del archivo, usando `readSkillReference`.
- **`get_series_checklist`**: estado del asistente + lo que falta por fase (elementos sin
  `sheet_url`, episodios sin `continuity`/`location_id`/`cliffhanger`, clips sin vídeo, clips `stale`,
  cadenas de más de 4, localizaciones no asignadas…).
- **`get_visual_styles`**: lee un catálogo en `skills/micro-series/assets/visual-styles.json`
  (`id`, `name`, `image_url`, `medium`, `description`). Crea el archivo con cuatro entradas de partida
  (Real Theft Auto, AI Theft Auto, Theatrical Cinematic, Modern Micro-Drama) e `image_url: null`
  pendiente de rellenar.
- **`analyze_visual_style`**: `{ image_url, tone }`. Usa el prompt exacto de
  `references/02-estilo-visual.md` y pide la respuesta en JSON con los campos de `VisualStyleSpec`.
  Si el LLM del Director (`src/lib/director/llm.ts`) admite imágenes, úsalo; si no, un modelo
  ImageToText de Vulcano. **No lo ejecutes en pruebas.**
- **`set_visual_style`**: guarda `visual_style_spec` y compila `visual_style` (texto) con todos los
  campos, para que el pipeline actual lo siga usando.
- **Generación de elementos** (`generate_character_portrait`, `generate_character_sheet`,
  `generate_location_image`, `generate_location_sheet`, `generate_prop_image`, `generate_prop_sheet`):
  encolan un job `image` con Nano Banana (`FRAME_IMAGE_MODEL` de `production.ts`: Wiro,
  `google/nano-banana-3`, 2K). Maestra = TextToImage con el `locked_prompt`. Hoja = ImageToImage con la
  maestra como `frame_image_url` y el prompt de hoja de la referencia correspondiente (cópialos como
  constantes). El payload del job lleva el destino (`character_id` + `target: "portrait" | "sheet"`,
  etc.) para que el tick guarde el resultado en el campo correcto. Respetan `DEDALO_BUDGET_CAP_USD` si está definida (sin tope por defecto).
  `generate_character_base` y `generate_location_base` quedan como alias antiguos.
- **`plan_shots`**: añade `props` (nombres → `prop_ids`), `lines` (por clip: `kind`, `character`,
  `text`; crea `DialogueLine` con `shot_id`) y `music_override`. Valida y devuelve avisos (no errores):
  duración fuera de `model_limits`, cadenas de `continue` de más de 4, `continue` en el primer clip,
  suma de duraciones fuera de `episode_duration_seconds` ±15 %.
- **`update_shot`**: cambia campos de un clip; si cambia algo que afecta a la imagen, marca
  `clip_stale` en el clip y en el siguiente encadenado.
- **`generate_episode`**: encola los clips en orden. El primer clip de cada cadena se encola normal
  (fotograma compuesto + vídeo). Los clips `continue` se encolan con
  `payload.depends_on_shot_id = <clip anterior>` y **sin** job de fotograma: su fotograma inicial será
  el último fotograma del anterior (lo resuelve el tick, ver §4). Encola el `merge` del episodio como hoy.
- **`list_video_models`**: a partir de las capabilities de proveedores (`/api/providers/capabilities`
  o la función que lo sirve) devuelve `ModelLimits` por modelo.
- **`set_production_settings`**: guarda `production_settings` (y `Series.aspect_ratio`).
- **`estimate_production_cost`**: los clips `continue` no suman coste de fotograma.
- **`generate_cover`**: acepta `concept` (texto) y adjunta los `sheet_url` de los personajes que
  aparecen. **`set_cover`** guarda la URL aprobada en `cover_url`.
- **`export_share`**: llama a la misma lógica que `POST /api/series/[id]/export` (extrae una función
  compartida en lugar de duplicarla).
- Tools de tráiler (`plan_trailer`, `trim_clip`, `generate_trailer_shot`, `add_title_card`,
  `merge_trailer`): **fuera de esta fase**.

## 4. Pipeline de generación

En `src/lib/production.ts`, `src/lib/continuity.ts`, `src/app/api/jobs/tick/route.ts` y un fichero
nuevo `src/lib/frames.ts`.

1. **Extraer el último fotograma** (`src/lib/frames.ts`): cuando un job de vídeo termina, extrae el
   último fotograma del clip con ffmpeg (`-sseof -0.1 … -frames:v 1`), súbelo con `putPublicObject`
   (o al almacenamiento local si no hay S3) y guárdalo en `shot.last_frame_url`. Después llama a
   `applyContinuity`, que ya fija ese fotograma como `frame_image_url` del clip siguiente con
   `transition: "continue"`. Si ffmpeg falla, registra el error y no rompas el job.
2. **Dependencias en el tick**: un job con `payload.depends_on_shot_id` no se envía al proveedor hasta
   que ese clip tenga `last_frame_url`. Entonces se envía como ImageToVideo con ese fotograma inicial. Si
   el clip del que depende falla, este job falla con un error claro.
3. **Resultado de los jobs de elementos**: guarda la URL en el campo indicado por el payload
   (`portrait_url`, `sheet_url` + `base_image_url`, `image_url`, etc.).
4. **Compilación del prompt de vídeo** (`buildShotJobData`):
   - Si `camera_motion` existe y la descripción no empieza por el movimiento, anteponlo.
   - En clips `continue`, añade al principio: *"Start by holding the exact pose and framing of the input
     frame for one second, with a static camera, then continue the action."*
   - Banda sonora: según `music_override` o, si es null, `production_settings.soundtrack`. Activada →
     *"Background music: soft instrumental score (<descripción o tono de la serie>), mixed low under the
     dialogue, never covering speech."*; desactivada o `"none"` → *"No background music."*
   - Usa `model`, `resolution` y `aspect_ratio` de `production_settings` cuando el clip no los fije.
   - Recorta `duration_seconds` a `model_limits` si existen.
5. **Fotograma compuesto**: incluye los `sheet_url` de los objetos (`prop_ids`) en las referencias y
   prefiere `sheet_url` sobre `base_image_url`/`image_url` cuando exista. Máximo 2 objetos por clip.
6. Corrige `VulcanoVideoProvider.capabilities()`: no supongas la duración máxima; documenta de dónde
   sale (xAI indica hasta 15 s en Grok Imagine Video 1.5; Vulcano acepta `duration_seconds` 1-30).
   Si no hay forma de consultarlo en tiempo de ejecución, déjalo configurable por entorno con 10 s por
   defecto y un comentario.

## 5. Contratos entre piezas (fijados; no cambiar sin coordinar)

- **Protocolo SSE del Director**: `src/lib/director/events.ts` (v2). Lo implementan el runner (emite) y el
  chat (consume). Las tools solo emiten `patch` y `options`.
- **Cargador de skills**: `src/lib/skills/loader.ts` (`loadSkill`, `readSkillReference`,
  `skillIdForSeries`). Ya existe.
- **Jobs de imagen de elementos**: `payload.target = { entity: "character" | "location" | "prop", id: string,
  field: "portrait_url" | "sheet_url" | "image_url" }`. Al terminar, el tick guarda la URL en ese campo; si
  `entity: "character"` y `field: "sheet_url"`, copia también a `base_image_url`. Modelo:
  `vulcano_provider: "wiroai"`, `model: "wiroai_dynamic"`, `router_model: "google/nano-banana-3"`,
  `resolution: "2K"`. Hoja = `frame_image_url` con la imagen maestra (ImageToImage).
  Los payloads antiguos (`character_id` + `ref_kind`, `location_id`, `cover_series_id`) siguen funcionando.
- **Clips encadenados**: el job de vídeo de un clip `continue` se crea **sin** job de fotograma, con
  `payload.depends_on_shot_id = <id del clip anterior>` y `frame_image_url: null`. El tick no lo envía hasta
  que el clip anterior tenga `last_frame_url`; entonces fija `frame_image_url = last_frame_url` (en el shot
  y en el payload) y lo envía como ImageToVideo. Si el clip anterior falla, este job falla.
- **Etiquetas de pasos**: `src/lib/director/step-labels.ts` traduce nombre de tool + argumentos a una
  etiqueta humana en español (provisional, en curso y final). Toda tool nueva necesita su etiqueta ahí.

## Fuera de esta fase

- Tools del tráiler.
- MCP de Dedalo (exponer tools y skills a agentes externos).
- Base de datos real (MySQL) en producción: la migración `0005` se deja escrita, sin aplicar.
- UI del asistente (pasos visibles en el estudio) y del catálogo de estilos.

## Estado de implementación

La skill `micro-series` quedó asentada: se retiró todo lo que quedaba del Director anterior (prompt
monolítico por tipo de proyecto, cuento/audiolibro sin skill propia) y los andamios de transición que
ya no hacían falta.

- **Único tipo de proyecto**: `cuento` y `audiolibro` nunca tuvieron skill propia y se retiraron del
  producto. `SeriesType` (`src/lib/types.ts`) solo admite `"serie"`; la columna `type` de la BD se
  conserva (evita una migración) pero siempre vale `"serie"`. `create_series`/`update_series` ya no
  reciben `type`: toda serie nueva se crea con `skill: "micro-series"`.
- **Skill siempre `micro-series`**: `skillIdForSeries` (`src/lib/skills/loader.ts`) ya no mira el tipo
  de proyecto, solo `series.skill` (con fallback a `"micro-series"`). `runner.ts` ya no tiene el
  prompt/skills anterior (`prompt.ts`, `director/skills/*`, ambos retirados): si `loadSkill` falla,
  lanza y el runner lo convierte en un evento `error` para el usuario, sin fallback.
- **Alias retirados**: `add_node`/`update_node`/`get_production_checklist` (renombradas puras) y
  `generate_character_base`/`generate_location_base` (con lógica propia, en `tool-groups/legacy.ts`)
  se eliminaron. `TOOLS_BY_NAME` es ahora exactamente las tools canónicas; no quedan conversaciones
  guardadas que dependieran de los nombres antiguos (la BD se vacía aparte).
- **Chaining sin condición de skill**: como ya no hay series sin la skill `micro-series`, se quitó el
  `if (series.skill === "micro-series")` de `production.ts` (`buildShotActionText`,
  `buildShotJobData`), `tool-groups/shots.ts`, `tool-groups/production.ts` y el tick
  (`applyContinuity`); el comportamiento de encadenado se aplica siempre.
- **Payloads de job simplificados**: el tick ya no entiende `ref_kind` (referencias cara/cuerpo) ni
  `loc_angle` (ángulos extra de localización) — solo los producía el alias `generate_character_base`/
  `generate_location_base`, retirado. Se mantienen `character_id`/`location_id` "a secas" (los siguen
  produciendo `CharactersView.tsx`, `LocationsView.tsx` y `/api/assets/maintenance` para regenerar la
  imagen base) y `payload.target` (elementos con hoja de referencia) y `cover_series_id` (portada).
- **Código muerto retirado**: `src/lib/production.ts` tenía una compilación de guion técnico A NIVEL DE
  ESCENA (`buildTechnicalPrompt`, `collectSceneReferences`, `sceneDurationSecs`, `suggestedMode`,
  `modeClause`) de cuando la unidad de producción era el nodo; nada la llamaba ya (la unidad real es el
  plano, `buildShotJobData`/`collectShotReferences`). Se eliminó junto con sus dos fallbacks legacy
  (`shot.dialogue` y las líneas de nodo sin `shot_id`), que ninguna tool actual escribe.
  `DialogueEditor.tsx`, `ProductionPanel.tsx` y `ShotSpeechEditor.tsx` (componentes sin importar desde
  ningún sitio) también se borraron.
- **Tools de tráiler**: siguen sin implementar. Se retiraron del `tools` del manifest (para no disparar
  el aviso de arranque "la skill pide la tool … pero todavía no existe") y `references/11-trailer.md`
  le dice a la Dirección IA que, hasta que existan, ofrezca el guion del tráiler como texto.
- **UI del chat desde la skill**: el chip, el placeholder del composer y las ideas de arranque del
  estado vacío ya no vienen de un catálogo de skills por tipo de proyecto; salen de
  `manifest.json` → `ui` (`label`, `placeholder`, `suggestions`), leído server-side en
  `/studio/[slug]/page.tsx` y `/studio/[slug]/new/page.tsx` y pasado como prop a
  `StudioClient` → `ChatPanel`.
