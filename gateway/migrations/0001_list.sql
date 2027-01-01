-- The list of hosted Things that are not in hosted.json, docs/hosting.md#the-list-in-the-database.
-- A file here never changes once it is on main. A change is a new file that only adds something.

-- Whose database this is. database.mjs writes the one line, and the Worker of another host name takes nothing from it.
CREATE TABLE gateway (
  one INTEGER PRIMARY KEY CHECK (one = 1),
  host TEXT NOT NULL
) STRICT;

-- One line for each Thing with the version of its key, as in hosted.json. No key, no name and no address.
CREATE TABLE things (
  id TEXT PRIMARY KEY CHECK (length(id) = 36 AND id NOT GLOB '*[^0-9a-f-]*'),
  version INTEGER NOT NULL CHECK (version > 0)
) STRICT, WITHOUT ROWID;

-- A key that has ended never works again. So a version only rises, and a line stays for good.
CREATE TRIGGER things_version_rises BEFORE UPDATE OF id, version ON things
WHEN NEW.id IS NOT OLD.id OR NEW.version < OLD.version
BEGIN
  SELECT RAISE(ABORT, 'a version only rises');
END;

-- REPLACE takes a line away without the next trigger, and with it all that the line says. So a new key is always an UPDATE.
CREATE TRIGGER things_line_stays BEFORE INSERT ON things
WHEN EXISTS (SELECT 1 FROM things WHERE id = NEW.id)
BEGIN
  SELECT RAISE(ABORT, 'a line is never replaced');
END;

CREATE TRIGGER things_stay BEFORE DELETE ON things
BEGIN
  SELECT RAISE(ABORT, 'a line stays');
END;
