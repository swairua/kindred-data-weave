-- Quotations, invoices and price list move from per-browser localStorage to the
-- remote MySQL database. Everything is stored server-side, shared by all users.
-- Run once in phpMyAdmin / MySQL CLI. Safe to re-run: nothing is dropped,
-- CREATE TABLE IF NOT EXISTS + INSERT IGNORE keep existing data intact.

-- ---------------------------------------------------------------- quotations
CREATE TABLE IF NOT EXISTS `quotations` (
  `id` VARCHAR(64) NOT NULL,
  `payload_json` LONGTEXT NOT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_quotations_updated` (`updated_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- ------------------------------------------------------------------ invoices
CREATE TABLE IF NOT EXISTS `invoices` (
  `id` VARCHAR(64) NOT NULL,
  `payload_json` LONGTEXT NOT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_invoices_updated` (`updated_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- ---------------------------------------------------------- quotation prices
CREATE TABLE IF NOT EXISTS `quotation_price_list` (
  `id` VARCHAR(64) NOT NULL,
  `payload_json` LONGTEXT NOT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_price_list_updated` (`updated_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Seed price list from the application defaults. INSERT IGNORE keeps any
-- prices already edited on the live server. (Sample rates, all KSh.)
INSERT IGNORE INTO `quotation_price_list` (`id`, `payload_json`) VALUES
  ('pl-auguring',    '{"id":"pl-auguring","group":"Field works","description":"Auguring and coring through overburden from 0–2m, inclusive of SPT and U100 sampling","unit":"Lm","rate":100}'),
  ('pl-drill-2-10',  '{"id":"pl-drill-2-10","group":"Field works","description":"Drilling and coring through 2–10m","unit":"Lm","rate":100}'),
  ('pl-drill-10-20', '{"id":"pl-drill-10-20","group":"Field works","description":"Drilling and coring through 10–20m","unit":"Lm","rate":100}'),
  ('pl-logging',     '{"id":"pl-logging","group":"Field works","description":"Geological logging of borehole profiles","unit":"Item","rate":100}'),
  ('pl-rig-setup',   '{"id":"pl-rig-setup","group":"Field works","description":"Set up of rig on each borehole position","unit":"Item","rate":100}'),
  ('pl-point-load',  '{"id":"pl-point-load","group":"Laboratory: rock","description":"Point load","unit":"No","rate":100}'),
  ('pl-rmr',         '{"id":"pl-rmr","group":"Laboratory: rock","description":"Rock mass classification for the core recovery","unit":"No","rate":100}'),
  ('pl-ucs',         '{"id":"pl-ucs","group":"Laboratory: rock","description":"UCS","unit":"No","rate":100}'),
  ('pl-atterberg',   '{"id":"pl-atterberg","group":"Laboratory: soil","description":"Atterberg limits","unit":"No","rate":100}'),
  ('pl-bulk-density','{"id":"pl-bulk-density","group":"Laboratory: soil","description":"Bulk density","unit":"No","rate":100}'),
  ('pl-direct-shear','{"id":"pl-direct-shear","group":"Laboratory: soil","description":"Direct shear","unit":"No","rate":100}'),
  ('pl-sieve',       '{"id":"pl-sieve","group":"Laboratory: soil","description":"Sieve analysis","unit":"No","rate":100}'),
  ('pl-schmidt',     '{"id":"pl-schmidt","group":"NDT (per test location)","description":"Schmidt hammer tests (per test location)","unit":"No","rate":100}'),
  ('pl-ultrasonic',  '{"id":"pl-ultrasonic","group":"NDT (per test location)","description":"Ultrasonic test (per test location)","unit":"No","rate":100}');

-- Grant access for existing non-admin users? Admin (user id=1) always works.
-- Uncomment to grant every user quotations access:
-- INSERT INTO `user_allowed_tables` (`user_id`, `table_name`)
--   SELECT `id`, 'quotations' FROM `users` WHERE `id` <> 1
--   ON DUPLICATE KEY UPDATE `table_name` = `table_name`;
