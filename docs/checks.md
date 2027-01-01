# The checks in detail

The steps are in the [README](../README.md#what-the-check-looks-at), with the table of what each rule does
to a Thing. This page has the limits of a run, the check of the store and how a mark ends.

## The time of a run

Eight Things are checked at a time, and no read of a Collection goes on after the first 10
minutes of a run. The checks of a Collection read just before that can add up to 80 seconds.
That limit is ours, so it never marks a Thing.

- A Thing whose Collection the build did not read in time keeps its status, its facts and its
  dates from the last `index.json`, and it stays linked when it was linked. `last_checked`
  keeps the older date, and the log says that the Thing was not read. Such a run does not start
  its 30 days, and the time does not count to them.
- A Thing with no usable earlier entry for its address has nothing to keep. It is `unread`, and
  it is not linked until a run reads it. So a linked Thing leaves the Catalog when its address
  changed, or the site has no last `index.json`, and that run does not read it.
- The time counts as ours when it ends before the store had all of its 3 tries. A store that
  had them and gave no good answer is `unreachable`.
- Each run starts with the Things that were read longest ago, and those never read come first.
  One that was read but whose store had no time counts from its turn before that.
  Among Things last read at the same time the order is another one in each run.
- In a pull request an entry that was not read in time is `unread` and fails the check. Run the
  check again, or change fewer entries in one pull request.

## A hosted Thing that moves

A Thing in `gateway/hosted.json` whose Collection says `moving` needs a line in `gateway/moving.json`, which stands for [the yes of its owner](hosting.md#a-sensor-that-moves). Without
one it is `invalid`, in a pull request and in the daily run, and nothing else of it is checked. It is a rule about the shared place and not about the data, so opensensor-validator does not
have it. A Thing in the store of its owner is not looked at, and neither is one that got its place from [the desk](desk.md). Only the gateway knows the yes of that one, and it lets no moving file in without it. The run of development compares its own two lists, so a yes there never counts here.

## The check of the store

Step 9 runs [opensensor-validator](https://github.com/walkthru-earth/opensensor-validator)
at the commit in [spec.json](../spec.json), with the packages of its own lock file. It reads
the newest three months of the Thing. In these it reads up to 200 of the newest data files, each
with its File Item and Parquet footer, the Catalogs with their guides, and a listing when the
store gives one. Nothing older is read or reported. Its
[RULES.md](https://github.com/walkthru-earth/opensensor-validator/blob/main/RULES.md)
explains each rule id.

A Thing is marked only for what its board wrote, which is `collection.json` with its two
guides, the File Items and the Parquet files. A finding about anything else is at most a
warning, whatever its rule. That holds for the root, year and month Catalogs with their
guides and for `items.parquet`, which the catalog host writes later, for the thumbnail,
and for a listing. A month Catalog that links a File Item which is gone is a warning too,
since the stale document is the one of the host. Lost data keeps its own rules. A File Item
without its Parquet file is `OST-PAR-001`, and with a listing a Parquet file that lost its
File Item is `OST-PAR-002`, once [its board had the time to send it](#a-check-that-meets-an-upload). When the store answers 403 for that File Item, it is a failed read,
`OST-CRL-001`. Without a listing, a newest File Item that is gone means that the store was not
checked in full. The thumbnail counts as one only when its `href` is `./` and a
plain file name that ends in `.png`, `.jpg`, `.jpeg` or `.webp`, in lower case.

The [table in the README](../README.md#the-check-of-the-store) has the effect of each rule.

A Thing can change between fixed and moving, and its finished files stay as they are. So each File Item is compared with the
footer of its own file, and one that differs is `OST-ITM-008`, which marks the Thing. The Collection names the mobility of the
newest file that has a File Item. When it does not, that is only the warning `OST-COL-009`, since a board writes the file first and the
Collection after it.

A warning never starts the 30 days after which a Thing leaves the Catalog. The check of the
store gives `unreachable` only when the Collection could not be read, or when a document of the
board could not be read and none of the newest File Items was read together with its Parquet
file. When one was, the store counts as not checked in full and the Thing is not marked, since
some stores answer 403 for a file that its owner deleted. So when only the new data files cannot be
read, the Thing shows as `unreachable` only at the third daily run after that began. The first two still
find older files that can be read, and until then only a warning and an old `store_checked` show it.
The table in `scripts/lib/store.mjs` sets this.

### A check that meets an upload

A board sends a data file, then its File Item, the oldest first, and the Collection when no other file waits. So a check can find a data file with no
File Item, or a Collection that is behind its files. opensensor-validator says by the time of the upload whether the rest can still come.

| The check finds | While the board can still send the rest | After that |
| --- | --- | --- |
| A data file with no File Item | `OST-CRL-013`, for 75 minutes after the upload of the data file | `OST-PAR-002`, an error |
| A Collection that is behind its files | `OST-CRL-008` on `collection.json`, for 75 minutes, and for up to 8 hours while the board sends files that waited | `OST-COL-003`, an error |

- **Until then nothing is decided.** It is a warning, sets no mark and ends no mark of a fault, and the store counts as not checked in full.
- When nothing else is an error, the run looks at the Thing again, 45 seconds after the first look at all Things ended. They wait together, so many of them
  cost one wait, and only they are read again. **The second answer counts.** The first one stays when the 10 minutes leave no time for it, or when it got no answer.
- An error is final and gets no second look.
- A store that does not say when a file was uploaded has 30 minutes from the end of the file in place of these times.
- The daily check of [the shared store](hosting.md#the-daily-report) does the same, and reports nothing for a Thing while it is not decided.

The [README of the validator](https://github.com/walkthru-earth/opensensor-validator#a-board-that-is-still-sending) has the reasons for these times.

The daily run is planned for 02:50 UTC, some minutes after the boards sent their files. GitHub often starts it hours later and at any minute, so the
second look does the work and not the time.

### Limits and what a check costs

- One Thing usually costs 410 to 425 requests, however old it is. Each of the 200 files costs two,
  and each of the three months about four. A listing costs one more for each further 1,000 names
  of a month, up to 20 for one month. Links to files that are gone cost up to about 40 more, and
  each read that has to be tried again costs one. Left over Catalogs in folders with a date after
  the check cost up to 70 more. The limit is the 120 seconds.
  This was measured with 200 files in the one month or 70 in each month and an answer after 0.45 seconds, from a stand
  in for the network.

  | Months in the store | Requests with a listing | Time | Requests without one | Time |
  | --- | --- | --- | --- | --- |
  | 1 | 414 | 30 s | 412 | 29 s |
  | 12 | 423 | 35 s | 418 | 33 s |
  | 36 | 423 | 35 s | 418 | 33 s |

- Three months are enough for the newest 200 files. A Thing that writes a file every 15 minutes
  has them in about two days, so in at most two months. The third is for a month with only a few files.
  A Thing that has fewer than 200 files in its newest three months is checked with those. A month
  counts when it has a file or a Catalog, so one whose files were deleted still counts while its
  Catalog is there.
- The 200 are two full days of 96 files and 8 more, for further files of a window such as `_02`. A board
  sends its oldest file first, so the files that came since the last run are also the newest by name.
  They are all checked when no more than 200 came. That holds up to about 50 hours between two runs, so
  for a run that starts late, and for one that is skipped when the next one is not much later than
  usual. It also holds for a board that was offline for about a day.
- These files are not seen. When more than 200 come between two runs, such as after some days offline,
  the oldest of them are not checked. Neither is a file that comes behind 200 newer ones, such as from an
  old card or a copy that somebody uploads by hand. An older file is not checked again when it changes.
- A wrong file marks its Thing until 200 newer files are there, which is about two days, or until it is
  mended. That is far from the 30 days. After a move of the pins to another version of the spec the
  files of the version before count as wrong for the same time.
- The check reads the footer of each Parquet file and not its rows, the header mode of the validator.
  The footer has the first and the last time, so rows outside the window of the name are found. A
  damaged row, a wrong checksum and a wrong footer are not. See [deep mode](#deep-mode).
- A listing of more than 20,000 names in one month is given up. The year and month Catalogs then
  lead to the newest files they link. When those Catalogs are more than two days behind the
  Collection, the store counts as not checked in full.
- Files that start more than one day after the check are not read and take no place among the 200, so
  a fault in them is not seen. While a store has such files it counts as not checked in full.
- While such files are left out, a template link of the Collection that does not fit the newest file
  that was read shows only as the warning `OST-CRL-008`. It sets no mark, and it keeps an old one.
- A year or month Catalog can be left over in a folder with such a date after its files were
  deleted. When a full listing shows no data file and no File Item there, the folder does not count.
  Its Catalogs are checked like any other, so a dead link in one is a warning. A wrong name there,
  or a template link that does not fit the newest file, can mark the Thing. The folder still
  counts without a listing, when it is beyond the first 10 such folders or 20 such Catalogs, when
  its listing fails or is too long, and when a File Item that its Catalog links could not be read.
- When a full listing does not have a year or month Catalog that is still linked, and its read fails,
  the store can still count as checked in full. The listing leads to the files without it.
- A store without a listing is only as fresh as the `updated` that its owner writes.
- On a store without a listing that answers 403 for a missing file, a Thing counts as
  `unreachable` when every one of the newest linked data files that the check reads was
  deleted, until newer files are linked or the dead links are dropped from the month Catalogs.
- On a store with a listing that answers 403 for a missing file, a dead link in a month Catalog
  looks like a File Item that could not be read. It keeps a mark until the host drops the link.
  When no File Item was read together with its Parquet file, it can also make the Thing
  `unreachable`. When the listing shows no data file at all, such a link counts for nothing. A link
  to a File Item that starts more than one day after the check sets no mark and keeps none by itself,
  when `OST-NAM-004` names its folder.
- A check during an upload can mark a Thing for one day, which never removes it from the
  Catalog, since that takes 30 days.
- The check runs in a process of its own. It starts no read after 120 seconds or 64 MiB, and
  a process that still runs after 150 seconds is stopped. A store that needs 1.6 seconds for each answer
  ends in that time.
- A limit, a crash or a report that cannot be read never marks a Thing. It is a warning that
  the store was not checked, or not in full. `store_checked` in `index.json` says when it last was.
- Both commands first run the validator once on a small good store from its own tests. When
  that fails they stop before they read any Thing.
- In the worst case one Thing takes 294 seconds. That is 64 for three tries to read the
  Collection, 80 for its checks and 150 for its store. So at least 16 Things get every check in
  the 10 minutes, eight at a time and two after each other. At about 35 seconds for one
  Thing, as measured on two from outside GitHub, about 135 fit. Above that the Things take turns, and
  above twice that a turn comes less often than every two days, so files are missed again.
- A store whose turn comes after the 10 minutes is not checked in that run, which is a
  warning too.

### Deep mode

The validator recommends its deep mode for a daily check, and it also reads every row. On 2026-12-31 it
cost the same requests and time as the header mode for the newest 200 files of the two Things, 25 and
54 percent more bytes, and found nothing more. [The daily check of the shared store](hosting.md#the-daily-report)
uses it, and a fault there only counts a day. The build uses it for [the Things with no entry](hosting.md#the-public-list), in the same time limits, and there a fault marks the Thing. The checks of an entry do not use it yet. They need these first.

- Test stores with right rows. `test/store-months.mjs` changes the footers and not the rows.
- A look at the memory. Up to eight files are unpacked at a time for each of eight Things, and the memory
  limit of the process does not count buffers.
- A decision on what its rules do to a Thing, since `OST-ITM-004`, `OST-ITM-011`, `OST-ROW-006`,
  `OST-ROW-008` and `OST-ROW-009` would mark it as `invalid`.

### How a mark ends

A check that did not end does not clear a mark either.

- `store_mark` in `index.json` holds the mark that a check of the store set. The Thing keeps its
  status, its errors and its dates until a check runs to its end, reads all that it asks for of
  what the board wrote, and finds it good. `warnings` say what the last run did.
- What the host writes never keeps a mark, and neither does a Thing that has no data file. The
  table below has the two exceptions, a Catalog that could not be read and files that start after
  the check. Many left over Catalogs can also use up the time, which keeps a mark.
  This is another question than `store_checked`, which also needs the newest data files.
- The mark `unreachable` of a store says only that its data could not be read. So it also ends
  when a check reads a File Item with its Parquet file.
- On a store without a listing a mark can also end on a day when a year or month Catalog could
  not be read, since nothing else leads to the newest files. The same holds on a day when a listing
  fails. The next check that finds the fault sets the mark again with a new date.
- A Collection that fails in between, or a run with no time for the Thing, does not take the mark
  away. A changed address does, and so does a site with no last `index.json`.
- A mark from the Collection alone ends with a good read of the Collection, also when the store
  was not checked.

| Reason why a check is not complete | Keeps a mark |
| --- | --- |
| `OST-CRL-001`, `OST-CRL-008` or `OST-CRL-011` on a document of the board | Yes, it was not read, or not in full |
| The same on a document of the host, the thumbnail or a listing | No, the board did not write it |
| `OST-CRL-001` or `OST-CRL-008` on a File Item that starts after the check and that a full listing does not have, when `OST-NAM-004` names its folder | No, only a left over Catalog of the host names it. The line on `OST-NAM-004` comes first |
| `OST-CRL-013`, a data file whose File Item can still come | Yes, nobody knows yet whether the pair is good |
| `OST-CRL-002`, a crash or no time | Yes, the check did not run to its end |
| `OST-CRL-008` on a folder that is no part of the layout, or on too many names or years | No, none of the newest files is there. The next but one line comes first |
| `OST-CRL-003` or `OST-CRL-012`, older files or months were left out | No, the check was not asked to read them |
| No data file was found, older files or months were left out, and there is no full listing and a Catalog or the listing could not be read | Yes, the check saw no data and there is more |
| `OST-CRL-009`, no data file in any other case | No, there is nothing wrong to see. That holds also when only Catalogs still name the newest months, unless the next line fits |
| `OST-NAM-004`, files that start after the check were left out | Yes when no data file was read, since the check saw nothing of what the board wrote in them. A folder with only left over Catalogs counts in the cases named above. No in any other case |
| `OST-CRL-010`, a gap in the validator | Yes, since what the board wrote was not checked in full. Not on a document of the host |
| `OST-LNK-001` on `collection.json`, it was gone when the check read it | Yes, what it says was not checked |
| `OST-LNK-001` on any other document, a Catalog links what is gone | No, the stale document is the one of the host |
| `OST-LNK-005`, the Catalogs are behind | No, the host is late |

### The 30 days and the order

Both follow the same idea as the table above.

- When the run had no time for the check, or could not start it, the time does not count to the
  30 days, and the Thing waits. The next run reads it before those that had their turn after
  it, see `store_waiting_since`. What a check could not read before the end of the run stopped it
  marks nothing.
- When the check started and reached its own limits or failed, the time counts for a Thing that is
  already marked. So a marked Thing gets a good check or leaves the Catalog after 30 days.
  In the shared store it stays while its board sends nothing, see [the 30 days](output.md#the-30-days).
- When the validator gave no report on any store in a run, on two or more, the fault is more
  likely ours. Then the time of these checks does not count. With one store nobody can tell.
- The self test shows that the validator starts and works on a local folder. It does not show
  that reads over the network work.
- A marked Thing whose store is so slow that the newest three months, with any left over Catalogs,
  take longer than the 120 seconds keeps its mark also when it was mended. The age of a store is no
  reason for that.

### In a pull request

- An entry is `unchecked` and fails when the end of the run came before a data file of its store
  was read, or when the check could not start. Run the check again, or change fewer entries in
  one pull request.
- A store that was checked in part passes with its warning, such as a large one, one without a
  listing or a new one with no data.
