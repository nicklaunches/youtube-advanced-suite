-- Schema version 2: what the capture engine records per task and per run.

-- 1 when the result table came back with as many rows as the page size asked for, so rows may be missing.
ALTER TABLE capture_tasks ADD COLUMN truncated INTEGER NOT NULL DEFAULT 0;
-- Rows in the result table (or chart points for an insight tab), when the task returned any.
ALTER TABLE capture_tasks ADD COLUMN row_count INTEGER;

-- Requests sent to Studio by the run, retries and resumes included.
ALTER TABLE capture_runs ADD COLUMN requests INTEGER NOT NULL DEFAULT 0;
