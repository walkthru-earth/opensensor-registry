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
  listed_hash TEXT,                 -- SHA-256 of the values that pull request put on main. Only that entry is ever removed
  silent INTEGER NOT NULL DEFAULT 0, -- days in a row on which a check ran and the store gave no answer
  version TEXT NOT NULL,            -- random, new at each change, so the daily job cannot act on an old copy
  created INTEGER NOT NULL,         -- Unix seconds of the first registration with this receipt
  changed INTEGER NOT NULL          -- Unix seconds of the last change, or of the last check of a waiting row
);
