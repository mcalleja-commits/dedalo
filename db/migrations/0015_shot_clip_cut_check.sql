-- ─────────────────────────────────────────────────────────────────────────
-- DEDALO · migración 0015 · Cortes escondidos del clip generado (23-12-2026).
--
--  - clip_cut_check: comprobación gratuita con FFmpeg (src/lib/hidden-cuts.ts) al terminar cada clip:
--    {clip_url, cuts_at:[segundos], checked_at}. `cuts_at` vacío = toma continua.
--
-- NO APLICAR MANUALMENTE: se deja escrita para cuando se use la BD real; hasta entonces el backend
-- activo es el JSON (.data/db.json). MySQL 8+, utf8mb4, mismo estilo que 0001-0014.
-- ─────────────────────────────────────────────────────────────────────────

ALTER TABLE dedalo_shots
  ADD COLUMN clip_cut_check JSON NULL COMMENT 'Cortes escondidos del clip (FFmpeg)' AFTER take_reviews;
