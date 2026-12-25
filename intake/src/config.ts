// The limits and the retention of the intake. docs/intake.md has the same table, and a test compares the days.
const DAY = 86_400;
export const MAX_WAITING = 100;
// Seconds since the last change. null keeps the row until the daily job ends the state.
export const KEEP = {
  waiting: 14 * DAY,
  refused: 14 * DAY,
  review: null,     // until the pull request is merged or closed
  listed: null,     // while the entry exists
  removing: null,   // until the entry is gone
} as const;
// The states that may hold an email address. In every other state it is NULL.
export const WITH_CONTACT = ['waiting', 'review', 'listed'];
