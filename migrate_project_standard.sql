-- One-time migration: per-project engineering standard.
-- Apply to the live MySQL database (same place api.php connects).
-- Existing projects get NULL and keep today's calculation behaviour.
ALTER TABLE `projects`
  ADD COLUMN `standard` varchar(50) DEFAULT NULL AFTER `test_type`;
