-- The yes of a Thing for files from a time when it moves, docs/hosting.md#the-yes-of-a-thing-in-the-database. Times are seconds since 1970. A yes
-- begins with a quarter of an hour, where the window of a file begins too.

-- From when on its files wait for a day. It comes with the first yes and stays for good, also when the yes has ended.
ALTER TABLE things ADD COLUMN waits INTEGER CHECK (waits > 0 AND waits % 900 = 0);
-- From when on its moving files may go in. NULL when it has no yes, or when the yes has ended. So there is no yes without the wait.
ALTER TABLE things ADD COLUMN moves INTEGER CHECK (moves IS NULL OR (moves % 900 = 0 AND waits IS NOT NULL AND moves >= waits));
-- The number of the notice that was on the page for it. NULL when a maintainer wrote the yes down.
ALTER TABLE things ADD COLUMN moves_notice INTEGER;
-- 1 when its board sent a file that has to wait. Until the first one goes in nothing else says that the key is in use.
ALTER TABLE things ADD COLUMN tried INTEGER NOT NULL DEFAULT 0 CHECK (tried IN (0, 1));

CREATE TRIGGER things_wait_stays BEFORE UPDATE OF waits ON things
WHEN OLD.waits IS NOT NULL AND NEW.waits IS NOT OLD.waits
BEGIN
  SELECT RAISE(ABORT, 'a wait stays');
END;

-- A yes that runs keeps its time. To begin later it ends first.
CREATE TRIGGER things_yes_keeps_time BEFORE UPDATE OF moves ON things
WHEN OLD.moves IS NOT NULL AND NEW.moves IS NOT NULL AND NEW.moves IS NOT OLD.moves
BEGIN
  SELECT RAISE(ABORT, 'a yes keeps its time');
END;
