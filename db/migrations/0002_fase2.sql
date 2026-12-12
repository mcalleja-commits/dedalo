-- ─────────────────────────────────────────────────────────────────────────
-- DEDALO · migración 0002 · Fase 2 (producción MVP)
-- Añade campos para multiformato, decisiones con pausa, referencias de personajes,
-- props (objetos) y la cola de jobs provider-agnóstica.
-- MySQL 8+, utf8mb4, mismo estilo que 0001_init.sql
-- ─────────────────────────────────────────────────────────────────────────

-- Series: tipo de contenido (serie/cuento/audiolibro) y edad recomendada
ALTER TABLE dedalo_series
  ADD COLUMN type ENUM('serie','cuento','audiolibro') NOT NULL DEFAULT 'serie' AFTER format,
  ADD COLUMN age_rating VARCHAR(8) NULL AFTER type;

-- Nodes: prompt de decisión (mostrado al espectador) y momento de pausa (cue)
ALTER TABLE dedalo_nodes
  ADD COLUMN decision_prompt TEXT NULL AFTER ending_label,
  ADD COLUMN decision_cue VARCHAR(12) NOT NULL DEFAULT 'end' AFTER decision_prompt;

-- Shots: metadatos de producción (modelo, resolución, modo de referencia, velocidad)
ALTER TABLE dedalo_shots
  ADD COLUMN model VARCHAR(120) NULL AFTER provider,
  ADD COLUMN resolution VARCHAR(16) NULL AFTER model,
  ADD COLUMN reference_mode VARCHAR(40) NULL AFTER resolution,
  ADD COLUMN reference_image_urls JSON NULL AFTER reference_mode,
  ADD COLUMN playback_speed DECIMAL(4,2) NOT NULL DEFAULT 1.0 AFTER reference_image_urls;

-- Shots: modos de generación (t2v, i2v, r2v, first_last) + referencias adicionales
ALTER TABLE dedalo_shots
  ADD COLUMN generation_mode ENUM('t2v','i2v','r2v','first_last') NULL AFTER playback_speed,
  ADD COLUMN last_frame_url VARCHAR(500) NULL AFTER generation_mode,
  ADD COLUMN reference_audio_urls JSON NULL AFTER last_frame_url;

-- Props (objetos): misma estructura que dedalo_locations (entidad de biblia)
CREATE TABLE IF NOT EXISTS dedalo_props (
  id          VARCHAR(24)  NOT NULL PRIMARY KEY,
  series_id   VARCHAR(24)  NOT NULL,
  name        VARCHAR(160) NOT NULL,
  description TEXT NULL,
  image_prompt TEXT NULL,
  image_url   VARCHAR(500) NULL,
  created_at  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_prop_series (series_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Character refs (referencias visuales: cara, cuerpo, vestuario, emoción)
CREATE TABLE IF NOT EXISTS dedalo_character_refs (
  id           VARCHAR(24)  NOT NULL PRIMARY KEY,
  character_id VARCHAR(24)  NOT NULL,
  kind         ENUM('face','body','wardrobe','emotion') NOT NULL,
  url          VARCHAR(500) NOT NULL,
  note         VARCHAR(300) NULL,
  created_at   DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_charref_char (character_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Jobs (cola provider-agnóstica: imagen, video, audio, merge)
CREATE TABLE IF NOT EXISTS dedalo_jobs (
  id         VARCHAR(24)  NOT NULL PRIMARY KEY,
  series_id  VARCHAR(24)  NOT NULL,
  kind       ENUM('image','video','audio','merge') NOT NULL,
  provider   VARCHAR(60)  NULL,
  model      VARCHAR(120) NULL,
  payload    JSON NULL,
  ext_job_id VARCHAR(160) NULL,
  status     ENUM('pending','running','done','failed') NOT NULL DEFAULT 'pending',
  attempts   INT NOT NULL DEFAULT 0,
  cost_usd   DECIMAL(10,4) NOT NULL DEFAULT 0,
  result_url VARCHAR(500) NULL,
  error      TEXT NULL,
  node_id    VARCHAR(24)  NULL,
  shot_id    VARCHAR(24)  NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_job_series (series_id),
  INDEX idx_job_status (status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
