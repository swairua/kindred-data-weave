-- Test result workflow for the live MySQL database (phpMyAdmin / MySQL CLI).
-- MySQL has no "ADD COLUMN IF NOT EXISTS": if a statement fails with error 1060
-- (Duplicate column name), that column is already there - continue with the
-- next statement. Safe to re-run; nothing is dropped or overwritten.

-- 1. Workflow status values on test_results.
ALTER TABLE `test_results`
  MODIFY COLUMN `status` ENUM(
    'not-started','in-progress','completed',
    'received','tested','checked','approved'
  ) NOT NULL DEFAULT 'not-started';

-- 2. Checker/approver stamp columns (ignore error 1060 on re-run).
ALTER TABLE `test_results` ADD COLUMN `checked_by` VARCHAR(255) DEFAULT NULL;
ALTER TABLE `test_results` ADD COLUMN `checked_at` DATETIME DEFAULT NULL;
ALTER TABLE `test_results` ADD COLUMN `approved_by` VARCHAR(255) DEFAULT NULL;
ALTER TABLE `test_results` ADD COLUMN `approved_at` DATETIME DEFAULT NULL;

-- 3. Staff roles used by api.php to gate workflow stages:
--    technician -> may mark records tested
--    checker    -> may mark checked (cannot check own record)
--    signatory  -> may approve
--    (admin user id=1 bypasses all role checks)
CREATE TABLE IF NOT EXISTS `staff_roles` (
  `id` INT UNSIGNED NOT NULL AUTO_INCREMENT,
  `user_id` INT UNSIGNED NOT NULL,
  `role` ENUM('technician','checker','signatory') NOT NULL DEFAULT 'technician',
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_staff_roles_user` (`user_id`)
);

-- 4. Optional: promote existing users. Adjust ids as needed.
-- INSERT INTO `staff_roles` (`user_id`, `role`) VALUES (2, 'checker'), (3, 'signatory')
--   ON DUPLICATE KEY UPDATE `role` = VALUES(`role`);
