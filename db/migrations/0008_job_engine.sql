-- Motor de jobs en el servidor: amplía dedalo_jobs con el ciclo de vida completo
-- (queued→submitting→running→persisting→done|failed|canceled), lotes (dedalo_job_batches),
-- lease, dependencias y coste real. Ver src/lib/types.ts (Job/JobBatch) y src/lib/jobs/engine.ts.

-- Migra los estados antiguos antes de cambiar el ENUM (pending→queued; done/failed se quedan igual).
UPDATE dedalo_jobs SET status = 'queued' WHERE status = 'pending';

ALTER TABLE dedalo_jobs
  MODIFY COLUMN status ENUM('queued','submitting','running','persisting','done','failed','canceled') NOT NULL DEFAULT 'queued',
  ADD COLUMN label VARCHAR(200) NULL AFTER model,
  ADD COLUMN target JSON NULL AFTER label,
  ADD COLUMN batch_id VARCHAR(24) NULL AFTER target,
  ADD COLUMN order_index INT NULL AFTER batch_id,
  ADD COLUMN depends_on_job_ids JSON NULL AFTER order_index,
  ADD COLUMN execution_id VARCHAR(160) NULL AFTER ext_job_id,
  ADD COLUMN error_code VARCHAR(60) NULL AFTER error,
  ADD COLUMN cost_real_usd DECIMAL(10,4) NULL AFTER cost_usd,
  ADD COLUMN raw_result_url VARCHAR(500) NULL AFTER result_url,
  ADD COLUMN locked_by VARCHAR(80) NULL AFTER shot_id,
  ADD COLUMN locked_until DATETIME NULL AFTER locked_by,
  ADD COLUMN submitted_at DATETIME NULL AFTER locked_until,
  ADD COLUMN started_at DATETIME NULL AFTER submitted_at,
  ADD COLUMN finished_at DATETIME NULL AFTER started_at,
  ADD COLUMN reported_at DATETIME NULL AFTER finished_at,
  ADD INDEX idx_job_batch (batch_id),
  ADD INDEX idx_job_locked_until (locked_until);

CREATE TABLE IF NOT EXISTS dedalo_job_batches (
  id                 VARCHAR(24)  NOT NULL PRIMARY KEY,
  series_id          VARCHAR(24)  NOT NULL,
  label              VARCHAR(200) NOT NULL,
  status             ENUM('active','done','failed','canceled') NOT NULL DEFAULT 'active',
  total_jobs         INT NOT NULL DEFAULT 0,
  done_jobs          INT NOT NULL DEFAULT 0,
  failed_jobs        INT NOT NULL DEFAULT 0,
  cost_estimated_usd DECIMAL(10,4) NOT NULL DEFAULT 0,
  cost_real_usd      DECIMAL(10,4) NOT NULL DEFAULT 0,
  auto_reported_at   DATETIME NULL,
  created_by         VARCHAR(80) NULL,
  created_at         DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at         DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  canceled_at        DATETIME NULL,
  INDEX idx_batch_series (series_id),
  INDEX idx_batch_status (status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
