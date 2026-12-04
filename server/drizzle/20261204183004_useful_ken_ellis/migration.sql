CREATE TABLE `vehicle_valuations` (
	`id` integer PRIMARY KEY,
	`vehicle_id` integer NOT NULL,
	`estimated_value_cents` integer NOT NULL,
	`valued_on` text NOT NULL,
	`odometer_km` integer NOT NULL,
	`confidence` text NOT NULL,
	`method` text NOT NULL,
	`notes` text NOT NULL,
	`created_at` text NOT NULL,
	CONSTRAINT `fk_vehicle_valuations_vehicle_id_vehicles_id_fk` FOREIGN KEY (`vehicle_id`) REFERENCES `vehicles`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE INDEX `ix_vehicle_valuations_vehicle_id_valued_on` ON `vehicle_valuations` (`vehicle_id`,`valued_on`);