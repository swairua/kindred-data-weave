-- Per-user remote drafts: unsaved in-progress test form scratch that used to
-- live only in browser localStorage (`lab_draft:*`). Run on remote MySQL.
-- Safe to re-run. Admin id=1 and all signed-in users can use it; no per-table
-- grant is needed because api.php checks auth only for draftget/draftsave/
-- draftdelete. Transient per-tab sessionStorage scratch is intentionally NOT
-- migrated; session auth tokens are intentionally NOT persisted remotely.

CREATE TABLE IF NOT EXISTS `user_drafts` (
  `id` INT UNSIGNED NOT NULL AUTO_INCREMENT,
  `user_id` INT UNSIGNED NOT NULL,
  `draft_key` VARCHAR(191) NOT NULL,
  `payload_json` LONGTEXT NOT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_user_drafts_user_key` (`user_id`, `draft_key`),
  KEY `idx_user_drafts_key` (`draft_key`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
