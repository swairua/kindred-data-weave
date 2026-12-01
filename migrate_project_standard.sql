-- One-time migration: per-project engineering standard.
-- Apply to the live MySQL database (same place api.php connects).
-- Existing projects get NULL and keep today's calculation behaviour.
--
-- If MySQL returns error 1060 (Duplicate column name 'standard'), the column is
-- ALREADY present in your live schema - the migration has effectively been
-- applied; do NOT re-run it. Verify with:
--   SHOW COLUMNS FROM `projects` LIKE 'standard';
-- MySQL 8 has no "ADD COLUMN IF NOT EXISTS", so re-running this file once the
-- column exists fails harmlessly with 1060 and changes nothing.
ALTER TABLE `projects`
  ADD COLUMN `standard` varchar(50) DEFAULT NULL AFTER `test_type`;
