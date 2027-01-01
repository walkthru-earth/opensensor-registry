-- How a Thing comes into the list by the desk, docs/desk.md. No name, no address and no key. A yes is a SHA-256 that only the phone with the
-- receipt can make again, and nobody can read the UUID out of it.

-- The switch of the desk, which is off until the owner opens it, and how many Things it gives a place in one day, in UTC.
ALTER TABLE gateway ADD COLUMN is_open INTEGER NOT NULL DEFAULT 0 CHECK (is_open IN (0, 1));
ALTER TABLE gateway ADD COLUMN places INTEGER NOT NULL DEFAULT 25 CHECK (places BETWEEN 0 AND 1000);

-- The yes that got the key, the number of the notice that was on the page, and when the place was given, in seconds since 1970.
ALTER TABLE things ADD COLUMN yes TEXT CHECK (length(yes) = 64);
ALTER TABLE things ADD COLUMN notice INTEGER;
ALTER TABLE things ADD COLUMN made INTEGER NOT NULL DEFAULT 0 CHECK (made >= 0);
CREATE INDEX things_made ON things (made);

-- A person was on the page and said yes. It opens the way to one key, for an hour.
CREATE TABLE passes (
  yes TEXT PRIMARY KEY CHECK (length(yes) = 64),
  notice INTEGER NOT NULL,
  at INTEGER NOT NULL
) STRICT, WITHOUT ROWID;
CREATE INDEX passes_at ON passes (at);

-- The key and the end of the pass are one change, so a pass never gives two keys.
CREATE TRIGGER things_use_pass AFTER INSERT ON things
BEGIN
  DELETE FROM passes WHERE yes = NEW.yes;
END;
CREATE TRIGGER things_use_pass_again AFTER UPDATE OF version ON things
BEGIN
  DELETE FROM passes WHERE yes = NEW.yes;
END;
