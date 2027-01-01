-- How often the files of a new Thing changed its line on one day, docs/hosting.md#the-four-states. The database has room for so many changes a day for all
-- Things together, so each one has a limit of its own. The day is in UTC, as days since 1970.
ALTER TABLE things ADD COLUMN new_day INTEGER NOT NULL DEFAULT 0 CHECK (new_day >= 0);
ALTER TABLE things ADD COLUMN new_changes INTEGER NOT NULL DEFAULT 0 CHECK (new_changes >= 0);
