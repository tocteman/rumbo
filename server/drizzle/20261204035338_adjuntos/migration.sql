CREATE TABLE `attachments` (
	`id` integer PRIMARY KEY,
	`work_order_id` integer,
	`filename` text NOT NULL,
	`content_type` text NOT NULL,
	`size_bytes` integer NOT NULL,
	`sha256` text NOT NULL,
	`data` blob NOT NULL,
	`uploaded_by` integer NOT NULL,
	`created_at` text NOT NULL,
	CONSTRAINT `fk_attachments_work_order_id_work_orders_id_fk` FOREIGN KEY (`work_order_id`) REFERENCES `work_orders`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_attachments_uploaded_by_users_id_fk` FOREIGN KEY (`uploaded_by`) REFERENCES `users`(`id`)
);
--> statement-breakpoint
CREATE INDEX `ix_attachments_work_order_id` ON `attachments` (`work_order_id`);--> statement-breakpoint
CREATE INDEX `ix_attachments_uploaded_by` ON `attachments` (`uploaded_by`);