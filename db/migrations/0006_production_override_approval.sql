-- ─────────────────────────────────────────────────────────────────────────
-- DEDALO · migración 0006 · gate de aprobación del storyboard
-- Añade:
--  - dedalo_series.storyboard_approved_at: momento en que el usuario validó explícitamente el
--    storyboard completo (guion, episodios, planificación de planos). Mientras sea NULL, el Director
--    no puede generar vídeo/imagen de producción por iniciativa propia (`generate_shot`/
--    `generate_episode`). Cualquier tool que modifique el contenido narrativo o de producción después
--    de la aprobación la resetea a NULL (ver `src/lib/director/runner.ts`).
-- NOTA: esta migración incluía un override de producción por episodio (`dedalo_nodes.production_override`).
-- Se quitó: el plano es el único dueño de su proveedor/modelo/resolución/ratio (`plan_shots` los
-- estampa desde `dedalo_series.production_settings` al crear cada plano); ya no hay una capa
-- intermedia por episodio.
-- NO APLICAR MANUALMENTE: se deja escrita para cuando se use la BD real (fase 2); hasta entonces el
-- backend activo es el JSON (.data/db.json). MySQL 8+, utf8mb4, mismo estilo que 0001-0005.
-- El campo es opcional (NULL): las filas existentes siguen cargando igual.
-- ─────────────────────────────────────────────────────────────────────────

ALTER TABLE dedalo_series
  ADD COLUMN storyboard_approved_at DATETIME NULL COMMENT 'cuándo validó el usuario el storyboard completo; NULL = aún no aprobado (bloquea generate_shot/generate_episode)' AFTER wizard;
