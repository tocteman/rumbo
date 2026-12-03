CREATE TABLE `assignments` (
	`id` integer PRIMARY KEY,
	`driver_id` integer NOT NULL,
	`vehicle_id` integer NOT NULL,
	`starts_on` text NOT NULL,
	`ends_on` text,
	`created_at` text NOT NULL,
	CONSTRAINT `fk_assignments_driver_id_drivers_id_fk` FOREIGN KEY (`driver_id`) REFERENCES `drivers`(`id`),
	CONSTRAINT `fk_assignments_vehicle_id_vehicles_id_fk` FOREIGN KEY (`vehicle_id`) REFERENCES `vehicles`(`id`)
);
--> statement-breakpoint
CREATE TABLE `drivers` (
	`id` integer PRIMARY KEY,
	`first_name` text NOT NULL,
	`last_name` text NOT NULL,
	`cedula` text NOT NULL UNIQUE,
	`phone` text NOT NULL,
	`license_type` text NOT NULL,
	`license_expires_on` text NOT NULL,
	`base` text NOT NULL,
	`active` integer NOT NULL,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `maintenance_plans` (
	`id` integer PRIMARY KEY,
	`vehicle_id` integer NOT NULL,
	`kind` text NOT NULL,
	`interval_km` integer,
	`interval_months` integer,
	`last_done_on` text NOT NULL,
	`last_done_km` integer NOT NULL,
	`created_at` text NOT NULL,
	CONSTRAINT `fk_maintenance_plans_vehicle_id_vehicles_id_fk` FOREIGN KEY (`vehicle_id`) REFERENCES `vehicles`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `maintenance_records` (
	`id` integer PRIMARY KEY,
	`plan_id` integer,
	`vehicle_id` integer NOT NULL,
	`kind` text NOT NULL,
	`performed_on` text NOT NULL,
	`odometer_km` integer NOT NULL,
	`shop` text NOT NULL,
	`cost_cents` integer NOT NULL,
	`notes` text NOT NULL,
	`created_at` text NOT NULL,
	CONSTRAINT `fk_maintenance_records_plan_id_maintenance_plans_id_fk` FOREIGN KEY (`plan_id`) REFERENCES `maintenance_plans`(`id`) ON DELETE SET NULL,
	CONSTRAINT `fk_maintenance_records_vehicle_id_vehicles_id_fk` FOREIGN KEY (`vehicle_id`) REFERENCES `vehicles`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `odometer_readings` (
	`id` integer PRIMARY KEY,
	`vehicle_id` integer NOT NULL,
	`reading_km` integer NOT NULL,
	`recorded_at` text NOT NULL,
	`source` text NOT NULL,
	CONSTRAINT `fk_odometer_readings_vehicle_id_vehicles_id_fk` FOREIGN KEY (`vehicle_id`) REFERENCES `vehicles`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `sessions` (
	`token` text PRIMARY KEY NOT NULL,
	`user_id` integer NOT NULL,
	`created_at` text NOT NULL,
	`last_seen_at` text NOT NULL,
	`expires_at` text NOT NULL,
	CONSTRAINT `fk_sessions_user_id_users_id_fk` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `trip_events` (
	`id` integer PRIMARY KEY,
	`trip_id` integer NOT NULL,
	`kind` text NOT NULL,
	`occurred_at` text NOT NULL,
	`place` text NOT NULL,
	`detail` text NOT NULL,
	`delay_minutes` integer,
	`cleared_at` text,
	CONSTRAINT `fk_trip_events_trip_id_trips_id_fk` FOREIGN KEY (`trip_id`) REFERENCES `trips`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `trip_positions` (
	`id` integer PRIMARY KEY,
	`trip_id` integer NOT NULL,
	`recorded_at` text NOT NULL,
	`lat` real NOT NULL,
	`lon` real NOT NULL,
	`km` real NOT NULL,
	`speed_kmh` real NOT NULL,
	CONSTRAINT `fk_trip_positions_trip_id_trips_id_fk` FOREIGN KEY (`trip_id`) REFERENCES `trips`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `trips` (
	`id` integer PRIMARY KEY,
	`vehicle_id` integer NOT NULL,
	`driver_id` integer NOT NULL,
	`origin` text NOT NULL,
	`destination` text NOT NULL,
	`departed_at` text NOT NULL,
	`arrived_at` text,
	`start_km` integer NOT NULL,
	`end_km` integer,
	`created_at` text NOT NULL,
	`client` text DEFAULT '' NOT NULL,
	`cargo` text DEFAULT '' NOT NULL,
	`weight_kg` integer DEFAULT 0 NOT NULL,
	CONSTRAINT `fk_trips_vehicle_id_vehicles_id_fk` FOREIGN KEY (`vehicle_id`) REFERENCES `vehicles`(`id`),
	CONSTRAINT `fk_trips_driver_id_drivers_id_fk` FOREIGN KEY (`driver_id`) REFERENCES `drivers`(`id`)
);
--> statement-breakpoint
CREATE TABLE `users` (
	`id` integer PRIMARY KEY,
	`name` text NOT NULL,
	`email` text NOT NULL UNIQUE,
	`password_hash` text NOT NULL,
	`active` integer NOT NULL,
	`created_at` text NOT NULL,
	`role` text DEFAULT 'fleet_manager' NOT NULL
);
--> statement-breakpoint
CREATE TABLE `vehicles` (
	`id` integer PRIMARY KEY,
	`plate` text NOT NULL UNIQUE,
	`make` text NOT NULL,
	`model` text NOT NULL,
	`year` integer NOT NULL,
	`type` text NOT NULL,
	`base` text NOT NULL,
	`odometer_km` integer NOT NULL,
	`status` text NOT NULL,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `work_orders` (
	`id` integer PRIMARY KEY,
	`number` integer NOT NULL UNIQUE,
	`vehicle_id` integer NOT NULL,
	`plan_id` integer,
	`description` text NOT NULL,
	`priority` text NOT NULL,
	`status` text NOT NULL,
	`assignee_id` integer,
	`labor_cents` integer NOT NULL,
	`parts_cents` integer NOT NULL,
	`opened_at` text NOT NULL,
	`started_at` text,
	`completed_at` text,
	`cancelled_at` text,
	CONSTRAINT `fk_work_orders_vehicle_id_vehicles_id_fk` FOREIGN KEY (`vehicle_id`) REFERENCES `vehicles`(`id`),
	CONSTRAINT `fk_work_orders_plan_id_maintenance_plans_id_fk` FOREIGN KEY (`plan_id`) REFERENCES `maintenance_plans`(`id`) ON DELETE SET NULL,
	CONSTRAINT `fk_work_orders_assignee_id_users_id_fk` FOREIGN KEY (`assignee_id`) REFERENCES `users`(`id`)
);
--> statement-breakpoint
CREATE INDEX `ix_assignments_driver_id` ON `assignments` (`driver_id`);--> statement-breakpoint
CREATE INDEX `ix_assignments_vehicle_id` ON `assignments` (`vehicle_id`);--> statement-breakpoint
CREATE INDEX `ix_maintenance_plans_vehicle_id` ON `maintenance_plans` (`vehicle_id`);--> statement-breakpoint
CREATE INDEX `ix_maintenance_records_plan_id` ON `maintenance_records` (`plan_id`);--> statement-breakpoint
CREATE INDEX `ix_maintenance_records_vehicle_id` ON `maintenance_records` (`vehicle_id`);--> statement-breakpoint
CREATE INDEX `ix_odometer_readings_vehicle_id` ON `odometer_readings` (`vehicle_id`);--> statement-breakpoint
CREATE INDEX `ix_sessions_user_id` ON `sessions` (`user_id`);--> statement-breakpoint
CREATE INDEX `ix_trip_events_trip_id` ON `trip_events` (`trip_id`);--> statement-breakpoint
CREATE INDEX `ix_trip_events_occurred_at` ON `trip_events` (`occurred_at`);--> statement-breakpoint
CREATE INDEX `ix_trip_positions_trip_id_recorded_at` ON `trip_positions` (`trip_id`,`recorded_at`);--> statement-breakpoint
CREATE INDEX `ix_trips_driver_id` ON `trips` (`driver_id`);--> statement-breakpoint
CREATE INDEX `ix_trips_vehicle_id` ON `trips` (`vehicle_id`);--> statement-breakpoint
CREATE INDEX `ix_work_orders_assignee_id` ON `work_orders` (`assignee_id`);--> statement-breakpoint
CREATE INDEX `ix_work_orders_vehicle_id` ON `work_orders` (`vehicle_id`);