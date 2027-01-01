-- The page where a person says yes to the trips of a sensor that moves, docs/desk.md#a-sensor-that-moves.

-- Its own switch, which is off until the owner opens it. It counts only while the desk is open too.
ALTER TABLE gateway ADD COLUMN is_trips_open INTEGER NOT NULL DEFAULT 0 CHECK (is_trips_open IN (0, 1));
-- 1 when the yes was for trips. A phone has one pass at a time, and the last page that it was on counts.
ALTER TABLE passes ADD COLUMN moves INTEGER NOT NULL DEFAULT 0 CHECK (moves IN (0, 1));
-- When the board sent its first file that has to wait, in seconds since 1970. NULL with tried = 1 when a maintainer made the key, and then it counts for good.
ALTER TABLE things ADD COLUMN tried_at INTEGER CHECK (tried_at > 0);

-- The start of a yes ends its pass, and the end of a yes does so too. So no pass from before can start it again.
CREATE TRIGGER things_yes_uses_pass AFTER UPDATE OF moves ON things
BEGIN
  DELETE FROM passes WHERE yes = NEW.yes;
END;

-- The same as before, but for a place that goes to another phone. That one said yes at another time.
DROP TRIGGER things_yes_keeps_time;
CREATE TRIGGER things_yes_keeps_time BEFORE UPDATE OF moves ON things
WHEN OLD.moves IS NOT NULL AND NEW.moves IS NOT NULL AND NEW.moves IS NOT OLD.moves AND NEW.yes IS OLD.yes
BEGIN
  SELECT RAISE(ABORT, 'a yes keeps its time');
END;
