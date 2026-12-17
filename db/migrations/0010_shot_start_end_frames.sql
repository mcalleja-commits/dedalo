-- ─────────────────────────────────────────────────────────────────────────
-- DEDALO · migración 0010 · modo del clip "Start & end frame".
--
-- El modo de un plano (`dedalo_shots.generation_mode`) solo tiene dos valores con efecto:
--  - "r2v"        Omni Reference (por defecto): referencias de personajes, lugar, objetos y voces.
--  - "first_last" Start & end frame: el vídeo va de una imagen inicial a una final que elige el usuario.
-- Los valores antiguos ("t2v", "i2v" o NULL) se leen como "r2v" (ver `resolveClipMode` en
-- src/lib/production.ts): no hace falta migrar datos.
--
-- Columnas nuevas (distintas de `last_frame_url`, que es el último fotograma EXTRAÍDO del clip ya
-- generado y lo usa el plano siguiente al encadenar):
--  - start_frame_url: el ÚNICO fotograma de inicio del plano (sustituye a `frame_image_url`, que deja
--    de usarse y se copia aquí). Omni Reference + "continue": el último fotograma del anterior (lo fija
--    la continuidad); corte con fotograma compuesto: ese fotograma; Start & end frame: el elegido.
--  - end_frame_url: imagen con la que termina el clip en Start & end frame (obligatoria en ese modo).
--
-- NO APLICAR MANUALMENTE: se deja escrita para cuando se use la BD real; hasta entonces el backend
-- activo es el JSON (.data/db.json). MySQL 8+, utf8mb4, mismo estilo que 0001-0009.
-- ─────────────────────────────────────────────────────────────────────────

ALTER TABLE dedalo_shots
  ADD COLUMN start_frame_url VARCHAR(1024) NULL COMMENT 'Start & end frame: imagen inicial' AFTER generation_mode,
  ADD COLUMN end_frame_url VARCHAR(1024) NULL COMMENT 'Start & end frame: imagen final' AFTER start_frame_url;

-- El antiguo fotograma de inicio pasa a start_frame_url (frame_image_url se deja, sin uso, por si hay
-- que volver atrás; se puede borrar más adelante).
UPDATE dedalo_shots SET start_frame_url = frame_image_url WHERE start_frame_url IS NULL AND frame_image_url IS NOT NULL;
