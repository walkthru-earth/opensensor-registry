# The copy of the network Catalog

The registry publishes the network Catalog at <https://registry.opensensor.space/catalog.json>. The same Catalog also lies as
plain files at the root of the product <https://source.coop/walkthru-earth/opensensor-space>. So a reader who starts at
Source Cooperative finds the Things of all owners.

| Address | What it is | Written by |
| --- | --- | --- |
| `https://registry.opensensor.space/catalog.json` | The network Catalog. This is the canonical one | The job `deploy` |
| `<root>/catalog.json`, `README.md`, `AGENTS.md` | The copy | The job `store` |
| `<root>/dev/` | The shared store, with a root Catalog of its own | The job `store`, [store-catalogs.md](store-catalogs.md) |

In these docs **the shared store** is `dev/`, and **the root** is that of the product above it. `dev/` is a folder for development. The
[hosted Things](hosting.md) keep their files there until a public folder opens. Then `dev/` leaves the product.

## How the Catalogs relate

- **One build.** `scripts/network-copy.mjs` takes the `catalog.json` that `scripts/build.mjs` has just written. It never builds a
  second one, so the two lists cannot drift apart.
- **`canonical`.** STAC 1.1.0 asks copies of catalogs to use this relation "to refer back to the primary location" [1]. The copy has
  it with the address of the registry. Its `self` is its own address, since STAC defines `self` as where the file can be found [2].
  These two links are the only difference. The Catalog of the registry has no link to the copy.
- **Links.** Each `child` is a whole address, so it works from both places. `root` and the two guides are relative and lead to
  the files beside the copy. The texts of the two guides have whole addresses, since source.coop shows the README at another address than its file.
- **`dev/` is separate.** The copy links the registered Things and not the Catalog of `dev/`, or a crawler would meet a hosted Thing twice.
  Nothing in `dev/` changes for the copy.
- **`updated`** is the one of the network Catalog, the latest of all Things. Portolan asks a mirror for the time of the sync [3]. It decides
  what a mirror is by the providers of the data, and this is a second address of one publisher. So a run with no news writes nothing.

A reader of the copy alone misses these. They are at the registry, and the guides link them.

- `index.json`, with the place, the H3 cell, the dates, the state and the errors of every registered Thing, also of those that are not linked.
- The network page in each language, and the form.

## When it is written

The daily workflow writes it in the run that publishes the page, once a day and when a change in `things/` is merged. So an entry that is
added, changed or removed reaches both in one run. It needs no other sign in, since the one of the job `store` covers the whole product.
A merge that changes only the texts in `store-root/` starts no run. The next one writes them.

`build` plans with no sign in and compares the three files with those that are there. `store` uploads only what differs, the Catalog last. Each
write holds only while the file is still the one that the plan read.

| Case | What happens |
| --- | --- |
| The build fails, its Catalog is not valid, or the site gives any fault but 404 for the last `index.json` | Nothing is published at either address |
| The Catalog links no Thing | The copy stays as it is, and the job `store` fails |
| The site has no last `index.json`, which is a 404, or [the run went on without it](output.md#when-the-last-index-cannot-be-read), and a Thing that still has an entry would leave the copy for that reason | The same |
| A file at the root is not from here | The same, in each run until a person takes that file away |
| The store does not answer, or a file changed after the plan | The same |
| The plan of the copy cannot be handed from one job to the other | The same |
| Only `deploy` fails | The copy is new and the page is the one of the last run. The run is red |
| Only the Catalogs of the store fail | The copy is written all the same. The run is red |

In each case the run is red. The shared store and the page do not wait for the copy. All its steps come after theirs, and none of them can end the job `build`.
The next good run mends the copy, with these exceptions.

- **A site that lost its `index.json` is noticed for one run only.** The run after a 404, or one that went on without the file, also publishes a new `index.json`, which has forgotten since when a Thing fails and its
  last known title. The next run reads that one. So a Thing that still fails then leaves both addresses before its 30 days are over, and that run is green. It is
  back once it passes. This comes from the build, see [the 30 days](output.md#the-30-days), and not from the copy.
- **The last Thing stays listed.** When the only linked Thing is removed, the build links none, so the root keeps its title and address and each run is red. When the removal is
  on purpose, delete the variable `NETWORK_COPY_URL` and then the three files by hand. Set the variable again when there is a Thing.
- **An old answer can hide a change for one run.** When the store answers a read with an old file that is the same as the new one, the plan counts it as
  unchanged and the run is green. The next true answer mends it. Any other old answer ends in a write that the store refuses.

`store-upload.mjs --network-copy` takes only the three names at the root. So `dev/` and any other folder
are out of reach, whatever a plan says.

## What the validators say

Tested on 2026-12-31 from a computer, with the plan for the real root.

- The STAC 1.1.0 and Portolan v0.3.0 schemas accept the Catalog, with stac-node-validator and with pystac 1.16.1.
- A crawl along the `child` links finds each Thing once and no circle, from the copy and from the registry.
- opensensor-validator gives `OST-CAT-001` for the copy and for the Catalog of the registry alike. Its rule is for the root of one store, where each
  child is `./thing=<uuid>/collection.json`. The profile has no words for a Catalog over many stores yet.
- rashid 0.5.2 accepts the site of the registry. It takes one folder for one Catalog, so it gives errors for the root and the separate `dev/`
  together. Check each on its own.

**Not tested.** A write to the real store.

## Turn it on

It needs the site and the [store Catalogs](store-catalogs.md#turn-the-daily-store-step-on). Until the variable below is set, the workflow
leaves the root alone with a notice.

1. See what would be written. This changes nothing online.

   ```sh
   SITE_URL=https://registry.opensensor.space npm run build
   node scripts/network-copy.mjs https://data.source.coop/walkthru-earth/opensensor-space
   ```

   The files are in `artifacts/network-copy/`. A root with files of somebody else gives an error here. Keep a copy of them in another place, then delete them by hand.
2. Set the variable. The next run of the daily workflow writes the copy.

   ```sh
   gh variable set NETWORK_COPY_URL -R walkthru-earth/opensensor-registry \
     -b https://data.source.coop/walkthru-earth/opensensor-space
   ```

To turn it off, delete the variable. The files stay as they are. The texts in `store-root/` name both addresses, and the plan stops when they do
not fit the variables.

## Sources

1. <https://github.com/radiantearth/stac-spec/blob/v1.1.0/best-practices.md#using-relation-types>
2. <https://github.com/radiantearth/stac-spec/blob/v1.1.0/commons/links.md#relation-types>
3. <https://github.com/portolan-sdi/portolan-spec/blob/v0.3.0/specs/portolan/core.md#source-provenance>
