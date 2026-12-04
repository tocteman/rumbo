CREATE TABLE `ocr_documents` (
	`id` integer PRIMARY KEY,
	`original_name` text NOT NULL,
	`stored_path` text NOT NULL UNIQUE,
	`mime_type` text NOT NULL,
	`size_bytes` integer NOT NULL,
	`status` text NOT NULL,
	`extracted_json` text DEFAULT '{}' NOT NULL,
	`confidence` text,
	`vehicle_id` integer,
	`work_order_id` integer,
	`created_by` integer NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	CONSTRAINT `fk_ocr_documents_vehicle_id_vehicles_id_fk` FOREIGN KEY (`vehicle_id`) REFERENCES `vehicles`(`id`),
	CONSTRAINT `fk_ocr_documents_work_order_id_work_orders_id_fk` FOREIGN KEY (`work_order_id`) REFERENCES `work_orders`(`id`),
	CONSTRAINT `fk_ocr_documents_created_by_users_id_fk` FOREIGN KEY (`created_by`) REFERENCES `users`(`id`)
);
--> statement-breakpoint
CREATE INDEX `ix_ocr_documents_status` ON `ocr_documents` (`status`);--> statement-breakpoint
CREATE INDEX `ix_ocr_documents_vehicle_id` ON `ocr_documents` (`vehicle_id`);--> statement-breakpoint
CREATE INDEX `ix_ocr_documents_work_order_id` ON `ocr_documents` (`work_order_id`);