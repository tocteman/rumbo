CREATE TABLE `valuation_comparables` (
	`id` integer PRIMARY KEY,
	`valuation_id` integer NOT NULL,
	`source` text NOT NULL,
	`listing_id` text,
	`url` text NOT NULL,
	`price_cents` integer NOT NULL,
	`observed_on` text NOT NULL,
	`model_variant` text NOT NULL,
	`year` integer NOT NULL,
	`odometer_km` integer,
	`city` text NOT NULL,
	CONSTRAINT `fk_valuation_comparables_valuation_id_vehicle_valuations_id_fk` FOREIGN KEY (`valuation_id`) REFERENCES `vehicle_valuations`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `vehicle_valuations` (
	`id` integer PRIMARY KEY,
	`vehicle_id` integer NOT NULL,
	`amount_cents` integer NOT NULL,
	`valued_on` text NOT NULL,
	`method` text NOT NULL,
	`status` text DEFAULT 'provisional' NOT NULL,
	`notes` text NOT NULL,
	`odometer_km` integer NOT NULL,
	`vehicle_status` text NOT NULL,
	`base` text NOT NULL,
	`import_key` text UNIQUE,
	`created_by` integer,
	`created_at` text NOT NULL,
	CONSTRAINT `fk_vehicle_valuations_vehicle_id_vehicles_id_fk` FOREIGN KEY (`vehicle_id`) REFERENCES `vehicles`(`id`) ON DELETE RESTRICT,
	CONSTRAINT `fk_vehicle_valuations_created_by_users_id_fk` FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON DELETE SET NULL
);
--> statement-breakpoint
CREATE INDEX `ix_valuation_comparables_valuation` ON `valuation_comparables` (`valuation_id`);--> statement-breakpoint
CREATE INDEX `ix_vehicle_valuations_vehicle_date` ON `vehicle_valuations` (`vehicle_id`,`valued_on`);