-- ─────────────────────────────────────────────────────────────────────────
-- DEDALO · migración 0016 · Temporadas (series lineales) y actos (films interactivos), 23-12-2026.
--
-- Una serie LINEAL se organiza en temporadas: cada una es un arco con su planteamiento, escalada y
-- gancho final, y la siguiente arranca donde acabó la anterior. Lo que no es de una temporada
-- concreta (personajes, voces, localizaciones, objetos, estilo visual, kit musical) sigue colgando de
-- la serie y se reutiliza en todas.
--
-- Una serie INTERACTIVA con varios finales es una sola obra (un film interactivo): no tiene
-- temporadas. Sus episodios se pueden agrupar, opcionalmente, en ACTOS para orientarse en el grafo;
-- las decisiones pueden cruzar de un acto a otro.
--
-- Las dos cosas comparten tabla (`kind`): son el mismo nivel entre la serie y sus episodios.
--
--  - dedalo_seasons: una fila por temporada o acto.
--  - dedalo_nodes.season_id: temporada/acto del episodio (NULL = sin agrupar).
--  - dedalo_nodes.episode_number: número del episodio DENTRO de su temporada (T2·E3 → 3).
--
-- NO APLICAR MANUALMENTE: se deja escrita para cuando se use la BD real; hasta entonces el backend
-- activo es el JSON (.data/db.json), que hace la misma migración en memoria al cargar.
-- MySQL 8+, utf8mb4, mismo estilo que 0001-0015 (sin claves foráneas).
-- ─────────────────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS dedalo_seasons (
  id             VARCHAR(24)  NOT NULL PRIMARY KEY,
  series_id      VARCHAR(24)  NOT NULL,
  kind           ENUM('season','act') NOT NULL DEFAULT 'season' COMMENT 'season = serie lineal · act = film interactivo',
  number         INT          NOT NULL COMMENT 'T1, T2… o Acto 1, 2…',
  title          VARCHAR(200) NULL,
  logline        VARCHAR(500) NULL COMMENT 'De qué va la temporada en una frase',
  arc            TEXT         NULL COMMENT 'Arco: de dónde parte el protagonista, qué escala y cómo acaba',
  finale_hook    TEXT         NULL COMMENT 'Gancho del último episodio hacia la siguiente temporada',
  episode_count  INT          NULL COMMENT 'Episodios planificados en esta temporada',
  status         ENUM('planning','writing','producing','ready','published') NOT NULL DEFAULT 'planning',
  cover_url      VARCHAR(500) NULL,
  created_by     VARCHAR(190) NULL,
  updated_by     VARCHAR(190) NULL,
  created_at     DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at     DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_season_number (series_id, kind, number),
  INDEX idx_season_series (series_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

ALTER TABLE dedalo_nodes
  ADD COLUMN season_id VARCHAR(24) NULL COMMENT 'Temporada o acto del episodio (dedalo_seasons.id)' AFTER series_id,
  ADD COLUMN episode_number INT NULL COMMENT 'Número del episodio dentro de su temporada' AFTER season_id,
  ADD INDEX idx_node_season (season_id, episode_number);

-- Series lineales que ya tienen episodios: todo lo que hay pasa a ser la Temporada 1.
INSERT INTO dedalo_seasons (id, series_id, kind, number, title, episode_count, status)
SELECT CONCAT('T1', s.id), s.id, 'season', 1, 'Temporada 1', s.episode_count, 'writing'
FROM dedalo_series s
WHERE s.format = 'linear'
  AND EXISTS (SELECT 1 FROM dedalo_nodes n WHERE n.series_id = s.id)
  AND NOT EXISTS (SELECT 1 FROM dedalo_seasons x WHERE x.series_id = s.id AND x.kind = 'season');

-- Número de episodio: el del código (E3 → 3). Los que no lo llevan en el código se quedan en NULL y
-- la aplicación los ordena siguiendo la cadena de episodios.
UPDATE dedalo_nodes n
JOIN dedalo_seasons t ON t.series_id = n.series_id AND t.kind = 'season' AND t.number = 1
SET n.season_id = t.id,
    n.episode_number = CAST(NULLIF(REGEXP_SUBSTR(n.code, '[0-9]+'), '') AS UNSIGNED)
WHERE n.season_id IS NULL;
