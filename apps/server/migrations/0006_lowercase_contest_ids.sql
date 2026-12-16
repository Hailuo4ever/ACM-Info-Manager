CREATE TABLE new_contests (
  id TEXT PRIMARY KEY NOT NULL DEFAULT ('c' || lower(hex(randomblob(8)))),
  slug TEXT NOT NULL,
  archived INTEGER NOT NULL DEFAULT false,
  data TEXT NOT NULL,
  CONSTRAINT contests_id_format CHECK (length(id) = 17 AND id GLOB 'c*' AND id NOT GLOB '*[^0-9a-f]*')
);
--> statement-breakpoint
INSERT INTO new_contests (rowid, id, slug, archived, data)
SELECT rowid, lower(id), slug, archived, data FROM contests;
--> statement-breakpoint
DROP TABLE contests;
--> statement-breakpoint
ALTER TABLE new_contests RENAME TO contests;
--> statement-breakpoint
CREATE UNIQUE INDEX contests_slug_unique ON contests (slug);
--> statement-breakpoint
UPDATE collection_links SET contest = lower(contest) WHERE contest IS NOT NULL;
--> statement-breakpoint
UPDATE teams SET contest = lower(contest);
--> statement-breakpoint
UPDATE team_members SET contest = lower(contest);
--> statement-breakpoint
UPDATE receipts SET contest = lower(contest);
--> statement-breakpoint
UPDATE submissions SET contest = lower(contest);
--> statement-breakpoint
UPDATE files SET contest = lower(contest) WHERE contest IS NOT NULL;
--> statement-breakpoint
UPDATE files SET scope = lower(scope) WHERE scope GLOB 'a/contest/*';
--> statement-breakpoint
-- An upgrade from before 0005 already scheduled a full rename, including temporary uploads.
INSERT OR IGNORE INTO settings (name, value)
SELECT 'renameUploads', 'contests' WHERE EXISTS (SELECT 1 FROM files WHERE item IS NOT NULL OR contest IS NOT NULL);
