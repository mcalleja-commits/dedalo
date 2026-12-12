-- ─────────────────────────────────────────────────────────────────────────
-- DEDALO · esquema inicial · BD argo · prefijo dedalo_
-- Aplicar en la argo REAL (dev). Mi acceso por MCP es la réplica BI (solo lectura),
-- así que este CREATE lo ejecuta el usuario o un proceso con credenciales de escritura.
-- MySQL 8+, utf8mb4.
-- ─────────────────────────────────────────────────────────────────────────

-- Series / microdramas
CREATE TABLE IF NOT EXISTS dedalo_series (
  id            VARCHAR(24)  NOT NULL PRIMARY KEY,
  title         VARCHAR(200) NOT NULL,
  logline       VARCHAR(500) NULL,
  synopsis      TEXT NULL,
  genre         VARCHAR(80)  NULL,
  tone          VARCHAR(120) NULL,
  format        ENUM('interactive','linear') NOT NULL DEFAULT 'interactive',
  language      VARCHAR(12)  NOT NULL DEFAULT 'es-ES',
  aspect_ratio  VARCHAR(8)   NOT NULL DEFAULT '9:16',
  status        ENUM('draft','writing','producing','ready','published') NOT NULL DEFAULT 'draft',
  cover_url     VARCHAR(500) NULL,
  owner         VARCHAR(120) NULL,
  created_at    DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at    DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Personajes (biblia / anclaje de identidad)
CREATE TABLE IF NOT EXISTS dedalo_characters (
  id             VARCHAR(24)  NOT NULL PRIMARY KEY,
  series_id      VARCHAR(24)  NOT NULL,
  name           VARCHAR(120) NOT NULL,
  age            INT NULL,
  role           VARCHAR(120) NULL,
  description    TEXT NULL,                 -- biblia de apariencia (anclaje)
  image_prompt   TEXT NULL,                 -- prompt literal para generar la imagen base
  base_image_url VARCHAR(500) NULL,         -- ficha base (gpt-image-2)
  voice_id       VARCHAR(120) NULL,         -- voz clonada (ElevenLabs via Vulcano)
  created_at     DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_char_series (series_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Localizaciones
CREATE TABLE IF NOT EXISTS dedalo_locations (
  id          VARCHAR(24)  NOT NULL PRIMARY KEY,
  series_id   VARCHAR(24)  NOT NULL,
  name        VARCHAR(160) NOT NULL,
  description TEXT NULL,
  image_prompt TEXT NULL,                   -- prompt literal para generar la imagen
  image_url   VARCHAR(500) NULL,            -- imagen de la localización
  created_at  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_loc_series (series_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Variables invisibles (estado narrativo para contener la explosión combinatoria)
CREATE TABLE IF NOT EXISTS dedalo_variables (
  id            VARCHAR(24)  NOT NULL PRIMARY KEY,
  series_id     VARCHAR(24)  NOT NULL,
  name          VARCHAR(80)  NOT NULL,
  initial_value VARCHAR(80)  NULL,
  description   VARCHAR(300) NULL,
  INDEX idx_var_series (series_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Nodos del grafo (una escena / beat)
CREATE TABLE IF NOT EXISTS dedalo_nodes (
  id            VARCHAR(24)  NOT NULL PRIMARY KEY,
  series_id     VARCHAR(24)  NOT NULL,
  code          VARCHAR(40)  NOT NULL,      -- N1, N2A, FINAL_A...
  title         VARCHAR(200) NULL,
  summary       TEXT NULL,
  script        MEDIUMTEXT NULL,            -- guion/acción/diálogo de la escena
  location_id   VARCHAR(24)  NULL,
  is_start      TINYINT(1)   NOT NULL DEFAULT 0,
  is_ending     TINYINT(1)   NOT NULL DEFAULT 0,
  ending_label  VARCHAR(200) NULL,
  pos_x         INT NOT NULL DEFAULT 0,
  pos_y         INT NOT NULL DEFAULT 0,
  created_at    DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at    DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_node_series (series_id),
  UNIQUE KEY uq_node_code (series_id, code)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Decisiones / aristas del grafo
CREATE TABLE IF NOT EXISTS dedalo_choices (
  id           VARCHAR(24)  NOT NULL PRIMARY KEY,
  series_id    VARCHAR(24)  NOT NULL,
  from_node_id VARCHAR(24)  NOT NULL,
  to_node_id   VARCHAR(24)  NOT NULL,
  label        VARCHAR(300) NOT NULL,       -- texto que ve el espectador
  effect       VARCHAR(300) NULL,           -- efecto sobre variables (p.ej. confianza+1)
  order_index  INT NOT NULL DEFAULT 0,
  created_at   DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_choice_series (series_id),
  INDEX idx_choice_from (from_node_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Planos (shot list) de cada nodo — base de la Fase 2 (producción)
CREATE TABLE IF NOT EXISTS dedalo_shots (
  id               VARCHAR(24)  NOT NULL PRIMARY KEY,
  series_id        VARCHAR(24)  NOT NULL,
  node_id          VARCHAR(24)  NOT NULL,
  order_index      INT NOT NULL DEFAULT 0,
  shot_type        VARCHAR(60)  NULL,       -- close_up, wide, two_shot...
  duration_seconds INT NOT NULL DEFAULT 5,
  description      TEXT NULL,
  frame_prompt     TEXT NULL,               -- prompt del primer fotograma
  motion_prompt    TEXT NULL,               -- prompt de movimiento (ImageToVideo)
  dialogue         TEXT NULL,
  character_ids    JSON NULL,
  camera_motion    VARCHAR(60) NULL,
  requires_lip_sync TINYINT(1) NOT NULL DEFAULT 0,
  frame_image_url  VARCHAR(500) NULL,
  clip_video_url   VARCHAR(500) NULL,
  provider         VARCHAR(60)  NULL,       -- grok | veo | comfyui | ...
  status           ENUM('planned','framing','animating','done','failed') NOT NULL DEFAULT 'planned',
  cost_usd         DECIMAL(10,4) NOT NULL DEFAULT 0,
  created_at       DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at       DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_shot_node (node_id),
  INDEX idx_shot_series (series_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Guion hablado: narración (voz en off) y diálogos de personajes, con voz TTS y audio
CREATE TABLE IF NOT EXISTS dedalo_lines (
  id           VARCHAR(24)  NOT NULL PRIMARY KEY,
  series_id    VARCHAR(24)  NOT NULL,
  node_id      VARCHAR(24)  NOT NULL,
  order_index  INT NOT NULL DEFAULT 0,
  kind         ENUM('narration','dialogue') NOT NULL DEFAULT 'dialogue',
  character_id VARCHAR(24)  NULL,            -- NULL en narración
  speaker      VARCHAR(120) NULL,            -- nombre mostrado (denormalizado)
  text         TEXT NOT NULL,
  voice_id     VARCHAR(120) NULL,            -- voz TTS (pisa la del personaje)
  direction    VARCHAR(300) NULL,            -- tono/interpretación
  audio_url    VARCHAR(500) NULL,
  status       ENUM('pending','done','failed') NOT NULL DEFAULT 'pending',
  cost_usd     DECIMAL(10,4) NOT NULL DEFAULT 0,
  created_at   DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_line_node (node_id),
  INDEX idx_line_series (series_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Conversaciones del Director (sesiones del estudio)
CREATE TABLE IF NOT EXISTS dedalo_sessions (
  id           VARCHAR(24)  NOT NULL PRIMARY KEY,
  series_id    VARCHAR(24)  NULL,
  title        VARCHAR(200) NULL,
  llm_ref      VARCHAR(120) NULL,           -- id de sesión del proveedor (resume)
  cost_usd     DECIMAL(10,4) NOT NULL DEFAULT 0,
  created_at   DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_sess_series (series_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Transcripción de la conversación
CREATE TABLE IF NOT EXISTS dedalo_messages (
  id          VARCHAR(24)  NOT NULL PRIMARY KEY,
  session_id  VARCHAR(24)  NOT NULL,
  role        ENUM('user','assistant','tool') NOT NULL,
  content     JSON NOT NULL,
  created_at  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_msg_session (session_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Histórico de generaciones (bucle de mejora del Model Router — Fase 2)
CREATE TABLE IF NOT EXISTS dedalo_generations (
  id          VARCHAR(24)  NOT NULL PRIMARY KEY,
  series_id   VARCHAR(24)  NULL,
  shot_id     VARCHAR(24)  NULL,
  kind        ENUM('image','video','audio','lipsync') NOT NULL,
  provider    VARCHAR(60)  NULL,
  model       VARCHAR(120) NULL,
  workflow    VARCHAR(120) NULL,
  attempts    INT NOT NULL DEFAULT 1,
  cost_usd    DECIMAL(10,4) NOT NULL DEFAULT 0,
  score       DECIMAL(5,2) NULL,
  approved    TINYINT(1) NULL,
  url         VARCHAR(500) NULL,
  meta        JSON NULL,
  created_at  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_gen_series (series_id),
  INDEX idx_gen_shot (shot_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
