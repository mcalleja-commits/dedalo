-- ─────────────────────────────────────────────────────────────────────────
-- DEDALO · migración 0013 · QA de la escena (20-12-2026).
--
--  - scene_review: revisión de coherencia del prompt compilado del clip por un modelo de texto, antes
--    de generar (src/lib/scene-qa.ts): {hash, findings:[{severity,message,where,fix,source}], ignored,
--    model, cost_usd, checked_at}. Se reutiliza mientras no cambie el prompt.
--
-- NO APLICAR MANUALMENTE: se deja escrita para cuando se use la BD real; hasta entonces el backend
-- activo es el JSON (.data/db.json). MySQL 8+, utf8mb4, mismo estilo que 0001-0012.
-- ─────────────────────────────────────────────────────────────────────────

ALTER TABLE dedalo_shots
  ADD COLUMN scene_review JSON NULL COMMENT 'QA de la escena: hallazgos del revisor de coherencia' AFTER continuity_check;
