CREATE TABLE `vehicle_valuations` (
	`id` integer PRIMARY KEY,
	`vehicle_id` integer NOT NULL,
	`valued_on` text NOT NULL,
	`market_value_cents` integer NOT NULL,
	`odometer_km` integer NOT NULL,
	`status` text NOT NULL,
	`method` text NOT NULL,
	`confidence` text NOT NULL,
	`comparables_count` integer DEFAULT 0 NOT NULL,
	`source` text DEFAULT '' NOT NULL,
	`notes` text DEFAULT '' NOT NULL,
	`created_at` text NOT NULL,
	CONSTRAINT `fk_vehicle_valuations_vehicle_id_vehicles_id_fk` FOREIGN KEY (`vehicle_id`) REFERENCES `vehicles`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE INDEX `ix_vehicle_valuations_vehicle_id` ON `vehicle_valuations` (`vehicle_id`);--> statement-breakpoint
CREATE INDEX `ix_vehicle_valuations_valued_on` ON `vehicle_valuations` (`valued_on`);--> statement-breakpoint
CREATE UNIQUE INDEX `ux_vehicle_valuations_vehicle_day` ON `vehicle_valuations` (`vehicle_id`,`valued_on`);