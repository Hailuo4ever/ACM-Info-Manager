CREATE TABLE new_contests (
  id TEXT PRIMARY KEY NOT NULL DEFAULT (lower(hex(randomblob(8)))),
  slug TEXT NOT NULL,
  archived INTEGER NOT NULL DEFAULT false,
  data TEXT NOT NULL,
  CONSTRAINT contests_id_format CHECK (length(id) = 16 AND id NOT GLOB '*[^0-9a-f]*')
);
--> statement-breakpoint
-- Strip exactly one prefix, preserving leading zeroes and any random 'c' in the ID.
INSERT INTO new_contests (rowid, id, slug, archived, data)
SELECT rowid, substr(id, 2), slug, archived, data FROM contests;
--> statement-breakpoint
DROP TABLE contests;
--> statement-breakpoint
ALTER TABLE new_contests RENAME TO contests;
--> statement-breakpoint
CREATE UNIQUE INDEX contests_slug_unique ON contests (slug);
--> statement-breakpoint
UPDATE collection_links SET contest = substr(contest, 2) WHERE contest IS NOT NULL;
--> statement-breakpoint
UPDATE teams SET contest = substr(contest, 2);
--> statement-breakpoint
UPDATE team_members SET contest = substr(contest, 2);
--> statement-breakpoint
UPDATE receipts SET contest = substr(contest, 2);
--> statement-breakpoint
UPDATE submissions SET contest = substr(contest, 2);
--> statement-breakpoint
UPDATE files SET contest = substr(contest, 2) WHERE contest IS NOT NULL;
--> statement-breakpoint
UPDATE files SET scope = 'a/contest/' || substr(scope, -16) WHERE scope GLOB 'a/contest/c*' AND length(scope) = length('a/contest/') + 17;
--> statement-breakpoint
INSERT OR IGNORE INTO settings (name, value)
SELECT 'renameUploads', 'contests' WHERE EXISTS (SELECT 1 FROM files WHERE item IS NOT NULL OR contest IS NOT NULL);
