-- Tipo de clip (rama v5_escena_montada, 26-12-2026): "scene" = escena montada (varios planos dentro
-- de una generación), "shot"/NULL = plano a plano. Ver Shot.clip_kind en src/lib/types.ts.
ALTER TABLE dedalo_shots ADD COLUMN clip_kind VARCHAR(16) NULL AFTER axis;
