# OpenSensor registry

An [OpenSensor](https://github.com/walkthru-earth/opensensor-space-firmware)
Thing is a sensor board that uploads its data to an object store its owner picks.
This registry makes the Things of different owners discoverable as one network.
Each owner adds one small file that points at their Thing, and the registry
checks it and builds one STAC Catalog that links them all.

The data stays in the store of its owner. Nothing is copied here.

## Add a Thing

You need a Thing whose `collection.json` anyone can read over https, and for the first
two ways a GitHub account.

**By hand.** Open a pull request that adds `things/<thing-uuid>.yaml`. The UUID is
the `id` in the `collection.json`, in lower case.

```yaml
collection: https://data.example.org/net/thing=3f2b9c1e-6a7d-4e58-9b1c-2d4f6a8e0c13/collection.json
contact: your-github-username   # or an email address
notes: Optional short text for the reviewers
```

**With the form.** The page in `admin/` writes the same file and opens the pull
request for you, see [docs/cms.md](docs/cms.md). The network page links to it once
its sign in is set up.

**With the intake form, without GitHub.** It is in English and Egyptian Arabic.
It asks only for an email address, and keeps it private. A daily job turns it into a pull
request, see [docs/intake.md](docs/intake.md).

| Field | Required | Meaning |
| --- | --- | --- |
| `collection` | Yes | The https address of the `collection.json`. No user, `?` or `#`, so a signed URL cannot slip in |
| `contact` | Yes, or one of the next two | The person who answers for the entry, as a GitHub username or an email address. **It is public**, here and in the git history |
| `contact_private` | Instead of `contact` | Always `true`. For someone without a GitHub account. The address is not in this repository. The intake writes it, see below |
| `guest` | Instead of `contact` | Always `true`. No contact was given. The Worker writes it for a person with no GitHub account, see [docs/guest.md](docs/guest.md) |
| `notes` | No | At most 280 characters, no email address |

An entry only points. The title, the place, the columns and the dates are read
from the Collection at each build, so a renamed site or a moved Thing never leaves
an old copy here. [schema/entry.schema.json](schema/entry.schema.json) defines the
fields.

The contact stays in the entry file only. The network pages and `index.json` do not
show it, so an email address is not handed to address collectors there. The entry
file itself can still be read by anyone. To take an entry out, see
[CONTRIBUTING.md](CONTRIBUTING.md#remove-a-thing).

## Who may change an entry

The check compares the author of a pull request with the contact.

| Change | Allowed for |
| --- | --- |
| Add an entry with a GitHub username | That user |
| Add an entry with an email address | Anyone. A maintainer asks when in doubt |
| Change or remove an entry with a GitHub username | The contact on `main` |
| Change or remove an entry with an email address | Maintainers |
| Add an entry with `contact_private` | The bot of the intake |
| Remove an entry with `contact_private` | The bot of the intake, not in a pull request that also adds one |
| Change an entry with `contact_private`, or make a contact private | Maintainers |
| Add an entry with `guest` | The bot of the intake |
| Change or remove an entry with `guest`, or take the contact out of an entry | Maintainers |
| Any of these | Maintainers, the owner and members of the organization as GitHub reports them in `author_association` |

[The intake](docs/intake.md) opens pull requests for people without a GitHub account.

- The repository variable `INTAKE_BOT_LOGIN` names its bot. It must be the login of a
  GitHub App made for the intake alone, as in `name[bot]`. The check stops with an error
  for `github-actions[bot]`, since every workflow here would then count as the intake.
- While the variable is not set, only maintainers can add or remove an entry with
  `contact_private`, and only they can add one with `guest`. Any other bot is treated like a person. Then a maintainer has to open
  such a pull request, since an approval does not change its author.
- The bot counts only for a branch of this repository. It cannot change an entry in one
  pull request. It could remove one and add it again in two, and a person reviews each.

The check looks at who **opened** a pull request and not at who pushed to it. Anyone with
write access can push to the branch of the bot. So what protects these rules is the review
of every merge and the protection of `main`, see
[the setup](#set-up-the-repository-once).

## What the check looks at

A pull request is checked only for the entries it changes.

1. The file name is a UUID, and the fields follow the schema.
2. The Collection is read over https within 20 seconds and 1 MiB, with at most 3
   redirects and none to an address that is not https. A store that does not
   answer is tried 3 times.
3. The document has at most 20,000 JSON values and 1,000 items in one list or object. The
   largest known Collection has about 1,500 and 50. Its checks end within 20 seconds, and
   those of the STAC schemas within 60. A document that is too large or too slow is
   `invalid`, and the others are still checked.
4. It is valid STAC 1.1.0, and valid for every extension it names.
5. It follows the [stac-opensensor](https://github.com/walkthru-earth/stac-opensensor)
   profile.
6. Its `id` is the file name.
7. The address ends in `thing=<uuid>/collection.json`, and its `self`, `child` and
   `item` links stay in that folder.
8. The author may make the change, as above. A pull request that changes a file outside
   `things/` fails unless its author is a maintainer.
9. Its store follows the profile, see [below](#the-check-of-the-store). This runs only when
   steps 2 to 7 pass. It reads the newest 24 data files of the newest three months only, and
   a redirect to another host is refused there.

When the address is not in the store the Collection names, the check prints a note
and a reviewer looks at it. It can be a custom domain or a copy.

Eight Things are checked at a time, and no read of a Collection goes on after the first 10
minutes of a run. The checks of a Collection read just before that can add up to 80 seconds.
That limit is ours, so it never marks a Thing.

- A Thing whose Collection the build did not read in time keeps its status, its facts and its
  dates from the last `index.json`, and it stays linked when it was linked. `last_checked`
  keeps the older date, and the log says that the Thing was not read. Such a run does not start
  its 30 days, and the time does not count to them.
- A Thing with no usable earlier entry for its address has nothing to keep. It is `unread`, and
  it is not linked until a run reads it. So a linked Thing leaves the Catalog when its address
  changed, or the last `index.json` could not be read, and that run does not read it.
- The time counts as ours when it ends before the store had all of its 3 tries. A store that
  had them and gave no good answer is `unreachable`.
- Each run starts with the Things that were read longest ago, and those never read come first.
  One that was read but whose store had no time counts from its turn before that.
  Among Things last read at the same time the order is another one in each run.
- In a pull request an entry that was not read in time is `unread` and fails the check. Run the
  check again, or change fewer entries in one pull request.
- A registration of the intake that was not read in time waits for the next run.

Steps 4 and 5 run the scripts of stac-opensensor and its locked
stac-node-validator, at the commit in [spec.json](spec.json). Only the schemas of that
commit and the copies in `schema/vendor/` are used, never one from the web, so the
result does not change until the pin does.

### The check of the store

Step 9 runs [opensensor-validator](https://github.com/walkthru-earth/opensensor-validator)
at the commit in [spec.json](spec.json), with the packages of its own lock file. It reads
the newest three months of the Thing. In these it reads up to 24 of the newest data files, each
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
File Item is `OST-PAR-002`. When the store answers 403 for that File Item, it is a failed read,
`OST-CRL-001`. Without a listing, a newest File Item that is gone means that the store was not
checked in full. The thumbnail counts as one only when its `href` is `./` and a
plain file name that ends in `.png`, `.jpg`, `.jpeg` or `.webp`, in lower case.

| Rule | Reason | Effect here |
| --- | --- | --- |
| `OST-FIL-001` | No thumbnail in the store. The host draws it, and it is optional | A warning |
| `OST-LNK-001` | A Catalog links a document that is gone or not written yet, and the stale document is the one of the host. Or `collection.json` was gone when the check read it | A warning |
| `OST-LNK-002` | A month Catalog does not link a File Item yet. The host writes it | A warning |
| `OST-LNK-004` | The root Catalog does not link the Thing. The host writes it | A warning |
| `OST-CRL-001` | A read failed, such as by an HTTP 403, 429 or 500 | `unreachable` for a document of the board when no File Item was read with its Parquet file, otherwise a warning |
| `OST-CRL-002` | A limit of ours stopped the check. A good store that answers slowly can meet it | A warning |
| `OST-CRL-003` | Older files were left out, since the check asks for the newest 24 | Not shown |
| `OST-CRL-008` | Something is beyond a limit of the validator, which says nothing bad about it | A warning |
| `OST-CRL-009` | No data file was found. The Thing can be new | A warning |
| `OST-CRL-010` | A gap in the validator, not a fault of the store | A warning |
| `OST-CRL-011` | A symbolic link or a special file, only in a local folder | A warning |
| `OST-CRL-012` | Older months were left out, since the check asks for the newest three, or a year Catalog links a name that is no month | Not shown |
| `OST-NAM-004` | Files that start more than one day after the check are not read. The clock of the board can be ahead | A warning |
| `OST-PQT-015` | A file names another board template than the Collection, which is right after an update | Not shown |
| Any other with severity error | The board wrote it wrongly | `invalid`, and a warning when it is not about a document of the board |
| Any other with severity warning | | A warning |

A warning never starts the 30 days after which a Thing leaves the Catalog. The check of the
store gives `unreachable` only when the Collection could not be read, or when a document of the
board could not be read and none of the newest File Items was read together with its Parquet
file. When one was, the store counts as not checked in full and the Thing is not marked, since
some stores answer 403 for a file that its owner deleted. The table in
`scripts/lib/store.mjs` sets this.

- One Thing usually costs 60 to 75 requests, however old it is. Each of the 24 files costs two,
  and each of the three months about four. A listing costs one more for each further 1,000 names
  of a month, up to 20 for one month. Links to files that are gone cost up to about 40 more, and
  each read that has to be tried again costs one. Left over Catalogs in folders with a date after
  the check cost up to 70 more. The limit is the 60 seconds.
  This was measured with 24 files in each month and an answer after 0.45 seconds, from a stand
  in for the network.

  | Months in the store | Requests with a listing | Time | Requests without one | Time |
  | --- | --- | --- | --- | --- |
  | 1 | 62 | 12 s | 60 | 11 s |
  | 12 | 70 | 15 s | 66 | 14 s |
  | 36 | 70 | 16 s | 66 | 14 s |

- Three months are enough for the newest 24 files. A Thing that writes a file every 15 minutes
  has them in 6 hours, so in at most two months. The third is for a month with only a few files.
  A Thing that has fewer than 24 files in its newest three months is checked with those. A month
  counts when it has a file or a Catalog, so one whose files were deleted still counts while its
  Catalog is there.
- The daily check reads the newest files only. It covers about 6 hours of a Thing that
  writes a file every 15 minutes, and an older file is not checked again.
- A listing of more than 20,000 names in one month is given up. The year and month Catalogs then
  lead to the newest files they link. When those Catalogs are more than two days behind the
  Collection, the store counts as not checked in full.
- Files that start more than one day after the check are not read and take no place among the 24, so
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
- The check runs in a process of its own. It starts no read after 60 seconds or 64 MiB, and
  a process that still runs after 90 seconds is stopped.
- A limit, a crash or a report that cannot be read never marks a Thing. It is a warning that
  the store was not checked, or not in full. `store_checked` in `index.json` says when it last was.
- Both commands first run the validator once on a small good store from its own tests. When
  that fails they stop before they read any Thing.
- In the worst case one Thing takes 234 seconds. That is 64 for three tries to read the
  Collection, 80 for its checks and 90 for its store. So at least 16 Things get every check in
  the 10 minutes, eight at a time and two after each other. At about 15 seconds for one
  Thing, as measured on two, about 320 fit.
- A store whose turn comes after the 10 minutes is not checked in that run, which is a
  warning too.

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
  away. A changed address does, and so does a last `index.json` that could not be read.
- A mark from the Collection alone ends with a good read of the Collection, also when the store
  was not checked.

| Reason why a check is not complete | Keeps a mark |
| --- | --- |
| `OST-CRL-001`, `OST-CRL-008` or `OST-CRL-011` on a document of the board | Yes, it was not read, or not in full |
| The same on a document of the host, the thumbnail or a listing | No, the board did not write it |
| `OST-CRL-001` or `OST-CRL-008` on a File Item that starts after the check and that a full listing does not have, when `OST-NAM-004` names its folder | No, only a left over Catalog of the host names it. The line on `OST-NAM-004` comes first |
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

The 30 days and the order follow the same line.

- When the run had no time for the check, or could not start it, the time does not count to the
  30 days, and the Thing waits. The next run reads it before those that had their turn after
  it, see `store_waiting_since`. What a check could not read before the end of the run stopped it
  marks nothing.
- When the check started and reached its own limits or failed, the time counts for a Thing that is
  already marked. So a marked Thing gets a good check or leaves the Catalog after 30 days.
- When the validator gave no report on any store in a run, on two or more, the fault is more
  likely ours. Then the time of these checks does not count. With one store nobody can tell.
- The self test shows that the validator starts and works on a local folder. It does not show
  that reads over the network work.
- A marked Thing whose store is so slow that the newest three months, with any left over Catalogs,
  take longer than the 60 seconds keeps its mark also when it was mended. The age of a store is no
  reason for that.

In a pull request and in the intake.

- An entry is `unchecked` and fails when the end of the run came before a data file of its store
  was read, or when the check could not start. Run the check again, or change fewer entries in
  one pull request.
- A store that was checked in part passes with its warning, such as a large one, one without a
  listing or a new one with no data.
- The intake looks at the Collection only. Its `valid` says nothing about the store, and the pull
  request it opens gets the check of the store.

Run the same check yourself with Node.js 22 or newer and git.

```sh
npm ci --ignore-scripts
npm run validate -- things/<thing-uuid>.yaml
```

## What the build writes

One workflow checks every entry again, and `npm run build` writes `_site/`, which it
publishes to GitHub Pages. It runs once a day at 02:41 UTC, and once when a change in
`things/` is merged. **Run workflow** on the Actions page starts it by hand.

| File | Content |
| --- | --- |
| `catalog.json` | A STAC root Catalog with one absolute `child` link for each Thing, and a `self` link when `SITE_URL` is set |
| `index.json` | Every registered Thing, valid or not |
| `index.html` | The network page, which lists them in English |
| `ar-EG/index.html` | The same page in Egyptian Arabic, from right to left. Each other file in `intake/public/lang/` gives one such folder, [docs/languages.md](docs/languages.md) |
| `README.md`, `AGENTS.md` | The two guides the Portolan profile asks for beside a Catalog, in English |
| `admin/` | A copy of the form |
| `brand/`, `favicon.ico` | The logo, icons and fonts of the pages and the form, [docs/brand.md](docs/brand.md) |

The pages link to each other, and nothing sends a reader to another language on its own. With
`SITE_URL` set they also name each other for search engines, with English as the default, and
link to the Catalog in the Portolan browser. Only the pages are translated.

`index.json` has `generated`, `spec_commit`, `history` and `things`. Each Thing has
these fields. The last two rows are `null` for a Thing that is neither valid nor
stale.

| Field | Meaning |
| --- | --- |
| `id`, `entry`, `collection` | The UUID, the file here and the address of the Collection |
| `invalid_since`, `unreachable_since` | When it first failed that way. Both are kept until it is valid again or its address changes |
| `unread_ms` | How much of the time since the first failure does not count to the 30 days, in milliseconds, since the runs had no time to read the Thing or to check its marked store. It is added at the next read, and is 0 while the Thing does not fail |
| `stale` | `true` when it fails and is still linked with its last known data |
| `status` | `valid`, `invalid` when a rule is broken, `unreachable` when the store gave no good answer, `unread` when no run had the time to read it and no usable earlier result is known, which is no fault of the Thing |
| `errors` | What is wrong, at most 5 lines, without control characters and those that change the direction of the text around the line. The marks LRM, RLM and ALM stay. `npm run validate` shows more |
| `last_checked` | When the Thing was last read. Equal to `generated` when this run read it. An older date means that this run had no time for it, and all fields of the Thing are from that date. `null` while it is `unread` |
| `warnings` | What the check of the store found that does not mark the Thing, at most 5 lines, written like `errors` |
| `store_checked` | When the newest files of the store, at most 24 of its newest three months, were last all found and read, whatever was wrong with them, or `null`. A new address starts again |
| `store_mark` | The `status` and `errors` that a check of the store set, until a later check clears them, or `null` |
| `store_waiting_since` | Since when the store waits for its check, when the last read of the Thing left no time for it. Otherwise `null` |
| `title`, `mobility`, `bbox`, `temporal`, `updated` | As in the Collection, with the title on one line, without the characters that change the direction of the text around it, and cut at 200 characters. `temporal` is start and end, and the end is `null` while it runs |
| `grid_code` | `H3-` and the cell of a fixed Thing. The Collection does not name the cell, so it comes from the bbox, and only when the bbox is exactly that of one cell. Otherwise `null` |

A Thing that stops passing stays in `catalog.json` for 30 days, counted from its
first failed run. For that time it is `stale`, with its last known title and place.
Time that ends with a run that had no time for the Thing does not count, and `unread_ms`
holds it. Days with no run at all do count, once a later run reads the Thing.
Then it leaves `catalog.json` until it passes again, and stays in `index.json` with
its errors. This holds for `invalid` and `unreachable` alike. An owner gets time to
fix a small mistake, and a Collection that stays wrong does not mislead readers for
good. A new Thing that never passed is not linked.

The build remembers this by reading the last `index.json` from the published site,
at the address in the repository variable `SITE_URL`. When that fails the run goes on
with a warning, `history` in the new `index.json` says so, and Things that fail on
that day lose their last known data and leave `catalog.json` until they pass. A Thing
that such a run does not read in time leaves it until a run reads it.

Its file in `things/` is never deleted by a
workflow. The output is not committed, because `last_checked` changes every
day and a commit would need a job that can write to this repository.

The same workflow writes the Catalogs inside the store Walkthru.Earth hosts, see
[docs/store-catalogs.md](docs/store-catalogs.md). This registry cannot write into
the bucket of another owner.

## What rashid proves

[rashid](https://github.com/portolan-sdi/rashid) 0.5.2 passes the built `_site/` with
no error and no warning. It read one file, the root Catalog, with its two guides. It
did not follow the links to the Things in other stores, so this says nothing about
them. Their check is the one above. CI does not run rashid.

## Services this needs

| Service | Used for | If it goes away |
| --- | --- | --- |
| GitHub | The repository, Actions and Pages | The entries are plain files in git. `npm run build` makes the same site on any computer, and any web server can host the folder. The store sign in would need another way, such as a key |
| npm registry | The packages of the scripts. Each run installs them with `npm ci` from the lock file | Runs stop until the packages come from somewhere else. The lock files name each one by hash |
| Object stores | The data and the Collections. Each owner picks theirs. The store of Walkthru.Earth is on [Source Cooperative](https://source.coop) | The Things in that store become `unreachable` and the others stay. For the store of Walkthru.Earth, move the files, change the repository variables and the `collection` address of its entries. Another store also needs its own sign in step in `daily.yml` |
| One Cloudflare Worker, free tier | Only the sign in of the form in `admin/` | The form stops. A pull request by hand still works, and so does the daily job |
| One more Cloudflare Worker with D1 and Turnstile, free tier | The form for people who do not use GitHub, [docs/intake.md](docs/intake.md), and the page for guests, [docs/guest.md](docs/guest.md) | New registrations stop, and the contacts are lost unless they were exported. Listed Things stay, and everything else works |
| Portolan browser, `browser.portolan-sdi.org` | Nothing the registry needs. The network page only links to it, so that people can explore the Catalog | The link leads nowhere. Take it out of `scripts/lib/network.mjs` |

The only database is the queue of the intake Worker. It holds the private contacts and
nothing the network pages need. They load nothing from another
host, and the STAC schemas the check needs are in `schema/vendor/`.

## Set up the repository, once

Every step before the push can be done on the empty repository, so that the first run
finds all it needs. A part that is not set up is skipped with a notice and does not
fail the run. These calls come from the GitHub documentation linked below. **They have
not been run.**

```sh
R=walkthru-earth/opensensor-registry
```

1. **The repository and the team of code owners.** `.github/CODEOWNERS` names the team
   `maintainers`. GitHub ignores a team that does not exist or has no write access [1].

   ```sh
   gh repo create "$R" --public
   gh api -X POST orgs/walkthru-earth/teams -f name=maintainers -f privacy=closed
   gh api -X PUT orgs/walkthru-earth/teams/maintainers/memberships/<login>
   gh api -X PUT "orgs/walkthru-earth/teams/maintainers/repos/$R" -f permission=push
   ```

2. **Approval for runs from forks**, for everyone outside the organization [2].

   ```sh
   gh api -X PUT "repos/$R/actions/permissions/fork-pr-contributor-approval" \
     -f approval_policy=all_external_contributors
   ```

3. **The two environments**, each for `main` only [3]. A run that names a missing
   environment creates it without that limit, so do this first.

   ```sh
   for E in github-pages catalog; do
     gh api -X PUT "repos/$R/environments/$E" --input - <<'JSON'
   {"deployment_branch_policy": {"protected_branches": false, "custom_branch_policies": true}}
   JSON
     gh api -X POST "repos/$R/environments/$E/deployment-branch-policies" -f name=main -f type=branch
   done
   ```

4. **Pages from GitHub Actions, on a host name of its own** [4]. If GitHub refuses this
   on the empty repository, do steps 4 and 5 after the push and start the workflow by hand.

   ```sh
   gh api -X POST "repos/$R/pages" -f build_type=workflow
   gh api -X PUT "repos/$R/pages" -f cname=<host>
   ```

   Set the DNS record of the host, and when its certificate is ready
   `gh api -X PUT "repos/$R/pages" -F https_enforced=true`. Use a host that serves
   nothing else. The form keeps the sign in token in the browser storage of its origin,
   and every page on that origin can read it. So the host comes **before** the sign in
   of the form. The network pages are on the same origin, so their policy allows no script.
5. **`SITE_URL`**, the https address of the site without a file name. It also switches
   publishing on, so set it last.

   ```sh
   gh variable set SITE_URL -R "$R" -b https://<host>
   ```

6. **Push `main`.** The push holds entries, so it starts the first run.
7. **Protect `main`** [5]. It asks for a pull request, one review, the review of a code
   owner and the check `Entries`. The last push needs the approval of someone else than
   the person who pushed it, also on the branch of a bot. 15368 is the app GitHub Actions, so no other app can
   report that check. Nobody can approve their own pull request, so an organization
   admin may merge one without a review.

   ```sh
   gh api -X POST "repos/$R/rulesets" --input - <<'JSON'
   {
     "name": "main", "target": "branch", "enforcement": "active",
     "bypass_actors": [{"actor_type": "OrganizationAdmin", "bypass_mode": "pull_request"}],
     "conditions": {"ref_name": {"include": ["~DEFAULT_BRANCH"], "exclude": []}},
     "rules": [
       {"type": "deletion"},
       {"type": "non_fast_forward"},
       {"type": "pull_request", "parameters": {
         "required_approving_review_count": 1, "require_code_owner_review": true,
         "dismiss_stale_reviews_on_push": true, "require_last_push_approval": true,
         "required_review_thread_resolution": false,
         "require_extra_approval_for_unattributed_changes": true}},
       {"type": "required_status_checks", "parameters": {
         "strict_required_status_checks_policy": false,
         "required_status_checks": [{"context": "Entries", "integration_id": 15368}]}}
     ]
   }
   JSON
   gh api "repos/$R/codeowners/errors"
   ```

   The last call must give an empty list. **The review of code owners is not optional.**
   GitHub takes the file of the check from the pull request itself, so the check alone
   cannot protect the workflows, the scripts or the form. A bypass of the ruleset also
   skips the required check `Entries`, so read the result of the check before a bypass.

   Keep `require_extra_approval_for_unattributed_changes` set to `true`. A pull request
   that Copilot opens without attribution to a person then needs one approval more than
   the count above [5].
8. Members of the organization are maintainers for the check. The pull request event
   names a person `MEMBER` only when the membership is public, so the membership of each
   maintainer must be public. Each member runs this call for their own login.

   ```sh
   gh api -X PUT orgs/walkthru-earth/public_members/<login>
   ```

   After a change of a membership, a re-run of the check is not enough, since a re-run
   uses the old event. Close and reopen the pull request, or push a commit, to get a
   new event.
9. The form, see "Owner setup" in [docs/cms.md](docs/cms.md). When its sign in works, set
   the variable `FORM_SIGN_IN` to `true`, and the network pages link to it. Until then
   they link to [CONTRIBUTING.md](CONTRIBUTING.md). `FORM_GUEST` is the switch of the form without an
   account, see [docs/cms.md](docs/cms.md#add-a-thing-without-an-account).
10. The store Catalogs if you want them, see [docs/store-catalogs.md](docs/store-catalogs.md).
11. The intake form if you want it, with its own two environments, App and variables, see
    [Owner setup](docs/intake.md#owner-setup-once), and then the page for guests, see [docs/guest.md](docs/guest.md#owner-setup).

In a public repository GitHub turns scheduled workflows off after 60 days with no
repository activity [6]. Open **Actions**, choose **Daily** and click **Enable
workflow**, or run `gh workflow enable daily.yml`. Look there when the date on the
network page is old.

Sources.

1. <https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/customizing-your-repository/about-code-owners>
2. <https://docs.github.com/en/rest/actions/permissions>
3. <https://docs.github.com/en/rest/deployments/environments> and
   <https://docs.github.com/en/rest/deployments/branch-policies>
4. <https://docs.github.com/en/rest/pages/pages>
5. <https://docs.github.com/en/rest/repos/rules> and
   <https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/available-rules-for-rulesets>
6. <https://docs.github.com/en/actions/how-tos/manage-workflow-runs/disable-and-enable-workflows>

## License

Code and entries are [CC-BY-4.0](LICENSE), with attribution to Walkthru.Earth. That
license does not cover the names and logos of OpenSensor.Space and Walkthru.Earth, see
[Names and logos](#names-and-logos). The
data of each Thing has the license its Collection names. The npm packages keep
their own, [yaml](https://github.com/eemeli/yaml) is ISC and
[ajv](https://github.com/ajv-validator/ajv) is MIT. The schemas in `schema/vendor/`
are copies of others, see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

The split into entry files, a check for pull requests and a scheduled build follows
the [Portolan registry](https://github.com/portolan-sdi/portolan-registry). No code
was taken from it.

### Names and logos

The names and logos of OpenSensor.Space and Walkthru.Earth are not covered by the open
license of this repository. That means the peacock, the arrow and the wordmark, also
where they are part of a page or an icon here. All rights to them are reserved. Remove
or replace them in a copy that is not ours. You may still use the names to say where the
work comes from, as the license asks. [brand/README.md](brand/README.md) lists the files.

The fonts [Quicksand](brand/quicksand.LICENSE.txt) and [Cairo](brand/cairo.LICENSE.txt) in `brand/` and
`intake/public/brand/` are the work of others and stay under the SIL Open Font License 1.1.
