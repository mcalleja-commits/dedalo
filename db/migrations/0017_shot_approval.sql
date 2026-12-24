-- ─────────────────────────────────────────────────────────────────────────
-- DEDALO · migración 0017 · Aprobación de clips (23-12-2026).
--
--  - approved_at / approved_by: el usuario aprueba el CLIP actual del plano («está bien, no se toca»).
--    La aprobación caduca sola al cambiar clip_video_url (src/lib/shot-approval.ts, en updateShot).
--
-- NO APLICAR MANUALMENTE: se deja escrita para cuando se use la BD real; hasta entonces el backend
-- activo es el JSON (.data/db.json). MySQL 8+, utf8mb4, mismo estilo que 0001-0016.
-- ─────────────────────────────────────────────────────────────────────────

ALTER TABLE dedalo_shots
  ADD COLUMN approved_at DATETIME NULL COMMENT 'Clip aprobado por el usuario (caduca si cambia el clip)' AFTER clip_cut_check,
  ADD COLUMN approved_by VARCHAR(190) NULL COMMENT 'Login de quien aprobó el clip' AFTER approved_at;
