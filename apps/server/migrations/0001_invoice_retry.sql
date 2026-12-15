ALTER TABLE `ocr_jobs` ADD `retry` text;--> statement-breakpoint
ALTER TABLE `ocr_jobs` ADD `ignored` text DEFAULT '[]' NOT NULL;
