-- For one change of a yes that runs while files of the same Thing go in, and for a database that went back in time, docs/hosting.md#when-the-database-goes-back-in-time.

-- 1 while each Thing of the database waits, whatever its line says. An ended key stays ended.
ALTER TABLE gateway ADD COLUMN is_paused INTEGER NOT NULL DEFAULT 0 CHECK (is_paused IN (0, 1));
-- The last data file from a time when the Thing moved that the store took, as the part of its name that its File Item shares. So that Item goes in also
-- when the yes ended between the two.
ALTER TABLE things ADD COLUMN moved TEXT CHECK (length(moved) BETWEEN 1 AND 64);
-- The last day in UTC on which that name was written down, as days since 1970, and how often on that day. The database has room for so many changes a day
-- for all Things together, so each Thing has a limit of its own.
ALTER TABLE things ADD COLUMN moved_day INTEGER NOT NULL DEFAULT 0 CHECK (moved_day >= 0);
ALTER TABLE things ADD COLUMN moved_files INTEGER NOT NULL DEFAULT 0 CHECK (moved_files >= 0);
