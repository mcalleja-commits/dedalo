-- ─────────────────────────────────────────────────────────────────────────
-- DEDALO · migración 0020 · Doblaje multidioma y voces medidas (24-12-2026).
-- Plan y contratos en docs/doblaje-y-voces.md.
--
--  - dedalo_series_languages: los IDIOMAS de cada serie, una fila por serie e idioma (BCP-47), el original
--    incluido (role 'original' = dedalo_series.language). Es el índice de «en qué idiomas está esta serie»
--    y lo que consulta el portal («qué series hay en francés y publicadas»). Por doblaje: estado
--    (translating → text → voicing → voiced/failed), portada con el título en ese idioma (la original
--    editada; cover_source_url = la original de la que sale), si está publicado y el coste acumulado.
--  - dedalo_translations: los TEXTOS de cara al espectador en cada idioma que no es el original: ficha de
--    la serie (title, logline, synopsis, genre), temporada/acto (title, logline) y episodio (title, summary,
--    decision_prompt, ending_label) y opción de un film interactivo (label). Único por entidad + campo + idioma. source_text = el original del que
--    sale (si el original cambia, la traducción queda vieja); edited = corregida a mano (no se retraduce).
--    En el idioma original los textos siguen en sus tablas de siempre.
--  - dedalo_shots.audio_stems: separación del audio del clip (voz aislada, tramos de habla, fondo sin voz,
--    golpes bajo la voz). Vale para el clip `clip_url`; si el clip se regenera, deja de valer.
--  - dedalo_lines.timing: inicio y fin REALES de la frase en su clip (medidos en la voz aislada).
--  - dedalo_lines.translations: la frase en cada idioma de doblaje (texto revisable, si se editó a mano,
--    y su toma de voz ya limpia y comprobada: audio_url, duration, voiced_text, qa, status, cost_usd).
--
-- NO APLICAR MANUALMENTE: se deja escrita para cuando se use la BD real; hasta entonces el backend
-- activo es el JSON (.data/db.json). MySQL 8+, utf8mb4, mismo estilo que 0001-0019.
-- ─────────────────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS dedalo_series_languages (
  id                VARCHAR(24)  NOT NULL PRIMARY KEY,
  series_id         VARCHAR(24)  NOT NULL,
  lang              VARCHAR(16)  NOT NULL COMMENT 'BCP-47 canónico: es-ES, fr-FR, en-US…',
  role              ENUM('original','dub') NOT NULL DEFAULT 'dub',
  status            ENUM('translating','text','voicing','voiced','failed') NULL COMMENT 'Estado del doblaje (NULL en el original)',
  published         TINYINT(1)   NOT NULL DEFAULT 0 COMMENT 'Visible en el portal en este idioma',
  cover_url         VARCHAR(1024) NULL COMMENT 'Portada con el título en este idioma (NULL en el original: dedalo_series.cover_url)',
  cover_source_url  VARCHAR(1024) NULL COMMENT 'Portada original de la que sale; si ya no es la de la serie, está vieja',
  cover_title_text  VARCHAR(300) NULL COMMENT 'Título dibujado en cover_url',
  error             VARCHAR(1000) NULL,
  cost_usd          DECIMAL(10,4) NULL COMMENT 'Gastado en este idioma: traducción, voces, portada',
  created_at        TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at        TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_series_lang (series_id, lang),
  KEY idx_lang_published (lang, published)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS dedalo_translations (
  id           VARCHAR(24)  NOT NULL PRIMARY KEY,
  series_id    VARCHAR(24)  NOT NULL,
  lang         VARCHAR(16)  NOT NULL,
  entity       ENUM('series','season','episode','choice') NOT NULL,
  entity_id    VARCHAR(24)  NOT NULL COMMENT 'dedalo_series.id / dedalo_seasons.id / dedalo_nodes.id / dedalo_choices.id',
  field        VARCHAR(32)  NOT NULL COMMENT 'title, logline, synopsis, genre, summary, decision_prompt, ending_label, label',
  text         TEXT         NOT NULL,
  source_text  TEXT         NULL COMMENT 'Texto original del que sale la traducción',
  edited       TINYINT(1)   NOT NULL DEFAULT 0 COMMENT 'Corregida a mano: no se vuelve a traducir',
  updated_at   TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_entity_field_lang (entity, entity_id, field, lang),
  KEY idx_series_lang (series_id, lang)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

ALTER TABLE dedalo_shots
  ADD COLUMN audio_stems JSON NULL
    COMMENT 'Voz y fondo separados del audio del clip (clip_url, voice_url, speech, background_url, under_voice_events)' AFTER clip_cut_check;

ALTER TABLE dedalo_lines
  ADD COLUMN timing JSON NULL
    COMMENT 'Inicio y fin reales de la frase en su clip (s), medidos en la voz aislada' AFTER voice_fx,
  ADD COLUMN translations JSON NULL
    COMMENT 'La frase en cada idioma de doblaje: texto revisable y su toma de voz' AFTER timing;
