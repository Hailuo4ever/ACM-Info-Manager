ALTER TABLE contest_tags ADD COLUMN position INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
UPDATE contest_tags SET position = id;
--> statement-breakpoint
-- Existing registrations may have used a different name from the team's current name.
-- Group those entries by the name used and the same canonical set of members.
CREATE TEMP TABLE named_lineups AS
SELECT r.id, r.name, t.memberKey
FROM registrations r JOIN teams t ON r.team = t.id
WHERE r.name <> t.name;
--> statement-breakpoint
INSERT OR IGNORE INTO teams (name, memberKey)
SELECT DISTINCT name, memberKey FROM named_lineups;
--> statement-breakpoint
INSERT INTO team_members (team, member, alias)
SELECT t.id, m.member, m.alias FROM teams t
JOIN registration_members m ON m.registration = (
  SELECT max(l.id) FROM named_lineups l WHERE l.name = t.name AND l.memberKey = t.memberKey
) WHERE NOT EXISTS (SELECT 1 FROM team_members tm WHERE tm.team = t.id) ORDER BY m.id;
--> statement-breakpoint
UPDATE registrations SET team = t.id
FROM named_lineups l JOIN teams t ON t.name = l.name AND t.memberKey = l.memberKey
WHERE registrations.id = l.id;
--> statement-breakpoint
DROP TABLE named_lineups;
