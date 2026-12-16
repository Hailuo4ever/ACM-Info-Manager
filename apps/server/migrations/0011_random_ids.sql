-- Allocate every referenced key once. Legacy contest IDs that already meet the format stay valid.
CREATE TEMP TABLE id_map (
  kind TEXT NOT NULL,
  original TEXT NOT NULL,
  value TEXT NOT NULL UNIQUE,
  PRIMARY KEY (kind, original)
);
--> statement-breakpoint
INSERT INTO id_map SELECT 'admins', id, random_id() FROM admins;
--> statement-breakpoint
INSERT INTO id_map SELECT 'directory', id, random_id() FROM directory;
--> statement-breakpoint
INSERT INTO id_map SELECT 'teams', id, random_id() FROM teams;
--> statement-breakpoint
INSERT INTO id_map SELECT 'contest_tags', id, random_id() FROM contest_tags;
--> statement-breakpoint
INSERT INTO id_map SELECT 'registrations', id, random_id() FROM registrations;
--> statement-breakpoint
INSERT INTO id_map SELECT 'receipts', id, random_id() FROM receipts;
--> statement-breakpoint
INSERT INTO id_map SELECT 'submissions', id, random_id() FROM submissions;
--> statement-breakpoint
INSERT INTO id_map SELECT 'batches', batch, random_id() FROM (
  SELECT batch FROM submissions UNION SELECT batch FROM files
);
--> statement-breakpoint
INSERT INTO id_map SELECT 'contests', id,
  CASE WHEN id GLOB '*[a-z]*' AND id GLOB '*[0-9]*' THEN id ELSE random_id() END FROM contests;
--> statement-breakpoint

-- The current record and every previous revision have the same nested references.
CREATE TEMP TABLE material_data AS
  SELECT 'current' AS source, id, data FROM submissions
  UNION ALL SELECT 'history', id, "before" FROM changes;
--> statement-breakpoint
UPDATE material_data AS m SET data = json_set(m.data,
  '$.registration', (SELECT value FROM id_map WHERE kind='registrations' AND original=CAST(m.data ->> 'registration' AS TEXT)),
  '$.submitter', (SELECT value FROM id_map WHERE kind='directory' AND original=CAST(m.data ->> 'submitter' AS TEXT)),
  '$.owner', (SELECT value FROM id_map WHERE kind='directory' AND original=CAST(m.data ->> 'owner' AS TEXT)),
  '$.teacher', (SELECT value FROM id_map WHERE kind='directory' AND original=CAST(m.data ->> 'teacher' AS TEXT)),
  '$.snapshot.people', (SELECT json_group_array(keys.value ORDER BY p.key)
    FROM json_each(m.data, '$.snapshot.people') p JOIN id_map keys ON keys.kind='directory' AND keys.original=CAST(p.value AS TEXT)),
  '$.snapshot.teachers', (SELECT json_group_array(keys.value ORDER BY p.key)
    FROM json_each(m.data, '$.snapshot.teachers') p JOIN id_map keys ON keys.kind='directory' AND keys.original=CAST(p.value AS TEXT))
);
--> statement-breakpoint

CREATE UNIQUE INDEX material_source ON material_data(source,id);
--> statement-breakpoint

CREATE TABLE new_admins (
  id TEXT PRIMARY KEY NOT NULL DEFAULT (random_id())
      CONSTRAINT admins_id_format CHECK (
        length(id)=16 AND id NOT GLOB '*[^a-z0-9]*' AND id GLOB '*[a-z]*' AND id GLOB '*[0-9]*'
      ),
  login TEXT NOT NULL,
  root INTEGER NOT NULL DEFAULT 0,
  hash TEXT NOT NULL,
  disabled INTEGER NOT NULL DEFAULT 0,
  deleted INTEGER NOT NULL DEFAULT 0
);
--> statement-breakpoint
INSERT INTO new_admins (id, login, root, hash, disabled, deleted)
SELECT key_id.value, old.login, old.root, old.hash, old.disabled, old.deleted
FROM admins old
LEFT JOIN id_map key_id ON key_id.kind='admins' AND key_id.original=CAST(old.id AS TEXT)
ORDER BY old.rowid;
--> statement-breakpoint

CREATE TABLE new_sessions (
  token TEXT PRIMARY KEY NOT NULL,
  user TEXT NOT NULL REFERENCES admins(id),
  expires INTEGER NOT NULL
);
--> statement-breakpoint
INSERT INTO new_sessions (token, user, expires)
SELECT old.token, key_user.value, old.expires
FROM sessions old
LEFT JOIN id_map key_user ON key_user.kind='admins' AND key_user.original=CAST(old.user AS TEXT)
ORDER BY old.rowid;
--> statement-breakpoint

CREATE TABLE new_directory (
  id TEXT PRIMARY KEY NOT NULL DEFAULT (random_id())
      CONSTRAINT directory_id_format CHECK (
        length(id)=16 AND id NOT GLOB '*[^a-z0-9]*' AND id GLOB '*[a-z]*' AND id GLOB '*[0-9]*'
      ),
  kind TEXT NOT NULL,
  data TEXT NOT NULL,
  number TEXT,
  updated TEXT NOT NULL,
  created TEXT NOT NULL,
  inactive INTEGER NOT NULL DEFAULT 0,
  UNIQUE(kind, number)
);
--> statement-breakpoint
INSERT INTO new_directory (id, kind, data, number, updated, created, inactive)
SELECT key_id.value, old.kind, old.data, old.number, old.updated, old.created, old.inactive
FROM directory old
LEFT JOIN id_map key_id ON key_id.kind='directory' AND key_id.original=CAST(old.id AS TEXT)
ORDER BY old.rowid;
--> statement-breakpoint

CREATE TABLE new_contests (
  id TEXT PRIMARY KEY NOT NULL DEFAULT (random_id())
      CONSTRAINT contests_id_format CHECK (
        length(id)=16 AND id NOT GLOB '*[^a-z0-9]*' AND id GLOB '*[a-z]*' AND id GLOB '*[0-9]*'
      ),
  slug TEXT NOT NULL UNIQUE,
  data TEXT NOT NULL
);
--> statement-breakpoint
INSERT INTO new_contests (id, slug, data)
SELECT key_id.value, old.slug, old.data
FROM contests old
LEFT JOIN id_map key_id ON key_id.kind='contests' AND key_id.original=CAST(old.id AS TEXT)
ORDER BY old.rowid;
--> statement-breakpoint

CREATE TABLE new_collection_links (
  slug TEXT PRIMARY KEY NOT NULL,
  contest TEXT REFERENCES contests(id) ON DELETE SET NULL
);
--> statement-breakpoint
INSERT INTO new_collection_links (slug, contest)
SELECT old.slug, key_contest.value
FROM collection_links old
LEFT JOIN id_map key_contest ON key_contest.kind='contests' AND key_contest.original=CAST(old.contest AS TEXT)
ORDER BY old.rowid;
--> statement-breakpoint

CREATE TABLE new_contest_tags (
  id TEXT PRIMARY KEY NOT NULL DEFAULT (random_id())
      CONSTRAINT contest_tags_id_format CHECK (
        length(id)=16 AND id NOT GLOB '*[^a-z0-9]*' AND id GLOB '*[a-z]*' AND id GLOB '*[0-9]*'
      ),
  name TEXT NOT NULL UNIQUE,
  color TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  position INTEGER NOT NULL DEFAULT 0
);
--> statement-breakpoint
INSERT INTO new_contest_tags (id, name, color, version, position)
SELECT key_id.value, old.name, old.color, old.version, old.position
FROM contest_tags old
LEFT JOIN id_map key_id ON key_id.kind='contest_tags' AND key_id.original=CAST(old.id AS TEXT)
ORDER BY old.rowid;
--> statement-breakpoint

CREATE TABLE new_contest_tag_links (
  contest TEXT NOT NULL REFERENCES contests(id) ON DELETE CASCADE,
  tag TEXT NOT NULL REFERENCES contest_tags(id) ON DELETE CASCADE,
  PRIMARY KEY (contest, tag)
);
--> statement-breakpoint
INSERT INTO new_contest_tag_links (contest, tag)
SELECT key_contest.value, key_tag.value
FROM contest_tag_links old
LEFT JOIN id_map key_contest ON key_contest.kind='contests' AND key_contest.original=CAST(old.contest AS TEXT)
LEFT JOIN id_map key_tag ON key_tag.kind='contest_tags' AND key_tag.original=CAST(old.tag AS TEXT)
ORDER BY old.rowid;
--> statement-breakpoint

CREATE TABLE new_team_members (
  id TEXT PRIMARY KEY NOT NULL DEFAULT (random_id())
      CONSTRAINT team_members_id_format CHECK (
        length(id)=16 AND id NOT GLOB '*[^a-z0-9]*' AND id GLOB '*[a-z]*' AND id GLOB '*[0-9]*'
      ),
  team TEXT NOT NULL REFERENCES teams(id),
  member TEXT NOT NULL REFERENCES directory(id),
  alias TEXT NOT NULL,
  UNIQUE (team, member)
);
--> statement-breakpoint
INSERT INTO new_team_members (team, member, alias)
SELECT key_team.value, key_member.value, old.alias
FROM team_members old
LEFT JOIN id_map key_team ON key_team.kind='teams' AND key_team.original=CAST(old.team AS TEXT)
LEFT JOIN id_map key_member ON key_member.kind='directory' AND key_member.original=CAST(old.member AS TEXT)
ORDER BY old.rowid;
--> statement-breakpoint

CREATE TABLE new_teams (
  id TEXT PRIMARY KEY NOT NULL DEFAULT (random_id())
      CONSTRAINT teams_id_format CHECK (
        length(id)=16 AND id NOT GLOB '*[^a-z0-9]*' AND id GLOB '*[a-z]*' AND id GLOB '*[0-9]*'
      ),
  name TEXT NOT NULL,
  memberKey TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  UNIQUE (name, memberKey)
);
--> statement-breakpoint
INSERT INTO new_teams (id, name, memberKey, version)
SELECT key_id.value, old.name, (SELECT json_group_array(member ORDER BY member) FROM new_team_members WHERE team=key_id.value), old.version
FROM teams old
LEFT JOIN id_map key_id ON key_id.kind='teams' AND key_id.original=CAST(old.id AS TEXT)
ORDER BY old.rowid;
--> statement-breakpoint

CREATE TABLE new_registrations (
  id TEXT PRIMARY KEY NOT NULL DEFAULT (random_id())
      CONSTRAINT registrations_id_format CHECK (
        length(id)=16 AND id NOT GLOB '*[^a-z0-9]*' AND id GLOB '*[a-z]*' AND id GLOB '*[0-9]*'
      ),
  contest TEXT NOT NULL REFERENCES contests(id),
  team TEXT REFERENCES teams(id) ON DELETE SET NULL,
  name TEXT,
  member TEXT REFERENCES directory(id),
  alias TEXT NOT NULL DEFAULT '',
  waived TEXT NOT NULL,
  progress TEXT NOT NULL,
  CONSTRAINT registration_kind CHECK (
    (name IS NOT NULL AND member IS NULL AND alias = '') OR
    (team IS NULL AND name IS NULL AND member IS NOT NULL)
  ),
  UNIQUE(contest, team), UNIQUE(contest, member)
);
--> statement-breakpoint
INSERT INTO new_registrations (id, contest, team, name, member, alias, waived, progress)
SELECT key_id.value, key_contest.value, key_team.value, old.name, key_member.value, old.alias, (SELECT json_group_array(keys.value ORDER BY p.key) FROM json_each(old.waived) p
    JOIN id_map keys ON keys.kind='directory' AND keys.original=CAST(p.value AS TEXT)), old.progress
FROM registrations old
LEFT JOIN id_map key_id ON key_id.kind='registrations' AND key_id.original=CAST(old.id AS TEXT)
LEFT JOIN id_map key_contest ON key_contest.kind='contests' AND key_contest.original=CAST(old.contest AS TEXT)
LEFT JOIN id_map key_team ON key_team.kind='teams' AND key_team.original=CAST(old.team AS TEXT)
LEFT JOIN id_map key_member ON key_member.kind='directory' AND key_member.original=CAST(old.member AS TEXT)
ORDER BY old.rowid;
--> statement-breakpoint

CREATE TABLE new_registration_members (
  id TEXT PRIMARY KEY NOT NULL DEFAULT (random_id())
      CONSTRAINT registration_members_id_format CHECK (
        length(id)=16 AND id NOT GLOB '*[^a-z0-9]*' AND id GLOB '*[a-z]*' AND id GLOB '*[0-9]*'
      ),
  contest TEXT NOT NULL REFERENCES contests(id),
  registration TEXT NOT NULL REFERENCES registrations(id),
  member TEXT NOT NULL REFERENCES directory(id),
  alias TEXT NOT NULL,
  UNIQUE(contest, member)
);
--> statement-breakpoint
INSERT INTO new_registration_members (contest, registration, member, alias)
SELECT key_contest.value, key_registration.value, key_member.value, old.alias
FROM registration_members old
LEFT JOIN id_map key_contest ON key_contest.kind='contests' AND key_contest.original=CAST(old.contest AS TEXT)
LEFT JOIN id_map key_registration ON key_registration.kind='registrations' AND key_registration.original=CAST(old.registration AS TEXT)
LEFT JOIN id_map key_member ON key_member.kind='directory' AND key_member.original=CAST(old.member AS TEXT)
ORDER BY old.rowid;
--> statement-breakpoint

CREATE TABLE new_registration_teachers (
  id TEXT PRIMARY KEY NOT NULL DEFAULT (random_id())
      CONSTRAINT registration_teachers_id_format CHECK (
        length(id)=16 AND id NOT GLOB '*[^a-z0-9]*' AND id GLOB '*[a-z]*' AND id GLOB '*[0-9]*'
      ),
  registration TEXT NOT NULL REFERENCES registrations(id),
  teacher TEXT NOT NULL REFERENCES directory(id),
  UNIQUE(registration, teacher)
);
--> statement-breakpoint
INSERT INTO new_registration_teachers (registration, teacher)
SELECT key_registration.value, key_teacher.value
FROM registration_teachers old
LEFT JOIN id_map key_registration ON key_registration.kind='registrations' AND key_registration.original=CAST(old.registration AS TEXT)
LEFT JOIN id_map key_teacher ON key_teacher.kind='directory' AND key_teacher.original=CAST(old.teacher AS TEXT)
ORDER BY old.rowid;
--> statement-breakpoint

CREATE TABLE new_receipts (
  id TEXT PRIMARY KEY NOT NULL DEFAULT (random_id())
      CONSTRAINT receipts_id_format CHECK (
        length(id)=16 AND id NOT GLOB '*[^a-z0-9]*' AND id GLOB '*[a-z]*' AND id GLOB '*[0-9]*'
      ),
  contest TEXT NOT NULL REFERENCES contests(id),
  registration TEXT NOT NULL REFERENCES registrations(id),
  submitter TEXT NOT NULL REFERENCES directory(id),
  token TEXT NOT NULL UNIQUE,
  created TEXT NOT NULL
);
--> statement-breakpoint
INSERT INTO new_receipts (id, contest, registration, submitter, token, created)
SELECT key_id.value, key_contest.value, key_registration.value, key_submitter.value, old.token, old.created
FROM receipts old
LEFT JOIN id_map key_id ON key_id.kind='receipts' AND key_id.original=CAST(old.id AS TEXT)
LEFT JOIN id_map key_contest ON key_contest.kind='contests' AND key_contest.original=CAST(old.contest AS TEXT)
LEFT JOIN id_map key_registration ON key_registration.kind='registrations' AND key_registration.original=CAST(old.registration AS TEXT)
LEFT JOIN id_map key_submitter ON key_submitter.kind='directory' AND key_submitter.original=CAST(old.submitter AS TEXT)
ORDER BY old.rowid;
--> statement-breakpoint

CREATE TABLE new_submissions (
  id TEXT PRIMARY KEY NOT NULL DEFAULT (random_id())
      CONSTRAINT submissions_id_format CHECK (
        length(id)=16 AND id NOT GLOB '*[^a-z0-9]*' AND id GLOB '*[a-z]*' AND id GLOB '*[0-9]*'
      ),
  contest TEXT NOT NULL REFERENCES contests(id),
  type TEXT NOT NULL,
  batch TEXT NOT NULL UNIQUE,
  receipt TEXT REFERENCES receipts(id),
  admin TEXT REFERENCES admins(id),
  data TEXT NOT NULL,
  created TEXT NOT NULL,
  status TEXT NOT NULL,
  version INTEGER NOT NULL
);
--> statement-breakpoint
INSERT INTO new_submissions (id, contest, type, batch, receipt, admin, data, created, status, version)
SELECT key_id.value, key_contest.value, old.type, (SELECT value FROM id_map WHERE kind='batches' AND original=old.batch), key_receipt.value, key_admin.value, (SELECT data FROM material_data WHERE source='current' AND id=old.id), old.created, old.status, old.version
FROM submissions old
LEFT JOIN id_map key_id ON key_id.kind='submissions' AND key_id.original=CAST(old.id AS TEXT)
LEFT JOIN id_map key_contest ON key_contest.kind='contests' AND key_contest.original=CAST(old.contest AS TEXT)
LEFT JOIN id_map key_receipt ON key_receipt.kind='receipts' AND key_receipt.original=CAST(old.receipt AS TEXT)
LEFT JOIN id_map key_admin ON key_admin.kind='admins' AND key_admin.original=CAST(old.admin AS TEXT)
ORDER BY old.rowid;
--> statement-breakpoint

CREATE TABLE new_changes (
  id TEXT PRIMARY KEY NOT NULL DEFAULT (random_id())
      CONSTRAINT changes_id_format CHECK (
        length(id)=16 AND id NOT GLOB '*[^a-z0-9]*' AND id GLOB '*[a-z]*' AND id GLOB '*[0-9]*'
      ),
  item TEXT NOT NULL REFERENCES submissions(id),
  actor TEXT NOT NULL,
  time TEXT NOT NULL,
  reason TEXT NOT NULL,
  "before" TEXT NOT NULL,
  status TEXT NOT NULL
);
--> statement-breakpoint
INSERT INTO new_changes (item, actor, time, reason, before, status)
SELECT key_item.value, old.actor, old.time, old.reason, (SELECT data FROM material_data WHERE source='history' AND id=old.id), old.status
FROM changes old
LEFT JOIN id_map key_item ON key_item.kind='submissions' AND key_item.original=CAST(old.item AS TEXT)
ORDER BY old.rowid;
--> statement-breakpoint

CREATE TABLE new_files (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL,
  mime TEXT NOT NULL,
  digest TEXT NOT NULL,
  batch TEXT NOT NULL,
  scope TEXT NOT NULL,
  created TEXT NOT NULL,
  item TEXT REFERENCES submissions(id),
  kind TEXT NOT NULL,
  contest TEXT REFERENCES contests(id),
  recognition TEXT,
  source TEXT REFERENCES contests(id)
);
--> statement-breakpoint
INSERT INTO new_files (id, name, mime, digest, batch, scope, created, item, kind, contest, recognition, source)
SELECT old.id, old.name, old.mime, old.digest, (SELECT value FROM id_map WHERE kind='batches' AND original=old.batch), CASE
    WHEN old.scope LIKE 'r/%' THEN 'r/' || (SELECT value FROM id_map WHERE kind='receipts' AND original=substr(old.scope, 3))
    WHEN old.scope LIKE 'a/contest/%' THEN 'a/contest/' || key_source.value
    WHEN old.scope LIKE 'a/%/%' THEN 'a/' || (SELECT value FROM id_map WHERE kind='admins'
      AND original=substr(old.scope,3,instr(substr(old.scope,3),'/')-1)) || '/' || key_source.value
    ELSE old.scope END, old.created, key_item.value, old.kind, key_contest.value, old.recognition, key_source.value
FROM files old
LEFT JOIN id_map key_item ON key_item.kind='submissions' AND key_item.original=CAST(old.item AS TEXT)
LEFT JOIN id_map key_contest ON key_contest.kind='contests' AND key_contest.original=CAST(old.contest AS TEXT)
LEFT JOIN id_map key_source ON key_source.kind='contests' AND key_source.original=CAST(old.source AS TEXT)
ORDER BY old.rowid;
--> statement-breakpoint

CREATE TABLE new_ocr_jobs (
  id TEXT PRIMARY KEY NOT NULL DEFAULT (random_id())
      CONSTRAINT ocr_jobs_id_format CHECK (
        length(id)=16 AND id NOT GLOB '*[^a-z0-9]*' AND id GLOB '*[a-z]*' AND id GLOB '*[0-9]*'
      ),
  item TEXT NOT NULL REFERENCES submissions(id),
  file TEXT NOT NULL UNIQUE REFERENCES files(id),
  status TEXT NOT NULL,
  error TEXT NOT NULL,
  tries INTEGER NOT NULL,
  original TEXT NOT NULL,
  corrected TEXT,
  retry TEXT,
  ignored TEXT NOT NULL DEFAULT '[]'
);
--> statement-breakpoint
INSERT INTO new_ocr_jobs (item, file, status, error, tries, original, corrected, retry, ignored)
SELECT key_item.value, old.file, old.status, old.error, old.tries, old.original, old.corrected, old.retry, old.ignored
FROM ocr_jobs old
LEFT JOIN id_map key_item ON key_item.kind='submissions' AND key_item.original=CAST(old.item AS TEXT)
ORDER BY old.rowid;
--> statement-breakpoint

CREATE TABLE new_audit_logs (
  id TEXT PRIMARY KEY NOT NULL DEFAULT (random_id())
      CONSTRAINT audit_logs_id_format CHECK (
        length(id)=16 AND id NOT GLOB '*[^a-z0-9]*' AND id GLOB '*[a-z]*' AND id GLOB '*[0-9]*'
      ),
  user TEXT NOT NULL REFERENCES admins(id),
  action TEXT NOT NULL,
  created TEXT NOT NULL
);
--> statement-breakpoint
INSERT INTO new_audit_logs (user, action, created)
SELECT key_user.value, old.action, old.created
FROM audit_logs old
LEFT JOIN id_map key_user ON key_user.kind='admins' AND key_user.original=CAST(old.user AS TEXT)
ORDER BY old.rowid;
--> statement-breakpoint

DROP TABLE audit_logs;
--> statement-breakpoint
DROP TABLE ocr_jobs;
--> statement-breakpoint
DROP TABLE files;
--> statement-breakpoint
DROP TABLE changes;
--> statement-breakpoint
DROP TABLE submissions;
--> statement-breakpoint
DROP TABLE receipts;
--> statement-breakpoint
DROP TABLE registration_teachers;
--> statement-breakpoint
DROP TABLE registration_members;
--> statement-breakpoint
DROP TABLE registrations;
--> statement-breakpoint
DROP TABLE teams;
--> statement-breakpoint
DROP TABLE team_members;
--> statement-breakpoint
DROP TABLE contest_tag_links;
--> statement-breakpoint
DROP TABLE contest_tags;
--> statement-breakpoint
DROP TABLE collection_links;
--> statement-breakpoint
DROP TABLE contests;
--> statement-breakpoint
DROP TABLE directory;
--> statement-breakpoint
DROP TABLE sessions;
--> statement-breakpoint
DROP TABLE admins;
--> statement-breakpoint
ALTER TABLE new_admins RENAME TO admins;
--> statement-breakpoint
CREATE UNIQUE INDEX admins_login_unique ON admins(login) WHERE deleted = 0;
--> statement-breakpoint
ALTER TABLE new_sessions RENAME TO sessions;
--> statement-breakpoint
ALTER TABLE new_directory RENAME TO directory;
--> statement-breakpoint
ALTER TABLE new_contests RENAME TO contests;
--> statement-breakpoint
ALTER TABLE new_collection_links RENAME TO collection_links;
--> statement-breakpoint
ALTER TABLE new_contest_tags RENAME TO contest_tags;
--> statement-breakpoint
ALTER TABLE new_contest_tag_links RENAME TO contest_tag_links;
--> statement-breakpoint
CREATE INDEX contest_tag_links_tag ON contest_tag_links(tag);
--> statement-breakpoint
ALTER TABLE new_team_members RENAME TO team_members;
--> statement-breakpoint
ALTER TABLE new_teams RENAME TO teams;
--> statement-breakpoint
ALTER TABLE new_registrations RENAME TO registrations;
--> statement-breakpoint
CREATE INDEX registrations_team ON registrations(team);
--> statement-breakpoint
ALTER TABLE new_registration_members RENAME TO registration_members;
--> statement-breakpoint
ALTER TABLE new_registration_teachers RENAME TO registration_teachers;
--> statement-breakpoint
ALTER TABLE new_receipts RENAME TO receipts;
--> statement-breakpoint
CREATE INDEX receipts_contest ON receipts(contest);
--> statement-breakpoint
ALTER TABLE new_submissions RENAME TO submissions;
--> statement-breakpoint
CREATE INDEX submissions_contest_type ON submissions(contest, type);
--> statement-breakpoint
ALTER TABLE new_changes RENAME TO changes;
--> statement-breakpoint
ALTER TABLE new_files RENAME TO files;
--> statement-breakpoint
CREATE UNIQUE INDEX files_contest_digest ON files(contest, digest);
--> statement-breakpoint
CREATE INDEX files_item ON files(item);
--> statement-breakpoint
CREATE INDEX files_source ON files(source);
--> statement-breakpoint
ALTER TABLE new_ocr_jobs RENAME TO ocr_jobs;
--> statement-breakpoint
CREATE INDEX ocr_jobs_item ON ocr_jobs(item);
--> statement-breakpoint
ALTER TABLE new_audit_logs RENAME TO audit_logs;
--> statement-breakpoint
DROP TABLE material_data;
--> statement-breakpoint
DROP TABLE id_map;
--> statement-breakpoint
INSERT OR REPLACE INTO settings(name,value) SELECT 'renameUploads','contests' WHERE EXISTS (SELECT 1 FROM files);
