// The limits of the Worker. How long a row stays is decided by the daily job alone, since only it knows what is on main.
// See scripts/lib/intake.mjs and the table in docs/intake.md.
// Rows that wait for the daily job, also those their owner took back before they were listed.
export const MAX_WAITING = 100;
// The states that may hold an email address. In every other state it is NULL. A state that can turn back into another one
// is always here, since a deleted address does not come back. It goes only when the owner asks for removal, when the
// Thing is refused, or with the row.
export const WITH_CONTACT = ['waiting', 'review', 'listed', 'outdated', 'replaced'];
