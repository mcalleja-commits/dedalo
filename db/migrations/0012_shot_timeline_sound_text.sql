-- ─────────────────────────────────────────────────────────────────────────
-- DEDALO · migración 0012 · prompt estructurado del clip (20-12-2026).
--
--  - timeline: línea de tiempo del clip, 2-4 tramos [{from, to, action}] en segundos (JSON). El
--    compilador la manda en la sección TIMELINE y coloca cada frase en su tramo.
--  - sound: efectos de sonido y ambiente propios del clip (la música va en postproducción).
--  - on_screen_text: rótulo/título que debe verse en pantalla; NO va al modelo de vídeo, se incrusta
--    en postproducción al montar el episodio.
--
-- NO APLICAR MANUALMENTE: se deja escrita para cuando se use la BD real; hasta entonces el backend
-- activo es el JSON (.data/db.json). MySQL 8+, utf8mb4, mismo estilo que 0001-0011.
-- ─────────────────────────────────────────────────────────────────────────

ALTER TABLE dedalo_shots
  ADD COLUMN timeline JSON NULL COMMENT 'Línea de tiempo del clip: [{from,to,action}]' AFTER last_frame_context,
  ADD COLUMN sound TEXT NULL COMMENT 'Efectos y ambiente del clip (sin música)' AFTER timeline,
  ADD COLUMN on_screen_text TEXT NULL COMMENT 'Rótulo/título para postproducción (no va al modelo)' AFTER sound;
