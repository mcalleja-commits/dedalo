-- ─────────────────────────────────────────────────────────────────────────
-- DEDALO · migración 0018 · Efecto de voz por frase (24-12-2026).
--
--  - voice_fx: la frase se oye por radio, teléfono, walkie, megáfono, interfono o a través de una pared
--    (src/lib/voice-fx.ts). Es de la FRASE: la voz del personaje (su muestra) siempre es limpia.
--    En el clip lo pide el compilador; en la voz en off del montaje, el render lo aplica con FFmpeg.
--
-- NO APLICAR MANUALMENTE: se deja escrita para cuando se use la BD real; hasta entonces el backend
-- activo es el JSON (.data/db.json). MySQL 8+, utf8mb4, mismo estilo que 0001-0017.
-- ─────────────────────────────────────────────────────────────────────────

ALTER TABLE dedalo_lines
  ADD COLUMN voice_fx ENUM('radio','phone','walkie','megaphone','intercom','muffled') NULL
    COMMENT 'Efecto de la frase (por radio, teléfono…); la voz del personaje sigue limpia' AFTER direction;
