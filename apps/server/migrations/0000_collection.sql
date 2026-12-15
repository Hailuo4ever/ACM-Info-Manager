CREATE TABLE `changes` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`item` integer NOT NULL,
	`actor` text NOT NULL,
	`time` text NOT NULL,
	`reason` text NOT NULL,
	`before` text NOT NULL,
	`status` text NOT NULL,
	FOREIGN KEY (`item`) REFERENCES `submissions`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `team_teachers` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`team` integer NOT NULL,
	`teacher` integer NOT NULL,
	FOREIGN KEY (`team`) REFERENCES `teams`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`teacher`) REFERENCES `directory`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `team_teachers_team_teacher_unique` ON `team_teachers` (`team`,`teacher`);--> statement-breakpoint
CREATE TABLE `contests` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`slug` text NOT NULL,
	`archived` integer DEFAULT false NOT NULL,
	`data` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `contests_slug_unique` ON `contests` (`slug`);--> statement-breakpoint
CREATE TABLE `files` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`mime` text NOT NULL,
	`digest` text NOT NULL,
	`batch` text NOT NULL,
	`scope` text NOT NULL,
	`created` text NOT NULL,
	`item` integer,
	`kind` text NOT NULL,
	FOREIGN KEY (`item`) REFERENCES `submissions`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `submissions` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`contest` integer NOT NULL,
	`type` text NOT NULL,
	`batch` text NOT NULL,
	`receipt` integer,
	`admin` integer,
	`data` text NOT NULL,
	`created` text NOT NULL,
	`status` text NOT NULL,
	`version` integer NOT NULL,
	FOREIGN KEY (`contest`) REFERENCES `contests`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`receipt`) REFERENCES `receipts`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`admin`) REFERENCES `admins`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `submissions_batch_unique` ON `submissions` (`batch`);--> statement-breakpoint
CREATE TABLE `ocr_jobs` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`item` integer NOT NULL,
	`file` text NOT NULL,
	`status` text NOT NULL,
	`error` text NOT NULL,
	`tries` integer NOT NULL,
	`original` text NOT NULL,
	`corrected` text,
	FOREIGN KEY (`item`) REFERENCES `submissions`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`file`) REFERENCES `files`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `ocr_jobs_file_unique` ON `ocr_jobs` (`file`);--> statement-breakpoint
CREATE TABLE `audit_logs` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`user` integer NOT NULL,
	`action` text NOT NULL,
	`created` text NOT NULL,
	FOREIGN KEY (`user`) REFERENCES `admins`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `directory` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`kind` text NOT NULL,
	`data` text NOT NULL,
	`number` text,
	`updated` text NOT NULL,
	`created` text NOT NULL,
	`archived` integer DEFAULT false NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `directory_kind_number_unique` ON `directory` (`kind`,`number`);--> statement-breakpoint
CREATE TABLE `receipts` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`contest` integer NOT NULL,
	`team` integer NOT NULL,
	`submitter` integer NOT NULL,
	`token` text NOT NULL,
	`created` text NOT NULL,
	FOREIGN KEY (`contest`) REFERENCES `contests`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`team`) REFERENCES `teams`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`submitter`) REFERENCES `directory`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `receipts_token_unique` ON `receipts` (`token`);--> statement-breakpoint
CREATE TABLE `team_members` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`contest` integer NOT NULL,
	`team` integer NOT NULL,
	`member` integer NOT NULL,
	`alias` text NOT NULL,
	FOREIGN KEY (`contest`) REFERENCES `contests`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`team`) REFERENCES `teams`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`member`) REFERENCES `directory`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `team_members_contest_member_unique` ON `team_members` (`contest`,`member`);--> statement-breakpoint
CREATE TABLE `sessions` (
	`token` text PRIMARY KEY NOT NULL,
	`user` integer NOT NULL,
	`expires` integer NOT NULL,
	FOREIGN KEY (`user`) REFERENCES `admins`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `settings` (
	`name` text PRIMARY KEY NOT NULL,
	`value` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `collection_links` (
	`slug` text PRIMARY KEY NOT NULL,
	`contest` integer,
	FOREIGN KEY (`contest`) REFERENCES `contests`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE TABLE `teams` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`contest` integer NOT NULL,
	`name` text NOT NULL,
	`waived` text NOT NULL,
	`progress` text NOT NULL,
	FOREIGN KEY (`contest`) REFERENCES `contests`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `teams_contest_name_unique` ON `teams` (`contest`,`name`);--> statement-breakpoint
CREATE TABLE `admins` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`login` text NOT NULL,
	`root` integer DEFAULT false NOT NULL,
	`hash` text NOT NULL,
	`disabled` integer DEFAULT false NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `admins_login_unique` ON `admins` (`login`);
