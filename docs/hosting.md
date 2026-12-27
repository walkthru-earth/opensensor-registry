# Host a Thing that has no store

There are two ways. An owner who has an object store uses their own. An owner without one can ask Walkthru.Earth for a place on
[Source Cooperative](https://source.coop), with no account there and no access to this organization. **What Walkthru.Earth hosts
is public under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).** Anyone may use it, also for business, when they name
the owner. A board writes this license into its Collection.
The registry stays a list. The files go from the board to source.coop and never through this repository.

## How it fits together

Each hosted Thing gets a product of its own, named by its UUID.

```text
https://data.source.coop/walkthru-earth/<uuid>/thing=<uuid>/collection.json
```

- A key at source.coop reaches a whole product and has no smaller scope [1]. With one product for each Thing, a lost key
  can harm that Thing and no other.
- The address follows from the UUID, so an entry needs no new field. A hosted Thing is a normal entry in `things/`, with the
  same form, the same checks and the same review.
- The daily workflow finds hosted Things by that address and writes the root, year and month Catalogs of each one,
  see [store-catalogs.md](store-catalogs.md).

## For an owner

1. Open an issue with the form [Host my Thing](https://github.com/walkthru-earth/opensensor-registry/issues/new?template=hosting.yml).
   The issue is public. Never put a key, a password or an email address in it.
2. A maintainer makes the place and agrees with you on a private way to hand over the upload key.
3. In the app open the settings of the device, then **Cloud upload**, and pick source.coop. Type the values the maintainer
   gives you. The prefix stays empty.
4. After the first upload [add the Thing](../README.md#add-a-thing) with the address above.

What you agree to. The data, the UUID and the H3 cell of the place are public under CC BY 4.0. A copy
that somebody made under this license cannot be called back. You own the Thing or may speak for it. Walkthru.Earth can stop the upload or take the data down, and can stop hosting after a
notice in the issue. Keep your own copy, the files also stay on the card of the board.

## For a maintainer

Look at the request first. Is it one real board, and does its owner ask. Then, on your own computer with the source.coop CLI
(tested with 0.4.1), signed in as an owner or maintainer of the account.

```sh
source-coop auth login
node scripts/host-thing.mjs <uuid> --dry-run
node scripts/host-thing.mjs <uuid>
```

The script makes an unlisted product, a service account that can write to this product only, and a key for one year. It then
lets the service account of the environment `catalog` write there. It prints the settings for the app. The key goes into a
new file in your home folder that only you can read, and it is never shown.

- Hand the key over in private, never in the issue, then delete the file.
- No workflow does this, since a service account cannot make a product [1]. It also keeps a person in the loop.
- When a step fails, the script prints the commands that are left. The failed step can be half done, so first look at what is
  there with `source-coop product view walkthru-earth/<uuid>` and `source-coop service-account view walkthru-earth--<uuid>`.

| Later | Command |
| --- | --- |
| A new key, before the old one ends | `source-coop service-account sign-in add walkthru-earth--<uuid> --key board --expires 1y --out <file>`, then take the old one out with `sign-in remove` |
| Stop the upload at once | `source-coop service-account edit walkthru-earth--<uuid> --disable` |
| Take the data down | Remove the entry with a pull request, then look at the product and run `source-coop product delete walkthru-earth/<uuid>`. This deletes the data |

A key that somebody else may have needs more care. A session that is already open lives on after its key is revoked, for one hour
or up to 12 hours when the client asked for that [1]. So disable the service account first, which ends the writes within about a
minute, and revoke the key. Wait 12 hours, then enable the account and add a new key.

## The daily job

`scripts/hosted-catalogs.mjs` does the work in two jobs of its own. The page and the main store do not wait for them.

- `plan` runs in the job `hosted-plan` with no sign in. The owner of a store writes what is read here, so each store has 5
  minutes, 256 MB of documents and 2 GB of memory for the objects of the program. 4 run at a time, and all together have 30
  minutes. A store with a problem is a warning, and the others go on.
- `upload` runs in the job `hosted-store`. It takes the list of stores from `things/` on `main` and never from the plan, and an
  entry can only name the product of its own UUID. Each store has 5 minutes and each file 2. A failed upload fails the job after
  the others had their turn.
- The order changes each day, so when the time is over it is not always the same store that is left out.
- A Thing with several years of data may need more than 5 minutes. Then its Catalogs stop and the log says so. Raise the limit
  in the script.

It runs only when `CATALOG_ROLE_ARN` is set.

## What was tested

On 2026-12-28 with two scratch products on source.coop, deleted after the test.

- The script made both products, accounts and keys. Each key uploaded to its own product. The key of the first was refused
  at the second.
- The plan and the upload wrote 9 Catalog documents for each, and a second plan had nothing to do.
- `npm run validate` read a store in this layout and passed it.

**Not tested.** An upload from a real board to a product named by a UUID, and the two jobs on a GitHub runner.

## Other catalogs

Only Things are hosted. For another dataset use your own repository with the
[Portolan template](https://github.com/portolan-sdi/portolan-catalog-template) and your own store, or propose it to the
[Portolan community](https://github.com/portolan-sdi/portolan-data).

## Sources

1. <https://docs.source.coop/automated-access>, read on 2026-12-28
