-- Test result workflow: Received -> Tested -> Checked -> Approved
-- Run once against each database. Safe to re-run.
ALTER TABLE `test_results`
  MODIFY COLUMN `status` ENUM(
    'not-started','in-progress','completed',
    'received','tested','checked','approved'
  ) NOT NULL DEFAULT 'not-started',
  ADD COLUMN IF NOT EXISTS `checked_by` VARCHAR(255) DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS `checked_at` DATETIME DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS `approved_by` VARCHAR(255) DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS `approved_at` DATETIME DEFAULT NULL;

-- Staff roles used to enforce "the person who tested cannot check the same record".
CREATE TABLE IF NOT EXISTS `staff_roles` (
  `id` INT UNSIGNED NOT NULL AUTO_INCREMENT,
  `user_id` INT UNSIGNED NOT NULL,
  `role` ENUM('technician','checker','signatory') NOT NULL DEFAULT 'technician',
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_staff_roles_user` (`user_id`)
);
