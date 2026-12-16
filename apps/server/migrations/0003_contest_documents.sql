ALTER TABLE `files` ADD `contest` integer REFERENCES `contests`(`id`);
--> statement-breakpoint
CREATE UNIQUE INDEX `files_contest_digest` ON `files` (`contest`, `digest`);
