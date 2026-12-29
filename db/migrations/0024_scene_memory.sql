-- ─────────────────────────────────────────────────────────────────────────
-- DEDALO · migración 0024 · Memoria de escena (rama v5_memoria, 27-12-2026).
--
--  - dedalo_nodes.scene_memories: por escena del episodio, lo que no cambia en toda la escena (plató,
--    disposición, luz, eje de cámara, vestuario, estado fijo, objetos y en qué mano por posición en
--    pantalla, posiciones de inicio). Los cortes componen su fotograma de partida desde aquí.
--  - dedalo_shots.start_context: «así empieza» de un plano con memoria (corte o primero de la escena).
--
-- NO APLICAR MANUALMENTE: se deja escrita para cuando se use la BD real; hasta entonces el backend
-- activo es el JSON (.data/db.json). MySQL 8+, utf8mb4, mismo estilo que 0001-0023.
-- ─────────────────────────────────────────────────────────────────────────

ALTER TABLE dedalo_nodes
  ADD COLUMN scene_memories JSON NULL
    COMMENT 'Memoria de cada escena: plató, eje, vestuario, objetos y mano, posiciones de inicio' AFTER continuity_sheets;

ALTER TABLE dedalo_shots
  ADD COLUMN start_context TEXT NULL
    COMMENT 'Así empieza: estado al primer instante de un plano con memoria de escena' AFTER last_frame_context;
