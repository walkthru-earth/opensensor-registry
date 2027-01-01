-- What a Thing in the list may do now, docs/hosting.md#the-four-states. The counts are rough, and the daily workflow has the exact ones.

-- NULL for a Thing that may upload. hold waits, and goes on as before when it is NULL again. ended is the end of this key.
ALTER TABLE things ADD COLUMN stopped TEXT CHECK (stopped IN ('hold', 'ended'));
-- 1 after the first valid day. Until then the Thing is new, and files and bytes count all that it sent.
ALTER TABLE things ADD COLUMN valid INTEGER NOT NULL DEFAULT 0 CHECK (valid IN (0, 1));
ALTER TABLE things ADD COLUMN files INTEGER NOT NULL DEFAULT 0 CHECK (files >= 0);
ALTER TABLE things ADD COLUMN bytes INTEGER NOT NULL DEFAULT 0 CHECK (bytes >= 0);
-- After it the bytes of one day count, by the number of the day since 1970 in UTC.
ALTER TABLE things ADD COLUMN day INTEGER NOT NULL DEFAULT 0 CHECK (day >= 0);
ALTER TABLE things ADD COLUMN day_bytes INTEGER NOT NULL DEFAULT 0 CHECK (day_bytes >= 0);

-- A key that has ended stays so. Only a new version goes on.
CREATE TRIGGER things_end_is_final BEFORE UPDATE OF stopped ON things
WHEN OLD.stopped = 'ended' AND NEW.stopped IS NOT 'ended' AND NEW.version <= OLD.version
BEGIN
  SELECT RAISE(ABORT, 'an ended key needs a new version');
END;
