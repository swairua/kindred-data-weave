-- Soft-delete / restore support for projects and test results.
-- Safe to re-run.

SET @db := DATABASE();

-- projects.deleted_at
SET @col_exists := (
  SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS
  WHERE TABLE_SCHEMA = @db AND TABLE_NAME = 'projects' AND COLUMN_NAME = 'deleted_at'
);
SET @sql := IF(@col_exists = 0,
  'ALTER TABLE `projects` ADD COLUMN `deleted_at` DATETIME NULL DEFAULT NULL',
  'SELECT "projects.deleted_at already exists"'
);
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @idx_exists := (
  SELECT COUNT(*) FROM INFORMATION_SCHEMA.STATISTICS
  WHERE TABLE_SCHEMA = @db AND TABLE_NAME = 'projects' AND INDEX_NAME = 'idx_projects_deleted_at'
);
SET @sql := IF(@idx_exists = 0,
  'CREATE INDEX `idx_projects_deleted_at` ON `projects` (`deleted_at`)',
  'SELECT "idx_projects_deleted_at already exists"'
);
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- test_results.deleted_at
SET @col_exists := (
  SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS
  WHERE TABLE_SCHEMA = @db AND TABLE_NAME = 'test_results' AND COLUMN_NAME = 'deleted_at'
);
SET @sql := IF(@col_exists = 0,
  'ALTER TABLE `test_results` ADD COLUMN `deleted_at` DATETIME NULL DEFAULT NULL',
  'SELECT "test_results.deleted_at already exists"'
);
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @idx_exists := (
  SELECT COUNT(*) FROM INFORMATION_SCHEMA.STATISTICS
  WHERE TABLE_SCHEMA = @db AND TABLE_NAME = 'test_results' AND INDEX_NAME = 'idx_test_results_deleted_at'
);
SET @sql := IF(@idx_exists = 0,
  'CREATE INDEX `idx_test_results_deleted_at` ON `test_results` (`deleted_at`)',
  'SELECT "idx_test_results_deleted_at already exists"'
);
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;
