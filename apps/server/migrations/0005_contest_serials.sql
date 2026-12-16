-- Rebuild the contest foreign keys under the migrator's transaction.
CREATE TEMP TABLE contest_ids (old INTEGER PRIMARY KEY, serial TEXT NOT NULL UNIQUE);
--> statement-breakpoint
INSERT INTO contest_ids SELECT id, 'C' || hex(randomblob(8)) FROM contests;
--> statement-breakpoint
CREATE TEMP TABLE saved_sequences AS SELECT * FROM sqlite_sequence
WHERE name IN ('teams', 'team_members', 'receipts', 'submissions');
--> statement-breakpoint
CREATE TABLE new_contests (
  id TEXT PRIMARY KEY NOT NULL DEFAULT ('C' || hex(randomblob(8))),
  slug TEXT NOT NULL,
  archived INTEGER NOT NULL DEFAULT false,
  data TEXT NOT NULL
);
--> statement-breakpoint
INSERT INTO new_contests (rowid, id, slug, archived, data)
SELECT id, serial, slug, archived, data FROM contests
LEFT JOIN contest_ids ON old = id;
--> statement-breakpoint
DROP TABLE contests;
--> statement-breakpoint
ALTER TABLE new_contests RENAME TO contests;
--> statement-breakpoint
CREATE UNIQUE INDEX contests_slug_unique ON contests (slug);
--> statement-breakpoint
CREATE TABLE new_collection_links (
  slug TEXT PRIMARY KEY NOT NULL,
  contest TEXT REFERENCES contests(id) ON DELETE SET NULL
);
--> statement-breakpoint
INSERT INTO new_collection_links
SELECT slug, serial FROM collection_links
LEFT JOIN contest_ids ON old = contest;
--> statement-breakpoint
DROP TABLE collection_links;
--> statement-breakpoint
ALTER TABLE new_collection_links RENAME TO collection_links;
--> statement-breakpoint
CREATE TABLE new_teams (
  id INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL,
  contest TEXT NOT NULL REFERENCES contests(id),
  name TEXT NOT NULL,
  waived TEXT NOT NULL,
  progress TEXT NOT NULL
);
--> statement-breakpoint
INSERT INTO new_teams
SELECT id, serial, name, waived, progress FROM teams
LEFT JOIN contest_ids ON old = contest;
--> statement-breakpoint
DROP TABLE teams;
--> statement-breakpoint
ALTER TABLE new_teams RENAME TO teams;
--> statement-breakpoint
CREATE UNIQUE INDEX teams_contest_name_unique ON teams (contest, name);
--> statement-breakpoint
CREATE TABLE new_team_members (
  id INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL,
  contest TEXT NOT NULL REFERENCES contests(id),
  team INTEGER NOT NULL REFERENCES teams(id),
  member INTEGER NOT NULL REFERENCES directory(id),
  alias TEXT NOT NULL
);
--> statement-breakpoint
INSERT INTO new_team_members
SELECT id, serial, team, member, alias FROM team_members
LEFT JOIN contest_ids ON old = contest;
--> statement-breakpoint
DROP TABLE team_members;
--> statement-breakpoint
ALTER TABLE new_team_members RENAME TO team_members;
--> statement-breakpoint
CREATE UNIQUE INDEX team_members_contest_member_unique ON team_members (contest, member);
--> statement-breakpoint
CREATE TABLE new_receipts (
  id INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL,
  contest TEXT NOT NULL REFERENCES contests(id),
  team INTEGER NOT NULL REFERENCES teams(id),
  submitter INTEGER NOT NULL REFERENCES directory(id),
  token TEXT NOT NULL,
  created TEXT NOT NULL
);
--> statement-breakpoint
INSERT INTO new_receipts
SELECT id, serial, team, submitter, token, created FROM receipts
LEFT JOIN contest_ids ON old = contest;
--> statement-breakpoint
DROP TABLE receipts;
--> statement-breakpoint
ALTER TABLE new_receipts RENAME TO receipts;
--> statement-breakpoint
CREATE UNIQUE INDEX receipts_token_unique ON receipts (token);
--> statement-breakpoint
CREATE TABLE new_submissions (
  id INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL,
  contest TEXT NOT NULL REFERENCES contests(id),
  type TEXT NOT NULL,
  batch TEXT NOT NULL,
  receipt INTEGER REFERENCES receipts(id),
  admin INTEGER REFERENCES admins(id),
  data TEXT NOT NULL,
  created TEXT NOT NULL,
  status TEXT NOT NULL,
  version INTEGER NOT NULL
);
--> statement-breakpoint
INSERT INTO new_submissions
SELECT id, serial, type, batch, receipt, admin, data, created, status, version FROM submissions
LEFT JOIN contest_ids ON old = contest;
--> statement-breakpoint
DROP TABLE submissions;
--> statement-breakpoint
ALTER TABLE new_submissions RENAME TO submissions;
--> statement-breakpoint
CREATE UNIQUE INDEX submissions_batch_unique ON submissions (batch);
--> statement-breakpoint
CREATE TABLE new_files (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL,
  mime TEXT NOT NULL,
  digest TEXT NOT NULL,
  batch TEXT NOT NULL,
  scope TEXT NOT NULL,
  created TEXT NOT NULL,
  item INTEGER REFERENCES submissions(id),
  kind TEXT NOT NULL,
  contest TEXT REFERENCES contests(id),
  recognition TEXT
);
--> statement-breakpoint
INSERT INTO new_files
SELECT id, name, mime, digest, batch, coalesce('a/contest/' || scope_id.serial, scope),
       created, item, kind, doc.serial, recognition FROM files
LEFT JOIN contest_ids doc ON doc.old = contest
LEFT JOIN contest_ids scope_id ON scope = 'a/contest/' || scope_id.old;
--> statement-breakpoint
DROP TABLE files;
--> statement-breakpoint
ALTER TABLE new_files RENAME TO files;
--> statement-breakpoint
CREATE UNIQUE INDEX files_contest_digest ON files (contest, digest);
--> statement-breakpoint
CREATE INDEX files_item ON files (item);
--> statement-breakpoint
CREATE INDEX receipts_contest ON receipts (contest);
--> statement-breakpoint
CREATE INDEX submissions_contest_type ON submissions (contest, type);
--> statement-breakpoint
CREATE INDEX ocr_jobs_item ON ocr_jobs (item);
--> statement-breakpoint
UPDATE sqlite_sequence
SET seq = max(seq, (SELECT seq FROM saved_sequences WHERE saved_sequences.name = sqlite_sequence.name))
WHERE name IN (SELECT name FROM saved_sequences);
--> statement-breakpoint
DROP TABLE saved_sequences;
--> statement-breakpoint
DROP TABLE contest_ids;
--> statement-breakpoint
INSERT INTO settings (name, value) SELECT 'renameUploads', '1' WHERE EXISTS (SELECT 1 FROM files);
