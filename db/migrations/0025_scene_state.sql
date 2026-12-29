-- ─────────────────────────────────────────────────────────────────────────
-- DEDALO · migración 0025 · Estado de escena (rama v5_memoria, 28-12-2026).
--
--  - dedalo_shots.state_after: lo que CAMBIA al terminar el clip (posiciones respecto a los muebles,
--    postura, hacia dónde mira, qué lleva en cada mano, objetos, luz). El estado inicial va dentro de
--    dedalo_nodes.scene_memories (start_state, JSON ya existente desde 0024).
--
-- NO APLICAR MANUALMENTE: se deja escrita para cuando se use la BD real; hasta entonces el backend
-- activo es el JSON (.data/db.json). MySQL 8+, utf8mb4, mismo estilo que 0001-0024.
-- ─────────────────────────────────────────────────────────────────────────

ALTER TABLE dedalo_shots
  ADD COLUMN state_after JSON NULL
    COMMENT 'Cambios de estado de la escena al terminar el clip' AFTER start_context;
