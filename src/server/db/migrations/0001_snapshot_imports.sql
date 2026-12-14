CREATE TABLE `snapshot_imports` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` text NOT NULL,
	`file_name` text NOT NULL,
	`snapshot_date` text NOT NULL,
	`account_count` integer NOT NULL,
	`status` text NOT NULL,
	`undone_at` text,
	`seen_json` text NOT NULL,
	`undo_json` text NOT NULL
);
--> statement-breakpoint
ALTER TABLE `import_batches` ADD `snapshot_import_id` text REFERENCES snapshot_imports(id);--> statement-breakpoint
ALTER TABLE `transactions` ADD `file_category_id` text;--> statement-breakpoint
-- The one-time ChatGPT load marked categories you had confirmed there as "user". Rows untouched since then still hold the file's category.
UPDATE `transactions` SET `file_category_id` = `category_id` WHERE `import_batch_id` IS NOT NULL AND (`category_source` = 'import' OR (`category_source` = 'user' AND `updated_at` = `created_at`));
