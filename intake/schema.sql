-- One row for each Thing registered without a GitHub account. The only place where a contact is kept.
CREATE TABLE IF NOT EXISTS registration (
  thing TEXT PRIMARY KEY,
  collection TEXT NOT NULL,
  contact TEXT,                     -- private email, NULL once refused or once removal is asked. Never sent to GitHub
  notes TEXT,
  consent TEXT NOT NULL,            -- version of the consent text the person accepted
  receipt TEXT NOT NULL,            -- SHA-256 of the receipt the client made and keeps
  state TEXT NOT NULL CHECK (state IN ('waiting', 'review', 'listed', 'refused', 'removing')),
  pull INTEGER,                     -- number of the pull request
  version TEXT NOT NULL,            -- random, new at each change, so the daily job cannot act on an old copy
  changed INTEGER NOT NULL          -- Unix seconds
);
