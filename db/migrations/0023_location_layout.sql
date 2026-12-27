-- Disposición fija del decorado (27-12-2026): una frase de dónde está cada cosa (puerta, ventana, mesa…)
-- que el compilador pega a la referencia de la localización. Ver SeriesLocation.layout en src/lib/types.ts.
ALTER TABLE dedalo_locations ADD COLUMN layout VARCHAR(400) NULL AFTER fixed_elements;
