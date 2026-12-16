ALTER TABLE directory RENAME COLUMN archived TO inactive;
--> statement-breakpoint
CREATE TABLE contest_tags (
  id INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL,
  name TEXT NOT NULL UNIQUE,
  color TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1
);
--> statement-breakpoint
CREATE TABLE contest_tag_links (
  contest TEXT NOT NULL REFERENCES contests(id) ON DELETE CASCADE,
  tag INTEGER NOT NULL REFERENCES contest_tags(id) ON DELETE CASCADE,
  PRIMARY KEY (contest, tag)
);
--> statement-breakpoint
CREATE INDEX contest_tag_links_tag ON contest_tag_links(tag);
--> statement-breakpoint
INSERT INTO contest_tags (name, color)
SELECT series, CASE (row_number() OVER (ORDER BY series) - 1) % 6
  WHEN 0 THEN 'blue' WHEN 1 THEN 'green' WHEN 2 THEN 'purple'
  WHEN 3 THEN 'orange' WHEN 4 THEN 'cyan' ELSE 'magenta' END
FROM (SELECT DISTINCT trim(data ->> 'series') AS series FROM contests WHERE trim(data ->> 'series') <> '');
--> statement-breakpoint
INSERT INTO contest_tag_links (contest, tag)
SELECT c.id, t.id FROM contests c JOIN contest_tags t ON t.name = trim(c.data ->> 'series');
--> statement-breakpoint
UPDATE contests SET data = json_remove(data, '$.series');
--> statement-breakpoint
UPDATE contests SET data = json_set(data, '$.expenses.mode', '关闭') WHERE data ->> '$.expenses.mode' = '归档';
--> statement-breakpoint
UPDATE contests SET data = json_set(data, '$.awards.mode', '关闭') WHERE data ->> '$.awards.mode' = '归档';
--> statement-breakpoint
ALTER TABLE contests DROP COLUMN archived;
--> statement-breakpoint
-- Teachers on existing registrations already belong to those contests.
DROP TABLE team_teachers;
--> statement-breakpoint
-- A legacy team missing its current roster can recover the last registered one.
INSERT INTO team_members (team, member, alias)
SELECT t.id, m.member, m.alias FROM teams t
JOIN registration_members m ON m.registration = (
  SELECT max(r.id) FROM registrations r WHERE r.team = t.id
) WHERE NOT EXISTS (SELECT 1 FROM team_members tm WHERE tm.team = t.id) ORDER BY m.id;
--> statement-breakpoint
CREATE TABLE new_teams (
  id INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL,
  name TEXT NOT NULL,
  memberKey TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  UNIQUE(name, memberKey)
);
--> statement-breakpoint
INSERT INTO new_teams (id, name, memberKey, version)
SELECT t.id, t.name, json_group_array(m.member ORDER BY m.member), t.version
FROM teams t JOIN team_members m ON m.team = t.id GROUP BY t.id;
--> statement-breakpoint
-- Older versions allowed changing rosters. Reconnect each distinct historical lineup to its own team.
CREATE TEMP TABLE old_lineups AS
SELECT r.id, r.name, r.team, json_group_array(m.member ORDER BY m.member) AS memberKey
FROM registrations r JOIN registration_members m ON m.registration = r.id GROUP BY r.id;
--> statement-breakpoint
INSERT OR IGNORE INTO new_teams (name, memberKey)
SELECT l.name, l.memberKey FROM old_lineups l JOIN new_teams t ON t.id = l.team WHERE t.memberKey <> l.memberKey;
--> statement-breakpoint
INSERT INTO team_members (team, member, alias)
SELECT t.id, m.member, m.alias FROM new_teams t
JOIN registration_members m ON m.registration = (
  SELECT max(l.id) FROM old_lineups l WHERE t.name = l.name AND t.memberKey = l.memberKey
) WHERE NOT EXISTS (SELECT 1 FROM team_members tm WHERE tm.team = t.id) ORDER BY m.id;
--> statement-breakpoint
CREATE TABLE new_registrations (
  id INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL,
  contest TEXT NOT NULL REFERENCES contests(id),
  team INTEGER REFERENCES teams(id) ON DELETE SET NULL,
  name TEXT,
  member INTEGER REFERENCES directory(id),
  alias TEXT NOT NULL DEFAULT '',
  waived TEXT NOT NULL,
  progress TEXT NOT NULL,
  CONSTRAINT registration_kind CHECK (
    (name IS NOT NULL AND member IS NULL AND alias = '') OR
    (team IS NULL AND name IS NULL AND member IS NOT NULL)
  ),
  UNIQUE (contest, team), UNIQUE (contest, member)
);
--> statement-breakpoint
INSERT INTO new_registrations (id, contest, team, name, member, alias, waived, progress)
SELECT r.id, r.contest, CASE WHEN t.memberKey <> l.memberKey THEN matched.id ELSE r.team END,
       r.name, r.member, r.alias, r.waived, r.progress
FROM registrations r LEFT JOIN old_lineups l ON l.id = r.id
LEFT JOIN new_teams t ON t.id = r.team
LEFT JOIN new_teams matched ON matched.name = l.name AND matched.memberKey = l.memberKey;
--> statement-breakpoint
DROP TABLE old_lineups;
--> statement-breakpoint
UPDATE sqlite_sequence SET seq = max(seq, coalesce((SELECT seq FROM sqlite_sequence WHERE name = 'registrations'), 0)) WHERE name = 'new_registrations';
--> statement-breakpoint
DROP TABLE registrations;
--> statement-breakpoint
DROP TABLE teams;
--> statement-breakpoint
ALTER TABLE new_teams RENAME TO teams;
--> statement-breakpoint
ALTER TABLE new_registrations RENAME TO registrations;
--> statement-breakpoint
CREATE INDEX registrations_team ON registrations(team);
