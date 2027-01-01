# What the build writes, in detail

The list of files is in the [README](../README.md#what-the-build-writes).

## The fields of index.json

`index.json` has each Thing with an entry, and those of [the public list](hosting.md#the-public-list) that have none. It has `generated`, `spec_commit`, `history` and `things`. Each Thing has
these fields. The last two rows are `null` for a Thing that is neither valid nor
stale.

| Field | Meaning |
| --- | --- |
| `id`, `entry`, `collection` | The UUID, the file here and the address of the Collection. `entry` is `null` for a Thing that has none. Its `title` is then a neutral name, and its `errors` and `warnings` have the numbers of the rules only |
| `invalid_since`, `unreachable_since` | When it first failed that way. Both are kept until it is valid again or its address changes |
| `unread_ms` | How much of the time since the first failure does not count to the 30 days, in milliseconds, since the runs had no time to read the Thing or to check its marked store. It is added at the next read, and is 0 while the Thing does not fail |
| `stale` | `true` when it fails and is still linked with its last known data |
| `status` | `valid`, `invalid` when a rule is broken, `unreachable` when the store gave no good answer, `unread` when no run had the time to read it and no usable earlier result is known, which is no fault of the Thing |
| `errors` | What is wrong, at most 5 lines, without control characters and those that change the direction of the text around the line. The marks LRM, RLM and ALM stay. `npm run validate` shows more |
| `last_checked` | When the Thing was last read. Equal to `generated` when this run read it. An older date means that this run had no time for it, and all fields of the Thing are from that date. `null` while it is `unread` |
| `warnings` | What the check of the store found that does not mark the Thing, at most 5 lines, written like `errors` |
| `store_checked` | When the newest files of the store, at most 200 of its newest three months, were last all found and read, whatever was wrong with them, or `null`. A new address starts again |
| `store_mark` | The `status` and `errors` that a check of the store set, until a later check clears them, or `null` |
| `store_waiting_since` | Since when the store waits for its check, when the last read of the Thing left no time for it. Otherwise `null` |
| `catalogs_late` | What the year and month Catalogs of a Thing in the shared store lacked in this run, as the number of a rule and the first path. The daily run writes these Catalogs after the check, so this is no warning. What is still there in the next run is one. `null` for a Thing in the store of another owner |
| `title`, `mobility`, `bbox`, `temporal`, `updated` | As in the Collection, with the title on one line, without the characters that change the direction of the text around it, and cut at 200 characters. `temporal` is start and end, and the end is `null` while it runs. `bbox` covers each place the Thing was ever in, so that of one that moves also covers where it stood before. It is `null` for one that was fixed when it was last good and has a fault since it moves, and `mobility` is `moving` then |
| `grid_code` | `H3-` and the cell where a fixed Thing is now, see [A Thing that moved](#a-thing-that-moved). `null` for a moving Thing and when no cell is known |

## A Thing that moved

The owner of a fixed Thing can move it to another place. It stays fixed, and each change of its cell counts as a movement. The
Collection then has one `bbox` over all cells it was ever in, which never gets smaller. So the middle of `bbox` is not where
the Thing is, and `grid_code` is.

These are tried in this order.

1. The cell of the last stay in `places` of the opensensor-validator report, which is that of the newest File Item. When a run
   could not read the newest files, that can be an old place. So it counts only when the check was complete, or when the stay
   goes on to the `updated` of the Collection. In a store with no listing the files are found through its Catalogs, which can be
   up to two days late, so a movement can show that much later.
2. The cell of the `bbox`, when that is exactly the box of one cell. This is a Thing that never moved.
3. The cell of the last index, when this run could not tell where the Thing is, such as when the time ran out or a Catalog gave
   no answer. It must lie in the present `bbox`. `store_checked` says when the newest files were last read.

When the check saw that no file is left, only the second one counts. The cells and times before the present one are not in
`index.json`. They are in the File Items of the store. A run of opensensor-validator on the whole Thing lists the newest 100 stays.

## The link to one row

Each row of the network page has the UUID of its Thing as its `id`, in every language. So
`https://registry.opensensor.space/#<uuid>` opens the page at that Thing and marks the row. A Collection can use this
address for the `via` link when the owner has no page about the Thing. An id is there for each entry, also while the Thing fails.

## The 30 days

A Thing that stops passing stays in `catalog.json` for 30 days, counted from its
first failed run. For that time it is `stale`, with its last known title and place.
Time that ends with a run that had no time for the Thing does not count, and `unread_ms`
holds it. Days with no run at all do count, once a later run reads the Thing.
Then it leaves `catalog.json` until it passes again, and stays in `index.json` with
its errors. This holds for `invalid` and `unreachable` alike. When a run is sure that the data of a Thing in the shared store
was deleted, the Thing leaves both files at once, see [When the data is deleted](hosting.md#when-the-data-is-deleted). An owner gets time to
fix a small mistake, and a Collection that stays wrong does not mislead readers for
good. A new Thing that never passed is not linked.

**In the shared store the 30 days end only for a Thing whose board still sends.** The place of a board can end between a data file, its File
Item and its Collection, and then nobody can send the rest. Such a Thing stays `stale` with its real `status` and `errors` for as long as its data
is there. It is never `valid` by this. When the 30 days are over, each run asks the store for the Collection and the files of the last days. The Thing
leaves when one of them was uploaded in the last two days. No answer keeps it. A board that is only off looks the same from outside, so its Thing stays too until it sends again.
A Thing whose Collection is there and whose data is not has the 30 days as any other.

The build remembers this by reading the last `index.json` from the published site,
at the address in the repository variable `SITE_URL`. No other place has it.

| What the site answers | What the run does |
| --- | --- |
| An index | It goes on, and `history.status` in the new `index.json` is `loaded` |
| 404 in each of 3 tries | It goes on with a warning, and the status is `missing`. This is normal on the first run. Things that fail on that day have no last known data and are not in `catalog.json` until they pass. A Thing that this run does not read in time is not in it until a run reads it |
| Anything else after 3 tries, such as 503, no answer or a page that is no index | **The build stops before it reads a Thing, and the run is red.** Nothing is published, so the page, the Catalogs of the shared store and the copy stay as they are. The next daily run tries again. To go on sooner start the run again when the site answers. An entry that was merged shows up then. When it does not get better, see [below](#when-the-last-index-cannot-be-read) |

With no `SITE_URL` the status is `off`, and no site is published.

### When the last index cannot be read

For a maintainer, when each run stops with `the last index.json could not be read`. The words after it say why. Open `index.json` on the site too.

| What is wrong | What to do |
| --- | --- |
| The site is slow or down | Wait, and start the run again |
| The host name, its certificate or `SITE_URL` is wrong | Set that right, and start the run again. Nothing is lost |
| **The published file is broken itself.** It opens, and it is cut short or is no index | Start one run that goes on without it, as below. Only a new site can replace the file |

Use the last way for the last line only, since **what is lost does not come back**.

- It is no longer known since when a Thing fails, and its last title and place are gone. One that fails on that day leaves `catalog.json` until it passes.
- A Thing in the shared store that fails and sends nothing any more never passes again, so it leaves `catalog.json` for good.
- A Thing that this run has no time for is not linked until a run reads it.
- A mark of a store and the notes in `catalogs_late` start again.
- **A Thing in the shared store with no entry can leave everything**, which is `index.json`, the page, `catalog.json` and [the copy](network-copy.md). It is in [the list](hosting.md#the-public-list) only after a check that was good and read its store in full, and only the last index knows of an earlier one. So also a good one leaves when its store was not checked in full in that run. It comes back with its first check that is both. One that fails and sends nothing any more never comes back.

No file of a Thing and no entry changes. A Thing with an entry that passes stays as it is. Only its cell can be missing until a run knows where it is.

1. Keep a copy of the broken file, since it can still show which Things were listed. `curl -sS -o ~/last-index.json https://registry.opensensor.space/index.json`
2. Open **Actions**, **Daily**, **Run workflow** on `main`, and tick the box about the last `index.json`. Or run this.

   ```sh
   gh workflow run daily.yml -R walkthru-earth/opensensor-registry --ref main -f without_last_index=true
   ```

*Check.* `history.status` in the new `index.json` is `unavailable`, and the next run says `loaded`. The job `Store` can be red in that one run, since [the copy](network-copy.md#when-it-is-written) stays as it is when a Thing with an entry would leave it for this reason. It does not wait for a Thing with no entry.

Start a new run each time and do not use **Re-run jobs** on this one, since that can keep the tick. The box is off in each new run, and the schedule and a merge never set it. When the file can be read after all, the run uses it and nothing is lost.

No workflow deletes a file in `things/`. The output is not committed, because `last_checked` changes every
day and a commit would need a job that can write to this repository.

## What rashid proves

[rashid](https://github.com/portolan-sdi/rashid) 0.5.2 passes the built `_site/` with
no error and no warning. It read one file, the root Catalog, with its two guides. It
did not follow the links to the Things in other stores, so this says nothing about
them. Their check is in [checks.md](checks.md). CI does not run rashid.
