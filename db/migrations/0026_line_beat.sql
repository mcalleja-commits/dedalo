-- ─────────────────────────────────────────────────────────────────────────
-- DEDALO · migración 0026 · Plano de cada frase (rama v5_memoria, 28-12-2026).
--
--  - dedalo_lines.beat_index: plano de la línea de tiempo del clip (0 = el primero) en el que se dice la
--    frase. Lo fija el planificador al escribir el diálogo dentro de cada plano (timeline[].dialogue); el
--    compilador la pone literal en ese plano, sin deducirlo del texto. NULL = frase sin plano asignado.
--
-- NO APLICAR MANUALMENTE: se deja escrita para cuando se use la BD real; hasta entonces el backend
-- activo es el JSON (.data/db.json). MySQL 8+, utf8mb4, mismo estilo que 0001-0025.
-- ─────────────────────────────────────────────────────────────────────────

ALTER TABLE dedalo_lines
  ADD COLUMN beat_index SMALLINT NULL
    COMMENT 'Plano de la linea de tiempo del clip en que se dice (0 = el primero)' AFTER shot_id;
