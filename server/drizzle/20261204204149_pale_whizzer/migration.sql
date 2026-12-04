CREATE TABLE `ocr_extractions` (
	`id` integer PRIMARY KEY,
	`attachment_id` integer NOT NULL,
	`work_order_id` integer,
	`status` text NOT NULL,
	`document_type` text NOT NULL,
	`model` text NOT NULL,
	`raw_json` text NOT NULL,
	`confidence_json` text NOT NULL,
	`warnings_json` text NOT NULL,
	`cost_micros` integer NOT NULL,
	`duration_ms` integer NOT NULL,
	`created_by_id` integer NOT NULL,
	`created_at` text NOT NULL,
	`confirmed_at` text,
	CONSTRAINT `fk_ocr_extractions_attachment_id_attachments_id_fk` FOREIGN KEY (`attachment_id`) REFERENCES `attachments`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_ocr_extractions_work_order_id_work_orders_id_fk` FOREIGN KEY (`work_order_id`) REFERENCES `work_orders`(`id`) ON DELETE SET NULL,
	CONSTRAINT `fk_ocr_extractions_created_by_id_users_id_fk` FOREIGN KEY (`created_by_id`) REFERENCES `users`(`id`)
);
--> statement-breakpoint
CREATE TABLE `suppliers` (
	`id` integer PRIMARY KEY,
	`name` text NOT NULL UNIQUE,
	`ruc` text UNIQUE,
	`address` text NOT NULL,
	`phone` text NOT NULL,
	`active` integer NOT NULL,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `work_order_lines` (
	`id` integer PRIMARY KEY,
	`work_order_id` integer NOT NULL,
	`position` integer NOT NULL,
	`kind` text NOT NULL,
	`description` text NOT NULL,
	`quantity` real NOT NULL,
	`unit_price_cents` integer NOT NULL,
	`total_cents` integer NOT NULL,
	CONSTRAINT `fk_work_order_lines_work_order_id_work_orders_id_fk` FOREIGN KEY (`work_order_id`) REFERENCES `work_orders`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
ALTER TABLE `work_orders` ADD `supplier_id` integer REFERENCES suppliers(id);--> statement-breakpoint
ALTER TABLE `work_orders` ADD `document_type` text;--> statement-breakpoint
ALTER TABLE `work_orders` ADD `document_number` text;--> statement-breakpoint
ALTER TABLE `work_orders` ADD `document_date` text;--> statement-breakpoint
ALTER TABLE `work_orders` ADD `document_subtotal_cents` integer;--> statement-breakpoint
ALTER TABLE `work_orders` ADD `document_tax_cents` integer;--> statement-breakpoint
ALTER TABLE `work_orders` ADD `document_total_cents` integer;--> statement-breakpoint
ALTER TABLE `work_orders` ADD `observations` text DEFAULT '' NOT NULL;--> statement-breakpoint
CREATE INDEX `ix_ocr_extractions_attachment_id` ON `ocr_extractions` (`attachment_id`);--> statement-breakpoint
CREATE INDEX `ix_ocr_extractions_status` ON `ocr_extractions` (`status`);--> statement-breakpoint
CREATE INDEX `ix_ocr_extractions_work_order_id` ON `ocr_extractions` (`work_order_id`);--> statement-breakpoint
CREATE INDEX `ix_suppliers_name` ON `suppliers` (`name`);--> statement-breakpoint
CREATE INDEX `ix_work_order_lines_work_order_id` ON `work_order_lines` (`work_order_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `ux_work_orders_supplier_document` ON `work_orders` (`supplier_id`,`document_number`);