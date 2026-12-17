-- ─────────────────────────────────────────────────────────────────────────
-- DEDALO · migración 0011 · continuidad entre clips encadenados ("continue").
--
--  - last_frame_context: «así termina», el estado PREVISTO al final del clip (lo escribe el
--    planificador, aparte de la descripción). El clip siguiente "continue" empieza ahí.
--  - continuity_check: comprobación del clip "continue" contra el último fotograma REAL del anterior
--    (modelo de visión en el envío): estado observado, contradicciones con el guion, etc. (JSON).
--
-- NO APLICAR MANUALMENTE: se deja escrita para cuando se use la BD real; hasta entonces el backend
-- activo es el JSON (.data/db.json). MySQL 8+, utf8mb4, mismo estilo que 0001-0010.
-- ─────────────────────────────────────────────────────────────────────────

ALTER TABLE dedalo_shots
  ADD COLUMN last_frame_context TEXT NULL COMMENT 'Así termina: estado previsto al final del clip' AFTER last_frame_url,
  ADD COLUMN continuity_check JSON NULL COMMENT 'Comprobación con el fotograma real del anterior' AFTER last_frame_context;
