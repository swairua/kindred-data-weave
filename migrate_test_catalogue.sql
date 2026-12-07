-- =============================================================================
--  Test catalogue: Soil / Concrete / Rock
--  Cransfield Geotechnical Lab
-- =============================================================================
--
--  WHAT THIS CHANGES
--  -----------------
--  The lab offers exactly twelve tests, grouped under three materials:
--
--    Soil      Atterberg Limits
--              Particle Size Distribution
--              Density/Moisture Content Relationship
--              SPT Test
--              Cone Penetration Test (CPT)
--
--    Concrete  Compressive Strength Test
--              Slump Test
--              NDT (Rebound Hammer)
--              Compressive Strength of Concrete Cores (BS EN 12504-1)
--
--    Rock      Schmidt Hammer Test
--              UCS Test
--              Point Load Test
--
--  Every other known test stays disabled. A disabled test is not offered by the
--  record wizard and is not listed in the test register or the projects list.
--
--  `sort_order` gives the order the tests appear in within their material.
--
--  RUN ORDER
--  ---------
--  This is idempotent: running it twice leaves the catalogue unchanged.
--  Uses INSERT ... ON DUPLICATE KEY UPDATE so missing rows (e.g. `cpt`) are
--  created, while existing rows are normalized.
--
-- =============================================================================

-- -----------------------------------------------------------------------------
--  Soil (enabled)
-- -----------------------------------------------------------------------------
INSERT INTO `test_definitions` (`test_key`, `name`, `category`, `sort_order`, `enabled`)
VALUES
  ('atterberg', 'Atterberg Limits', 'soil', 1, 1),
  ('grading', 'Particle Size Distribution', 'soil', 2, 1),
  ('proctor', 'Density/Moisture Content Relationship', 'soil', 3, 1),
  ('spt', 'SPT Test', 'soil', 4, 1),
  ('cpt', 'Cone Penetration Test (CPT)', 'soil', 5, 1)
ON DUPLICATE KEY UPDATE
  `name` = VALUES(`name`),
  `category` = VALUES(`category`),
  `sort_order` = VALUES(`sort_order`),
  `enabled` = VALUES(`enabled`);

-- -----------------------------------------------------------------------------
--  Concrete (enabled)
-- -----------------------------------------------------------------------------
INSERT INTO `test_definitions` (`test_key`, `name`, `category`, `sort_order`, `enabled`)
VALUES
  ('compressive', 'Compressive Strength Test', 'concrete', 1, 1),
  ('slump', 'Slump Test', 'concrete', 2, 1),
  ('ndt', 'NDT (Rebound Hammer)', 'concrete', 3, 1),
  ('coring', 'Compressive Strength of Concrete Cores (BS EN 12504-1)', 'concrete', 4, 1)
ON DUPLICATE KEY UPDATE
  `name` = VALUES(`name`),
  `category` = VALUES(`category`),
  `sort_order` = VALUES(`sort_order`),
  `enabled` = VALUES(`enabled`);

-- -----------------------------------------------------------------------------
--  Rock (enabled)
-- -----------------------------------------------------------------------------
INSERT INTO `test_definitions` (`test_key`, `name`, `category`, `sort_order`, `enabled`)
VALUES
  ('schmidt_rock', 'Schmidt Hammer Test', 'rock', 1, 1),
  ('ucs', 'UCS Test', 'rock', 2, 1),
  ('pointload', 'Point Load Test', 'rock', 3, 1)
ON DUPLICATE KEY UPDATE
  `name` = VALUES(`name`),
  `category` = VALUES(`category`),
  `sort_order` = VALUES(`sort_order`),
  `enabled` = VALUES(`enabled`);

-- -----------------------------------------------------------------------------
--  Known legacy/disabled tests
-- -----------------------------------------------------------------------------
INSERT INTO `test_definitions` (`test_key`, `name`, `category`, `sort_order`, `enabled`)
VALUES
  ('cbr', 'CBR Test', 'soil', 99, 0),
  ('shear', 'Shear Test', 'soil', 99, 0),
  ('consolidation', 'Consolidation Test', 'soil', 99, 0),
  ('upvt', 'UPVT Test', 'concrete', 99, 0),
  ('cubes', 'Concrete Cubes Test', 'concrete', 99, 0),
  ('porosity', 'Porosity Test', 'rock', 99, 0),
  ('dcp', 'DCP Test', 'special', 99, 0),
  ('schmidt', 'Schmidt Hammer Test', 'concrete', 99, 0)
ON DUPLICATE KEY UPDATE
  `name` = VALUES(`name`),
  `category` = VALUES(`category`),
  `sort_order` = VALUES(`sort_order`),
  `enabled` = VALUES(`enabled`);

-- -----------------------------------------------------------------------------
--  Safety net: disable any other test rows not in the catalogue above.
--  (Does not create rows; only normalizes unexpected extras.)
-- -----------------------------------------------------------------------------
UPDATE `test_definitions`
SET `sort_order` = 99, `enabled` = 0
WHERE `test_key` NOT IN (
  'atterberg', 'grading', 'proctor', 'spt', 'cpt',
  'compressive', 'slump', 'ndt', 'coring',
  'schmidt_rock', 'ucs', 'pointload'
);

-- -----------------------------------------------------------------------------
--  Expected result
-- -----------------------------------------------------------------------------
--  SELECT `test_key`, `name`, `category`, `sort_order`, `enabled`
--  FROM `test_definitions` ORDER BY `category`, `sort_order`, `test_key`;
--
--  12 rows with enabled = 1:
--    soil      1  atterberg     Atterberg Limits
--    soil      2  grading       Particle Size Distribution
--    soil      3  proctor       Density/Moisture Content Relationship
--    soil      4  spt           SPT Test
--    soil      5  cpt           Cone Penetration Test (CPT)
--    concrete  1  compressive   Compressive Strength Test
--    concrete  2  slump         Slump Test
--    concrete  3  ndt           NDT (Rebound Hammer)
--    concrete  4  coring        Compressive Strength of Concrete Cores (BS EN 12504-1)
--    rock      1  schmidt_rock  Schmidt Hammer Test
--    rock      2  ucs           UCS Test
--    rock      3  pointload     Point Load Test
--  Every other row: enabled = 0, sort_order = 99.
-- =============================================================================
