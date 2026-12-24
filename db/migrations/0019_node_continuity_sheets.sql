-- ─────────────────────────────────────────────────────────────────────────
-- DEDALO · migración 0019 · Hojas de continuidad por escena (24-12-2026).
--
--  - continuity_sheets: por escena del episodio, el estado tras cada plano (quién está dónde, vestuario,
--    objetos, luz, sonidos que siguen), los fallos de continuidad del guion entre planos y los sonidos que
--    deben cruzar el corte (src/lib/scene-continuity.ts). Caché por firma del guion de la escena.
--
-- NO APLICAR MANUALMENTE: se deja escrita para cuando se use la BD real; hasta entonces el backend
-- activo es el JSON (.data/db.json). MySQL 8+, utf8mb4, mismo estilo que 0001-0018.
-- ─────────────────────────────────────────────────────────────────────────

ALTER TABLE dedalo_nodes
  ADD COLUMN continuity_sheets JSON NULL
    COMMENT 'Hojas de continuidad por escena (planificación): estados, fallos y sonidos que cruzan el corte' AFTER montage;
