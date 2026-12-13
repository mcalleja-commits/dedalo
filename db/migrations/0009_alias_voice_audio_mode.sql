-- ─────────────────────────────────────────────────────────────────────────
-- DEDALO · migración 0009 · alias de elementos, voz de personaje (y narrador), audio_mode de plano,
-- debug del payload de los jobs.
--
-- Contexto (ver `/Users/mcalleja/Downloads/consistencia_reference_to_video.md` y
-- `src/lib/types.ts`):
--  - `alias`: slug único en la serie (personajes, localizaciones, objetos) para menciones `@alias`
--    en el guión de un plano. La unicidad CRUZADA entre las tres tablas no se puede expresar como
--    constraint SQL (son tablas distintas): se valida en la capa de tools
--    (`src/lib/director/tool-groups/elements.ts`, `src/lib/elements/alias.ts`). El índice único por
--    tabla evita colisiones dentro del mismo tipo de elemento.
--  - `dedalo_characters.kind`: "character" (por defecto) o "narrator". El narrador es un personaje
--    sin retrato ni hoja (voz en off de la serie), excluido de los huecos de imagen.
--  - `dedalo_characters.voice`: JSON { description?, sample_url?, voice_ids?: {provider: id} }.
--  - `dedalo_shots.audio_mode`: "model" (por defecto) o "references" (adjunta las referencias de voz
--    de quien habla en el clip, si el modelo las admite).
--  - `dedalo_jobs.request_debug`: JSON con el payload exacto enviado (prompt compilado, parámetros,
--    referencias, mapa alias→tag, endpoint, id de petición), SIN secretos. Panel "Debug · payload".
--
-- NO APLICAR MANUALMENTE: se deja escrita para cuando se use la BD real (fase 2); hasta entonces el
-- backend activo es el JSON (.data/db.json). MySQL 8+, utf8mb4, mismo estilo que 0001-0008.
-- ─────────────────────────────────────────────────────────────────────────

ALTER TABLE dedalo_characters
  ADD COLUMN alias VARCHAR(80) NULL COMMENT 'slug único en la serie para @menciones' AFTER name,
  ADD COLUMN kind VARCHAR(20) NOT NULL DEFAULT 'character' COMMENT 'character | narrator' AFTER alias,
  ADD COLUMN voice JSON NULL COMMENT '{description?, sample_url?, voice_ids?: {provider: id}}' AFTER voice_description,
  ADD UNIQUE INDEX uq_dedalo_characters_series_alias (series_id, alias);

ALTER TABLE dedalo_locations
  ADD COLUMN alias VARCHAR(80) NULL COMMENT 'slug único en la serie para @menciones' AFTER name,
  ADD UNIQUE INDEX uq_dedalo_locations_series_alias (series_id, alias);

ALTER TABLE dedalo_props
  ADD COLUMN alias VARCHAR(80) NULL COMMENT 'slug único en la serie para @menciones' AFTER name,
  ADD UNIQUE INDEX uq_dedalo_props_series_alias (series_id, alias);

ALTER TABLE dedalo_shots
  ADD COLUMN audio_mode VARCHAR(20) NOT NULL DEFAULT 'model' COMMENT 'model | references' AFTER music_override;

ALTER TABLE dedalo_jobs
  ADD COLUMN request_debug JSON NULL COMMENT 'payload exacto enviado, sin secretos' AFTER payload;
