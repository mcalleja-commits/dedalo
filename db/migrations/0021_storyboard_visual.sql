-- ─────────────────────────────────────────────────────────────────────────
-- DEDALO · migración 0021 · Storyboard visual (25-12-2026).
-- Diseño: docs/storyboard-visual-y-continuidad.md.
--
--  - dedalo_nodes.scene_setups: decorado fijo de cada escena del guion (layout, luz, entorno) y su imagen
--    maestra (url, prompt, aprobación, notas, coste). Un SceneSetup por escena.
--  - dedalo_shots.state: estado estructurado del plano al empezar (personajes, objetos, entorno, cambios
--    permitidos y prohibidos, final). Amplía continuity_states (texto libre).
--  - dedalo_shots.keyframe: fotograma del storyboard del plano («así empieza»), aparte de start_frame_url.
--
-- NO APLICAR MANUALMENTE: se deja escrita para cuando se use la BD real; hasta entonces el backend
-- activo es el JSON (.data/db.json). MySQL 8+, utf8mb4, mismo estilo que 0001-0020.
-- ─────────────────────────────────────────────────────────────────────────

ALTER TABLE dedalo_nodes
  ADD COLUMN scene_setups JSON NULL
    COMMENT 'Storyboard visual: decorado e imagen maestra de cada escena' AFTER continuity_sheets;

ALTER TABLE dedalo_shots
  ADD COLUMN state JSON NULL COMMENT 'Storyboard visual: estado estructurado del plano al empezar' AFTER continuity_states,
  ADD COLUMN keyframe JSON NULL COMMENT 'Storyboard visual: fotograma aprobado del plano' AFTER state;
