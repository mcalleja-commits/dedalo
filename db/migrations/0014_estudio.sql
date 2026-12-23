-- ─────────────────────────────────────────────────────────────────────────
-- DEDALO · migración 0014 · Estudio cinematográfico (21-12-2026).
-- Ver docs/estudio-cinematografico.md y los tipos en src/lib/types.ts.
--
--  - dedalo_series.music_spec: kit musical (identidad, tema, leitmotivs, cues por función dramática).
--  - dedalo_nodes.script_doc: guion estructurado del episodio (escenas, beats, lo que sabe el
--    espectador, música por escena, informe del editor de guion, aprobación).
--  - dedalo_nodes.montage: línea de tiempo de montaje y sonido (recortes, rótulos, subtítulos,
--    narración, ambiente, música, mezcla y último render).
--  - dedalo_shots.scene_id / beat_ids: qué escena y beats del guion cubre el plano.
--  - dedalo_shots.continuity_states: estado de personajes/objetos al empezar el plano.
--  - dedalo_shots.take_reviews: revisiones de rodaje del clip generado (una por toma).
--  - dedalo_jobs.kind: nuevos tipos music, sfx y narration.
--
-- NO APLICAR MANUALMENTE: se deja escrita para cuando se use la BD real; hasta entonces el backend
-- activo es el JSON (.data/db.json). MySQL 8+, utf8mb4, mismo estilo que 0001-0013.
-- ─────────────────────────────────────────────────────────────────────────

ALTER TABLE dedalo_series
  ADD COLUMN music_spec JSON NULL COMMENT 'Kit musical de la serie' AFTER wizard;

ALTER TABLE dedalo_nodes
  ADD COLUMN script_doc JSON NULL COMMENT 'Guion estructurado del episodio (sala de guion)' AFTER script,
  ADD COLUMN montage JSON NULL COMMENT 'Línea de tiempo de montaje y sonido' AFTER clip_video_url;

ALTER TABLE dedalo_shots
  ADD COLUMN scene_id VARCHAR(32) NULL COMMENT 'Escena del guion (ScriptScene.id)' AFTER node_id,
  ADD COLUMN beat_ids JSON NULL COMMENT 'Beats del guion que cubre el plano' AFTER scene_id,
  ADD COLUMN continuity_states JSON NULL COMMENT 'Estado de personajes/objetos al empezar el plano' AFTER scene_review,
  ADD COLUMN take_reviews JSON NULL COMMENT 'Revisiones de rodaje del clip generado (una por toma)' AFTER continuity_states;

ALTER TABLE dedalo_jobs
  MODIFY COLUMN kind ENUM('image','video','audio','merge','music','sfx','narration') NOT NULL;
