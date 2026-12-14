CREATE TABLE `account_balances` (
	`account_id` text PRIMARY KEY NOT NULL,
	`amount_cents` integer,
	`unknown_reason` text,
	`available_cents` integer,
	`includes_pending` integer DEFAULT true NOT NULL,
	`source` text NOT NULL,
	`as_of` text NOT NULL,
	`retrieved_at` text NOT NULL,
	`confidence` text NOT NULL,
	`evidence_note` text,
	FOREIGN KEY (`account_id`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `account_terms` (
	`id` text PRIMARY KEY NOT NULL,
	`account_id` text NOT NULL,
	`key` text NOT NULL,
	`rate_bps` integer,
	`amount_cents` integer,
	`date_value` text,
	`int_value` integer,
	`text_value` text,
	`label` text,
	`status` text DEFAULT 'active' NOT NULL,
	`is_demo` integer DEFAULT false NOT NULL,
	`source` text NOT NULL,
	`as_of` text NOT NULL,
	`retrieved_at` text NOT NULL,
	`confidence` text NOT NULL,
	`evidence_note` text,
	FOREIGN KEY (`account_id`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `account_terms_account` ON `account_terms` (`account_id`,`key`);--> statement-breakpoint
CREATE TABLE `accounts` (
	`id` text PRIMARY KEY NOT NULL,
	`institution_id` text,
	`institution_name` text NOT NULL,
	`provider_account_id` text,
	`config_key` text,
	`name` text NOT NULL,
	`official_name` text,
	`mask` text,
	`type` text NOT NULL,
	`subtype` text,
	`role` text NOT NULL,
	`side` text NOT NULL,
	`is_manual` integer NOT NULL,
	`include_in_safe_to_spend` integer DEFAULT false NOT NULL,
	`include_in_emergency_reserve` integer DEFAULT false NOT NULL,
	`link_prompt` integer DEFAULT false NOT NULL,
	`superseded_by_account_id` text,
	`retired_at` text,
	`notes` text,
	`sort_order` integer DEFAULT 0 NOT NULL,
	`is_demo` integer DEFAULT false NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`institution_id`) REFERENCES `institutions`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `accounts_provider_account_id` ON `accounts` (`provider_account_id`);--> statement-breakpoint
CREATE TABLE `balance_snapshots` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`account_id` text NOT NULL,
	`date` text NOT NULL,
	`amount_cents` integer,
	`source` text NOT NULL,
	`confidence` text NOT NULL,
	`retrieved_at` text NOT NULL,
	FOREIGN KEY (`account_id`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `balance_snapshots_account_date` ON `balance_snapshots` (`account_id`,`date`);--> statement-breakpoint
CREATE TABLE `budgets` (
	`id` text PRIMARY KEY NOT NULL,
	`month` text NOT NULL,
	`category_id` text NOT NULL,
	`amount_cents` integer NOT NULL,
	`rollover` integer DEFAULT false NOT NULL,
	FOREIGN KEY (`category_id`) REFERENCES `categories`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `budgets_month_category` ON `budgets` (`month`,`category_id`);--> statement-breakpoint
CREATE TABLE `categories` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`group_name` text NOT NULL,
	`treatment` text NOT NULL,
	`color_index` integer,
	`icon` text NOT NULL,
	`is_essential` integer DEFAULT false NOT NULL,
	`is_giving` integer DEFAULT false NOT NULL,
	`is_system` integer DEFAULT false NOT NULL,
	`sort_order` integer DEFAULT 0 NOT NULL,
	`archived` integer DEFAULT false NOT NULL
);
--> statement-breakpoint
CREATE TABLE `goal_contributions` (
	`id` text PRIMARY KEY NOT NULL,
	`goal_id` text NOT NULL,
	`date` text NOT NULL,
	`amount_cents` integer NOT NULL,
	`note` text,
	FOREIGN KEY (`goal_id`) REFERENCES `goals`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `goals` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`kind` text NOT NULL,
	`target_cents` integer,
	`target_date` text,
	`linked_account_ids_json` text DEFAULT '[]' NOT NULL,
	`linked_sinking_fund_id` text,
	`start_date` text NOT NULL,
	`start_cents` integer,
	`notes` text,
	`sort_order` integer DEFAULT 0 NOT NULL,
	`is_demo` integer DEFAULT false NOT NULL,
	FOREIGN KEY (`linked_sinking_fund_id`) REFERENCES `sinking_funds`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `holdings` (
	`id` text PRIMARY KEY NOT NULL,
	`account_id` text NOT NULL,
	`symbol` text,
	`name` text NOT NULL,
	`security_type` text NOT NULL,
	`quantity` text NOT NULL,
	`price_dollars` text,
	`price_as_of` text,
	`value_cents` integer NOT NULL,
	`cost_basis_cents` integer,
	`source` text NOT NULL,
	`retrieved_at` text NOT NULL,
	`is_demo` integer DEFAULT false NOT NULL,
	FOREIGN KEY (`account_id`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `import_batches` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` text NOT NULL,
	`file_name` text NOT NULL,
	`format` text NOT NULL,
	`account_id` text NOT NULL,
	`row_count` integer NOT NULL,
	`duplicate_count` integer NOT NULL,
	`status` text NOT NULL,
	`undone_at` text,
	FOREIGN KEY (`account_id`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `import_mappings` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`config_json` text NOT NULL,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `institutions` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`provider` text NOT NULL,
	`provider_item_id` text,
	`provider_institution_id` text,
	`access_token_encrypted` text,
	`cursor` text,
	`status` text DEFAULT 'never_synced' NOT NULL,
	`status_message` text,
	`last_successful_sync_at` text,
	`last_attempt_at` text,
	`is_demo` integer DEFAULT false NOT NULL,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `merchant_rules` (
	`id` text PRIMARY KEY NOT NULL,
	`match_type` text NOT NULL,
	`pattern` text NOT NULL,
	`category_id` text NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`category_id`) REFERENCES `categories`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `promos` (
	`id` text PRIMARY KEY NOT NULL,
	`account_id` text NOT NULL,
	`kind` text NOT NULL,
	`rate_bps` integer NOT NULL,
	`started_on` text,
	`expires_on` text NOT NULL,
	`original_amount_cents` integer NOT NULL,
	`fee_cents` integer DEFAULT 0 NOT NULL,
	`remaining_cents` integer,
	`remaining_as_of` text,
	`remaining_confidence` text,
	`post_promo_apr_bps` integer,
	`planned_monthly_payment_cents` integer,
	`evidence_note` text,
	`is_demo` integer DEFAULT false NOT NULL,
	FOREIGN KEY (`account_id`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `recurring_decisions` (
	`merchant_key` text PRIMARY KEY NOT NULL,
	`status` text NOT NULL,
	`acknowledged_amount_cents` integer,
	`decided_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `reviews` (
	`id` text PRIMARY KEY NOT NULL,
	`week_start` text NOT NULL,
	`week_end` text NOT NULL,
	`created_at` text NOT NULL,
	`completed_at` text,
	`actions_json` text DEFAULT '[]' NOT NULL,
	`balances_json` text DEFAULT '{}' NOT NULL
);
--> statement-breakpoint
CREATE TABLE `saved_views` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`filters_json` text NOT NULL,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `settings` (
	`key` text PRIMARY KEY NOT NULL,
	`value_json` text NOT NULL,
	`updated_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL
);
--> statement-breakpoint
CREATE TABLE `sinking_funds` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`category_id` text,
	`target_cents` integer,
	`target_note` text,
	`due_date` text,
	`cadence_months` integer,
	`start_date` text NOT NULL,
	`linked_account_id` text,
	`is_demo` integer DEFAULT false NOT NULL,
	FOREIGN KEY (`category_id`) REFERENCES `categories`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`linked_account_id`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `transactions` (
	`id` text PRIMARY KEY NOT NULL,
	`account_id` text NOT NULL,
	`provider_transaction_id` text,
	`pending` integer DEFAULT false NOT NULL,
	`date` text NOT NULL,
	`authorized_date` text,
	`amount_cents` integer NOT NULL,
	`merchant_name` text NOT NULL,
	`description` text NOT NULL,
	`category_id` text,
	`category_source` text,
	`provider_category` text,
	`parent_id` text,
	`is_split_parent` integer DEFAULT false NOT NULL,
	`transfer_match_id` text,
	`irregular` integer DEFAULT false NOT NULL,
	`notes` text,
	`tags_json` text DEFAULT '[]' NOT NULL,
	`import_batch_id` text,
	`dedupe_hash` text,
	`reviewed_at` text,
	`is_demo` integer DEFAULT false NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`account_id`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`category_id`) REFERENCES `categories`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`transfer_match_id`) REFERENCES `transfer_matches`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`import_batch_id`) REFERENCES `import_batches`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `transactions_provider_id` ON `transactions` (`provider_transaction_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `transactions_dedupe` ON `transactions` (`account_id`,`dedupe_hash`);--> statement-breakpoint
CREATE INDEX `transactions_date` ON `transactions` (`date`);--> statement-breakpoint
CREATE INDEX `transactions_account` ON `transactions` (`account_id`);--> statement-breakpoint
CREATE INDEX `transactions_parent` ON `transactions` (`parent_id`);--> statement-breakpoint
CREATE TABLE `transfer_matches` (
	`id` text PRIMARY KEY NOT NULL,
	`method` text NOT NULL,
	`note` text,
	`created_at` text NOT NULL
);
