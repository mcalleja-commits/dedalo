-- Migración 0004: Auditoría y trazabilidad (created_by, updated_by, dedalo_audit)
-- NO APLICAR MANUALMENTE: espera a que el usuario la aplique en argo.

-- Añadir columnas created_by y updated_by a las tablas de entidades
ALTER TABLE dedalo_series
  ADD COLUMN created_by VARCHAR(190) NULL COMMENT 'login del usuario que creó la serie',
  ADD COLUMN updated_by VARCHAR(190) NULL COMMENT 'login del último usuario que modificó la serie';

ALTER TABLE dedalo_nodes
  ADD COLUMN created_by VARCHAR(190) NULL COMMENT 'login del usuario que creó el nodo',
  ADD COLUMN updated_by VARCHAR(190) NULL COMMENT 'login del último usuario que modificó el nodo';

ALTER TABLE dedalo_choices
  ADD COLUMN created_by VARCHAR(190) NULL COMMENT 'login del usuario que creó la decisión',
  ADD COLUMN updated_by VARCHAR(190) NULL COMMENT 'login del último usuario que modificó la decisión';

ALTER TABLE dedalo_shots
  ADD COLUMN created_by VARCHAR(190) NULL COMMENT 'login del usuario que creó el plano',
  ADD COLUMN updated_by VARCHAR(190) NULL COMMENT 'login del último usuario que modificó el plano';

ALTER TABLE dedalo_characters
  ADD COLUMN created_by VARCHAR(190) NULL COMMENT 'login del usuario que creó el personaje',
  ADD COLUMN updated_by VARCHAR(190) NULL COMMENT 'login del último usuario que modificó el personaje';

ALTER TABLE dedalo_locations
  ADD COLUMN created_by VARCHAR(190) NULL COMMENT 'login del usuario que creó la localización',
  ADD COLUMN updated_by VARCHAR(190) NULL COMMENT 'login del último usuario que modificó la localización';

ALTER TABLE dedalo_props
  ADD COLUMN created_by VARCHAR(190) NULL COMMENT 'login del usuario que creó el prop',
  ADD COLUMN updated_by VARCHAR(190) NULL COMMENT 'login del último usuario que modificó el prop';

ALTER TABLE dedalo_variables
  ADD COLUMN created_by VARCHAR(190) NULL COMMENT 'login del usuario que creó la variable',
  ADD COLUMN updated_by VARCHAR(190) NULL COMMENT 'login del último usuario que modificó la variable';

ALTER TABLE dedalo_lines
  ADD COLUMN created_by VARCHAR(190) NULL COMMENT 'login del usuario que creó la línea',
  ADD COLUMN updated_by VARCHAR(190) NULL COMMENT 'login del último usuario que modificó la línea';

-- Jobs solo tiene created_by (no se actualizan, solo se crean y el sistema los marca como done/failed)
ALTER TABLE dedalo_jobs
  ADD COLUMN created_by VARCHAR(190) NULL COMMENT 'login del usuario que creó el job';

-- Tabla de auditoría: log de todas las operaciones create/update/delete
CREATE TABLE IF NOT EXISTS dedalo_audit (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  actor_login VARCHAR(190) NULL COMMENT 'login del actor (null si sin sesión)',
  actor_email VARCHAR(190) NULL COMMENT 'correo del actor',
  action ENUM('create', 'update', 'delete') NOT NULL COMMENT 'tipo de operación',
  entity VARCHAR(40) NOT NULL COMMENT 'tipo de entidad (series, node, choice, etc.)',
  entity_id VARCHAR(24) NOT NULL COMMENT 'id de la entidad afectada',
  series_id VARCHAR(24) NULL COMMENT 'id de la serie (para filtrar auditoría por serie)',
  details JSON NULL COMMENT 'detalles de la operación (ej. claves cambiadas)',
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP COMMENT 'momento de la operación',
  INDEX idx_audit_series (series_id),
  INDEX idx_audit_entity (entity, entity_id),
  INDEX idx_audit_created (created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
