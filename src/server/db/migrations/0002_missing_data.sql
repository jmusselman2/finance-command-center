CREATE TABLE `rejected_transfer_pairs` (
	`first_key` text NOT NULL,
	`second_key` text NOT NULL,
	`created_at` text NOT NULL,
	PRIMARY KEY(`first_key`, `second_key`)
);
--> statement-breakpoint
ALTER TABLE `import_batches` ADD `covers_from` text;--> statement-breakpoint
ALTER TABLE `import_batches` ADD `covers_through` text;--> statement-breakpoint
ALTER TABLE `transactions` ADD `irregular_source` text;--> statement-breakpoint
ALTER TABLE `transactions` ADD `irregular_review_pending` integer DEFAULT false NOT NULL;--> statement-breakpoint
UPDATE `transactions` SET `irregular_source` = 'user', `irregular_review_pending` = 1 WHERE `irregular` = 1;