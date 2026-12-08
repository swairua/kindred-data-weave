-- Lab policy fields shown in Settings → Automation:
-- how long samples are kept, target turnaround, and cube test ages.
ALTER TABLE `automation_settings`
  ADD COLUMN IF NOT EXISTS `target_turnaround_days` INT DEFAULT 7,
  ADD COLUMN IF NOT EXISTS `cube_test_ages` VARCHAR(50) DEFAULT '7,28';
