ALTER TABLE `vehicles` ADD `vin` text;--> statement-breakpoint
CREATE UNIQUE INDEX `vehicles_vin_unique` ON `vehicles` (`vin`);