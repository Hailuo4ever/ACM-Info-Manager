-- Preserve registration IDs, including references in receipts and material histories.
ALTER TABLE teams RENAME TO registrations;
--> statement-breakpoint
ALTER TABLE team_members RENAME TO registration_members;
--> statement-breakpoint
ALTER TABLE registration_members RENAME COLUMN team TO registration;
--> statement-breakpoint
ALTER TABLE team_teachers RENAME TO registration_teachers;
--> statement-breakpoint
ALTER TABLE registration_teachers RENAME COLUMN team TO registration;
--> statement-breakpoint
ALTER TABLE receipts RENAME COLUMN team TO registration;
--> statement-breakpoint
DROP INDEX team_members_contest_member_unique;
--> statement-breakpoint
DROP INDEX team_teachers_team_teacher_unique;
--> statement-breakpoint
CREATE UNIQUE INDEX registration_members_contest_member_unique ON registration_members (contest, member);
--> statement-breakpoint
CREATE UNIQUE INDEX registration_teachers_registration_teacher_unique ON registration_teachers (registration, teacher);
--> statement-breakpoint
CREATE TABLE teams (
  id INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL,
  name TEXT NOT NULL UNIQUE,
  archived INTEGER NOT NULL DEFAULT false,
  version INTEGER NOT NULL DEFAULT 1
);
--> statement-breakpoint
CREATE TABLE team_members (
  id INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL,
  team INTEGER NOT NULL REFERENCES teams(id),
  member INTEGER NOT NULL REFERENCES directory(id),
  alias TEXT NOT NULL,
  UNIQUE (team, member)
);
--> statement-breakpoint
CREATE TABLE team_teachers (
  id INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL,
  team INTEGER NOT NULL REFERENCES teams(id),
  teacher INTEGER NOT NULL REFERENCES directory(id),
  UNIQUE (team, teacher)
);
--> statement-breakpoint
-- Use the most recently registered lineup for each reusable team. Earlier lineups stay with their contests.
INSERT INTO teams (id, name)
SELECT max(r.id), r.name FROM registrations r JOIN contests c ON c.id = r.contest
WHERE NOT coalesce(c.data ->> 'solo', 0) GROUP BY r.name;
--> statement-breakpoint
INSERT INTO team_members (team, member, alias)
SELECT m.registration, m.member, m.alias FROM registration_members m JOIN teams t ON t.id = m.registration ORDER BY m.id;
--> statement-breakpoint
INSERT INTO team_teachers (team, teacher)
SELECT m.registration, m.teacher FROM registration_teachers m JOIN teams t ON t.id = m.registration ORDER BY m.id;
--> statement-breakpoint
CREATE TABLE new_registrations (
  id INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL,
  contest TEXT NOT NULL REFERENCES contests(id),
  team INTEGER REFERENCES teams(id),
  name TEXT,
  member INTEGER REFERENCES directory(id),
  alias TEXT NOT NULL DEFAULT '',
  waived TEXT NOT NULL,
  progress TEXT NOT NULL,
  CONSTRAINT registration_kind CHECK (
    (team IS NOT NULL AND name IS NOT NULL AND member IS NULL AND alias = '') OR
    (team IS NULL AND name IS NULL AND member IS NOT NULL)
  ),
  UNIQUE (contest, team), UNIQUE (contest, member), UNIQUE (contest, name)
);
--> statement-breakpoint
INSERT INTO new_registrations (id, contest, team, name, member, alias, waived, progress)
SELECT r.id, r.contest, t.id, t.name, m.member, coalesce(m.alias, ''), r.waived, r.progress
FROM registrations r JOIN contests c ON c.id = r.contest
LEFT JOIN teams t ON NOT coalesce(c.data ->> 'solo', 0) AND t.name = r.name
LEFT JOIN registration_members m ON c.data ->> 'solo' AND m.registration = r.id;
--> statement-breakpoint
DELETE FROM registration_members WHERE registration IN (SELECT id FROM new_registrations WHERE member IS NOT NULL);
--> statement-breakpoint
UPDATE sqlite_sequence SET seq = max(seq, (SELECT seq FROM sqlite_sequence WHERE name = 'registrations'))
WHERE name = 'new_registrations' AND EXISTS (SELECT 1 FROM sqlite_sequence WHERE name = 'registrations');
--> statement-breakpoint
DROP TABLE registrations;
--> statement-breakpoint
ALTER TABLE new_registrations RENAME TO registrations;
--> statement-breakpoint
-- Material snapshots may predate a roster change. Keep the original person and name from the snapshot.
CREATE TEMP TABLE previous_materials AS
SELECT 'current' AS source, s.id, s.data, c.data ->> 'solo' AS solo FROM submissions s JOIN contests c ON c.id = s.contest
UNION ALL
SELECT 'history', h.id, h."before", c.data ->> 'solo' FROM changes h JOIN submissions s ON s.id = h.item JOIN contests c ON c.id = s.contest;
--> statement-breakpoint
UPDATE previous_materials SET data = json_remove(json_set(data, '$.registration', data ->> 'team'), '$.team');
--> statement-breakpoint
UPDATE previous_materials SET data = json_set(data, '$.snapshot.team', NULL,
  '$.owner', CASE WHEN data ->> 'teacher' IS NULL THEN data ->> '$.snapshot.people[0]' END,
  '$.snapshot.owner', CASE WHEN data ->> 'teacher' IS NULL THEN data ->> '$.snapshot.names[0]' ELSE data ->> '$.snapshot.owner' END)
WHERE solo;
--> statement-breakpoint
UPDATE submissions SET data = p.data FROM previous_materials p WHERE p.source = 'current' AND p.id = submissions.id;
--> statement-breakpoint
UPDATE changes SET "before" = p.data FROM previous_materials p WHERE p.source = 'history' AND p.id = changes.id;
--> statement-breakpoint
DROP TABLE previous_materials;
--> statement-breakpoint
INSERT OR IGNORE INTO settings (name, value)
SELECT 'renameUploads', 'contests' WHERE EXISTS (SELECT 1 FROM submissions WHERE data ->> '$.snapshot.team' IS NULL);
--> statement-breakpoint
-- Track the contest even while a file is staged or a document has been detached.
ALTER TABLE files ADD COLUMN source TEXT REFERENCES contests(id);
--> statement-breakpoint
UPDATE files SET source = coalesce(
  contest,
  (SELECT contest FROM submissions WHERE id = files.item),
  (SELECT contest FROM collection_links WHERE slug = substr(files.scope, 3) AND files.scope LIKE 's/%'),
  (SELECT contest FROM receipts WHERE id = substr(files.scope, 3) AND files.scope LIKE 'r/%'),
  (SELECT id FROM contests WHERE id = substr(files.scope, 11) AND files.scope LIKE 'a/contest/%')
);
--> statement-breakpoint
CREATE INDEX files_source ON files (source);
