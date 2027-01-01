-- How a Thing comes into the list by the desk, docs/desk.md. No name, no address and no key. A receipt is a random text that only the phone
-- has, and here is its SHA-256.

-- The switch of the desk. It is off until the owner opens it.
ALTER TABLE gateway ADD COLUMN is_open INTEGER NOT NULL DEFAULT 0 CHECK (is_open IN (0, 1));

-- Who may ask for the key, the number of the notice that was on the page, and when the place was given, in seconds since 1970.
ALTER TABLE things ADD COLUMN receipt TEXT CHECK (length(receipt) = 64);
ALTER TABLE things ADD COLUMN notice INTEGER;
ALTER TABLE things ADD COLUMN made INTEGER NOT NULL DEFAULT 0 CHECK (made >= 0);
CREATE INDEX things_made ON things (made);

-- A person was on the page and said yes. It opens the way to one key, for an hour.
CREATE TABLE passes (
  id TEXT NOT NULL CHECK (length(id) = 36),
  receipt TEXT NOT NULL CHECK (length(receipt) = 64),
  notice INTEGER NOT NULL,
  at INTEGER NOT NULL,
  PRIMARY KEY (id, receipt)
) STRICT, WITHOUT ROWID;
CREATE INDEX passes_at ON passes (at);

-- The key and the end of the pass are one change, so a pass never gives two keys.
CREATE TRIGGER things_use_pass AFTER INSERT ON things
BEGIN
  DELETE FROM passes WHERE id = NEW.id;
END;
CREATE TRIGGER things_use_pass_again AFTER UPDATE OF version ON things
BEGIN
  DELETE FROM passes WHERE id = NEW.id;
END;
