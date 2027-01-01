-- What the daily check says about a Thing of the database, docs/hosting.md#the-daily-report. Times are seconds since 1970.

-- The time of the last token that brought a report, and when the checks of that report began. Both only rise, so a token counts once and a
-- report never comes after a newer one.
ALTER TABLE gateway ADD COLUMN report_token INTEGER NOT NULL DEFAULT 0 CHECK (report_token >= 0);
ALTER TABLE gateway ADD COLUMN report_at INTEGER NOT NULL DEFAULT 0 CHECK (report_at >= 0);

-- When the last check with a result began, and on how many days in a row its files had a fault. A good day makes it 0 again.
ALTER TABLE things ADD COLUMN checked INTEGER NOT NULL DEFAULT 0 CHECK (checked >= 0);
ALTER TABLE things ADD COLUMN faults INTEGER NOT NULL DEFAULT 0 CHECK (faults >= 0);
