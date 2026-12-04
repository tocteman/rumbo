CREATE TABLE `vehicle_valuations` (
	`id` integer PRIMARY KEY,
	`vehicle_id` integer NOT NULL,
	`value_cents` integer NOT NULL,
	`valued_on` text NOT NULL,
	`confidence` text NOT NULL,
	`method` text NOT NULL,
	`source` text NOT NULL,
	`source_url` text,
	`notes` text NOT NULL,
	`created_by_id` integer,
	`created_at` text NOT NULL,
	CONSTRAINT `fk_vehicle_valuations_vehicle_id_vehicles_id_fk` FOREIGN KEY (`vehicle_id`) REFERENCES `vehicles`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_vehicle_valuations_created_by_id_users_id_fk` FOREIGN KEY (`created_by_id`) REFERENCES `users`(`id`)
);
--> statement-breakpoint
CREATE INDEX `ix_vehicle_valuations_vehicle_id_valued_on` ON `vehicle_valuations` (`vehicle_id`,`valued_on`);