-- ─────────────────────────────────────────────────────────────────────────
-- DEDALO · migración 0007 · vestuario por plano
-- Añade:
--  - dedalo_shots.wardrobe_looks: qué vestuario lleva cada personaje en ESE plano, decidido por el
--    planificador según la descripción. JSON [{ "character_id": "...", "looks": ["Armadura"] }].
--    "default" = vestuario por defecto. Dos looks = transformación (se adjuntan las dos hojas).
--    NULL o personaje ausente = hoja por defecto.
-- La hoja de cada vestuario alternativo vive en dedalo_characters.wardrobe_variants[].sheet_url
-- (columna JSON ya existente).
-- NO APLICAR MANUALMENTE: se deja escrita para cuando se use la BD real (fase 2); hasta entonces el
-- backend activo es el JSON (.data/db.json). MySQL 8+, utf8mb4, mismo estilo que 0001-0006.
-- ─────────────────────────────────────────────────────────────────────────

ALTER TABLE dedalo_shots
  ADD COLUMN wardrobe_looks JSON NULL COMMENT 'vestuario de cada personaje en el plano; NULL = hojas por defecto' AFTER prop_ids;
