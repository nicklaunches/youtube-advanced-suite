-- Schema version 8: the process that runs a capture, so a run started in another process (a terminal capture while
-- the dashboard is open) shows as running, and a run whose process stopped without ending it is marked failed instead
-- of staying "running" for ever. Null for runs stored before this version.

ALTER TABLE capture_runs ADD COLUMN owner_pid INTEGER;
