ALTER TABLE `admins` ADD `deleted` integer DEFAULT false NOT NULL;--> statement-breakpoint
DROP INDEX `admins_login_unique`;--> statement-breakpoint
CREATE UNIQUE INDEX `admins_login_unique` ON `admins` (`login`) WHERE `deleted` = 0;
