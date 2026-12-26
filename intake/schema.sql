-- One row for each Thing registered without a GitHub account. The only place where a contact is kept.
CREATE TABLE IF NOT EXISTS registration (
  thing TEXT PRIMARY KEY,
  collection TEXT NOT NULL,
  contact TEXT,                     -- private email, NULL once refused or once removal is asked. Never sent to GitHub
  notes TEXT,
  consent TEXT NOT NULL,            -- version of the consent text the person accepted
  receipt TEXT NOT NULL,            -- SHA-256 of the receipt the client made and keeps
  state TEXT NOT NULL CHECK (state IN ('waiting', 'review', 'listed', 'outdated', 'replaced', 'refused', 'removing')),
  pull INTEGER,                     -- number of the pull request the owner sees now
  listed_pull INTEGER,              -- number of the pull request that listed the Thing. Without it nothing is ever removed
  listed_collection TEXT,           -- address that pull request put on main. Only an entry with it is ever removed
  silent INTEGER NOT NULL DEFAULT 0, -- days in a row on which a check ran and the store gave no answer
  invalid_day INTEGER NOT NULL DEFAULT 0, -- day since 1970 of the first failed check, 0 for none. A good check clears it, a failed one on a later day refuses
  version TEXT NOT NULL,            -- random, new at each change, so the daily job cannot act on an old copy
  created INTEGER NOT NULL,         -- Unix seconds of the first registration with this receipt
  sent INTEGER NOT NULL,            -- Unix seconds at which the owner last sent the values above. No report of the daily job moves it
  changed INTEGER NOT NULL          -- Unix seconds of the last change, also by a report of the daily job
);
