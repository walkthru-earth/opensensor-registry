# Production and everything else

Production is for the public. Development, tests, trials and the archive have a product of their own at source.coop. [places.json](../places.json) has
the names of both, and nothing else in this repository decides what is a test.

This page has every step for the owner, with the check after it and the way back. No workflow does one of them.

## The two sides

| | Production | Development |
| --- | --- | --- |
| Product | `walkthru-earth/opensensor-space`, public | `walkthru-earth/opensensor-space-dev`, Unlisted |
| Folders for Things | `things/`, and `dev/` until [the switch](#the-switch) | `dev/`, `staging/` and `poc/` |
| Other files | The three files at the root | `archive/`, which [no script touches](#the-archive) |
| List of Things | [things/](../things), a pull request for each | None. A test Thing has no entry |
| Check and Catalogs | The daily workflow, from `main` | [The run of development](#the-run-of-development), by hand and from any branch |
| Gateway for boards | `opensensor-gateway`, settings in `gateway/wrangler.toml`, list in `gateway/hosted.json` | `opensensor-gateway-dev`, settings in `places.json`, list in `gateway/hosted-dev.json` |

- **An account at source.coop reaches a whole product**, never one folder of it [1]. So each side has its own accounts, and no account has access to both products.
- **Unlisted is not private.** The product is not in the search, and anyone with the address can read it [2]. Put nothing there that may not be public.
- The tests of this repository use no store at all.
- Both sides use this repository and the same accounts at GitHub and Cloudflare. The free plan of Cloudflare counts the requests of all Workers together, see [hosting.md](hosting.md#limits).

## What marks a test

The place does. There is no flag that somebody could forget.

| Check | What it refuses | Where it runs |
| --- | --- | --- |
| The address of an entry | An address in our account at source.coop that is not `https://data.source.coop/<account>/<product>/<folder>/thing=<uuid>/collection.json` in a production folder | The pull request, before anything is read, and each daily build |
| The store that the Collection names | A store in our account that is not the product of production, also when the address is a custom domain or a redirect | The same |
| The two lists of the gateways | A UUID that is in both | `host-thing.mjs`, the tests of each push and each deploy |
| The key of a board | A key of the other gateway, since each has a master secret of its own | Each gateway, with a 403 |

A pull request with such an entry fails. If one is on `main` all the same, the build leaves it out of the pages, `index.json` and the Catalog, at once and without the 30 days of
a failing Thing. The run then shows an error with the file name and goes on with the others. An owner with their own store notices nothing of this.

## How things reach production

- **A change of this repository.** The local tests, then the gateway of development with a test board when it is about uploads, or the run of development when it is about the checks and the Catalogs, then a pull request with a review. Production runs only what is on `main`.
- **A new board.** As in [hosting.md](hosting.md#for-a-maintainer), or with the store of its owner. Then an entry.
- **A test board.** [A key of the gateway of development](#a-test-board) and no entry.
- **A test board that goes to production.** `parquet factory-reset <pin>` on its USB port, which gives it a new Thing id. After that it is a new board. Its old files stay on the card and in development,
  and no id is ever on both sides.

## The archive

`archive/` holds old data that is not in use. `store-catalog.mjs` and `store-upload.mjs` refuse it by name, for a plan and for an upload, and `places.json` cannot name it as a folder for
Things. The gateway of development writes only into the folders for Things and answers 503 with any other setting. The run of development takes only those folders too. Tests check all of it. **An account that can write to the product can still write there with another tool.** So

- keep a second copy outside of the store, compared file by file
- type the folder in each command by hand that writes or deletes, such as `.../opensensor-space-dev/dev/`, and look at `--dryrun` first
- never delete the product to clean up. Delete the files of one folder.

**Compare it** with the folder it comes from, `_archive/` in the product of production. This only reads, and takes no sign in.

```sh
list() { aws s3api list-objects-v2 --no-sign-request --endpoint-url https://data.source.coop --region us-west-2 --bucket walkthru-earth \
  --prefix "$1/" --query 'Contents[].[Key,Size,ETag]' --output text | sed "s|^$1/||" | sort; }
list opensensor-space/_archive > old.txt; list opensensor-space-dev/archive > new.txt
wc -l old.txt new.txt; diff old.txt new.txt
```

*Check.* Both files have the same number of lines, not 0, and `diff` prints nothing. A line with the same size and another last field can be a file that was sent in parts. Download both and compare them.
*Way back.* While `_archive/` is still there, copy a file that differs again.

## Who may write

Do this once now, and again after the switch. It changes nothing.

```sh
source-coop auth login
source-coop service-account list walkthru-earth
source-coop service-account view <account>
```

**Check.** Only the accounts in this table have access, each to one product and with `write`. A board that is hosted has no account, since the gateway writes for it.

| Account, after `walkthru-earth--` | Product | Used by |
| --- | --- | --- |
| `registry-catalog` | `opensensor-space` | The job `store` of the daily workflow |
| `opensensor-gateway` | `opensensor-space` | The Worker in `gateway/` |
| `opensensor-gateway-dev` | `opensensor-space-dev` | The gateway of development |
| `registry-catalog-dev` | `opensensor-space-dev` | The job `store` of the run of development |

Take the access of any other account away, when what uses it has another way to write. The way back is the same command with `=write`.

```sh
source-coop service-account edit <account> --access walkthru-earth/opensensor-space=none
```

## The gateway of development

It is the code of `gateway/` as a second Worker, with its own name, host, master secret, key of source.coop, list and rate limit. It can be deployed from any branch, so a change is tried there before it is
merged. The commands with `:dev` make its settings from `places.json` at each start and name them to wrangler, so none of them reaches the Worker of production. **Never run `wrangler` by hand in `gateway/`.** Without
those settings it means production.

### Set it up, once

Commands run in the folder of the repository, or in `gateway/` where it says so. Nothing in production notices these steps.

1. **The service account**, for this Worker alone. Its key goes into a new file. Note the day it ends.

   ```sh
   source-coop auth login
   source-coop service-account create walkthru-earth--opensensor-gateway-dev --name "OpenSensor gateway, development" \
     --access walkthru-earth/opensensor-space-dev=write --key "Cloudflare Worker" --expires 1y --out ~/opensensor-gateway-dev-source.txt
   ```

   *Check.* `source-coop service-account view walkthru-earth--opensensor-gateway-dev` shows one product, `opensensor-space-dev`. *Way back.* `source-coop service-account delete walkthru-earth--opensensor-gateway-dev`.
2. **A master secret of its own**, and its check value. Keep the file in a password manager.

   ```sh
   (umask 077 && openssl rand -base64 32 > ~/opensensor-gateway-dev-master.txt)
   node scripts/host-thing.mjs --check --master ~/opensensor-gateway-dev-master.txt --dev
   ```

   It prints `"settings_check"` for `places.json`, which is public. Put it there with a pull request. The command refuses the master secret of production.
   *Check.* `node gateway/ready.mjs --dev` names `opensensor-space-dev/dev`. *Way back.* Make another one. That ends each key of a test board.
3. **Deploy, then the two secrets**, in `gateway/`. It answers 503 until both are right.

   ```sh
   npm ci --ignore-scripts
   npx wrangler login
   npm run deploy:dev
   npm run --silent secret:dev -- MASTER_SECRET < ~/opensensor-gateway-dev-master.txt
   npm run --silent secret:dev -- SOURCE_KEY < ~/opensensor-gateway-dev-source.txt
   ```

   *Check.* The deploy names `opensensor-gateway-dev` and its host. `curl -sS -o /dev/null -w '%{http_code}\n' https://<host>/` prints 405, with the host in `places.json`, and the same with the one of production.
   Then delete `~/opensensor-gateway-dev-source.txt`. *Way back.* `npm run delete:dev`. Its question names `opensensor-gateway-dev`.
4. **Browser Integrity Check off** for its host too, in the rule of [hosting.md](hosting.md#the-rules-of-the-domain). The rate rule of the domain counts each address over both hosts, so a test board and a real one behind
   one address share it. *Check.* The test upload of a test board passes. *Way back.* Take the host out of the rule.

### A test board

```sh
node scripts/host-thing.mjs <uuid> --master ~/opensensor-gateway-dev-master.txt --dev
git add gateway/hosted-dev.json && git commit -m "Host a test board"
cd gateway && npm run deploy:dev
```

The first command writes the key into a new file in your home folder and prints the settings for the app, where the target is a custom one. A UUID that has an entry or is in the list of production is refused, also with `--known`.
Bring the list to `main` with a pull request, or the next deploy from another branch ends the key.

*Check.* `https://data.source.coop/walkthru-earth/opensensor-space-dev/dev/thing=<uuid>/collection.json` opens. *Way back.* Take the line out and deploy, as for [any key](hosting.md#end-the-key-of-one-thing).

**To stop all test uploads at once**, `source-coop service-account edit walkthru-earth--opensensor-gateway-dev --disable`. The boards wait. `--enable` starts them again.

## The run of development

`.github/workflows/dev.yml` does for one folder of development what the daily workflow does for production. It lists the Things in the folder, checks each one, and builds the pages, `index.json` and the Catalog as a
file to download. Then it writes the root, year and month Catalogs into that folder. It publishes no page, has no schedule and reads no entry. All names come from `places.json`.

### Set it up, once

Nothing in production notices these steps. Without them the job `Build` works and the job `Store` fails at its sign in.

1. **The environment at GitHub.** It has no secret and no rule for branches, since a change is tried here before it is merged.

   ```sh
   gh api -X PUT repos/walkthru-earth/opensensor-registry/environments/catalog-dev
   ```

   *Check.* `gh api repos/walkthru-earth/opensensor-registry/environments/catalog-dev --jq .name` prints `catalog-dev`. The environment `catalog` must still allow `main` only, see [setup.md](setup.md).
   *Way back.* The same address with `-X DELETE`.
2. **The service account**, which trusts that environment and has no key.

   ```sh
   source-coop auth login
   source-coop service-account create walkthru-earth--registry-catalog-dev --name "Registry, development" --environment catalog-dev \
     --github "walkthru-earth@230347109/opensensor-registry@1511599126" --access walkthru-earth/opensensor-space-dev=write
   ```

   *Check.* `source-coop service-account view walkthru-earth--registry-catalog-dev` shows one product, `opensensor-space-dev`, and the environment `catalog-dev`.
   *Way back.* `source-coop service-account delete walkthru-earth--registry-catalog-dev`.

### Start it

```sh
gh workflow run dev.yml -R walkthru-earth/opensensor-registry --ref <branch> -f folder=dev
```

*Check.* The run is green. Its file `development-site` has the pages, and `https://data.source.coop/walkthru-earth/opensensor-space-dev/dev/catalog.json` opens once a test board has sent files. An empty folder is green too
and writes nothing. *Way back.* Delete the Catalogs that it wrote, by the steps in [hosting.md](hosting.md#take-the-files-of-one-thing-down). They are made again by the next run.

The same without GitHub, which only reads.

```sh
npm run build -- --dev dev
```

## The switch

It moves production from `dev/` to `things/`. Do the steps in this order, on one day, and stop at the first check that fails. Until step 8 nothing is deleted.

**Choose first what happens to the boards that write to `dev/`.**

| | A. Move the Thing | B. Reset the board |
| --- | --- | --- |
| On the board | A new upload target and key | Factory reset, setup, then target and key |
| Stays | The Thing id, PIN, Wi-Fi and the history | The old files on the card and in the store |
| Is lost | The old addresses, once `dev/` is deleted | Also the Thing id, PIN, Wi-Fi, pairing, and the history in the public list |
| Look at | The board sends every file on its card, also old ones in an older version of the spec. The daily check reads only the newest files | The Thing has little data in the first hours |

A Parquet file and a File Item have only relative links, so a move does not change a byte of them. The Collection, its two guides and the Catalogs name the address and are written again.

1. **The copy of the network Catalog at the root** is written once, while the folder with the archived root files is still in the production product. Its first write compares the two and stops without them.
   *Check.* `https://data.source.coop/walkthru-earth/opensensor-space/catalog.json` has the id `opensensor-network`.
2. **Upload off** on each board that writes to `dev/`, in the app. New files wait on the card.
   *Check.* The app shows upload off. *Way back.* Upload on.
3. **Merge the pull request of the switch.** It sets `PREFIX` in `gateway/wrangler.toml` to `opensensor-space/things` and lets the daily workflow give the new folder its root Catalog. It needs
   a new `SETTINGS_CHECK`, which you print on its branch and add to it before the merge.

   ```sh
   node scripts/host-thing.mjs --check --master ~/opensensor-gateway-master.txt
   ```

   *Check.* The tests are green. *Way back.* Take the pull request back.
4. **Deploy the gateway and point the daily workflow at the same folder.**

   ```sh
   git switch main && git pull && cd gateway && npm ci --ignore-scripts && npm run deploy
   gh variable set CATALOG_STORE_URL -R walkthru-earth/opensensor-registry -b https://data.source.coop/walkthru-earth/opensensor-space/things
   ```

   *Check.* `npm run deploy` names `opensensor-space/things`, and `curl -sS -o /dev/null -w '%{http_code}\n' https://<host>/` prints 405, with `HOSTNAME` of `gateway/wrangler.toml` as the host. 503 means that a setting does not fit.
   *Way back.* Step 3 back, deploy, and the variable with `/dev`.
5. **Each board**, by way A or B. Every board goes through the gateway, as a custom target in the app with the settings that `scripts/host-thing.mjs` prints. In way A a Thing that has a line in
   `gateway/hosted.json` keeps its key, and only `up.prefix` changes. Any other one needs [a line and a key](hosting.md#for-a-maintainer) first, with `--known` for a Thing that has an entry, and one more deploy.
   *Check.* `https://data.source.coop/walkthru-earth/opensensor-space/things/thing=<uuid>/collection.json` opens, its `partition:glob` names `things/`, and the app shows no file that waits. A board has 20 files
   a minute, so a card with 1,000 pairs of files needs at least 100 minutes.
   *Way back.* The old target. The board finds its old record on the card and sends only what is new. After way B the old Thing id does not come back.
6. **One pull request for the entries.** Way A changes the address in each entry. Way B adds the new entries and takes the old ones out. The merge starts the daily workflow.
   *Check.* The run is green, the network page and `https://data.source.coop/walkthru-earth/opensensor-space/things/catalog.json` have the Things. *Way back.* Take the pull request back.
7. **Look at [who may write](#who-may-write) again**, and take away what is not in the table.
   *Check.* A next file of each board arrives. *Way back.* The same command with `=write`.
8. **Clean up**, only after a clear yes to the exact list and number of files, and only when nothing reads the old folders any more. The app has the folder for hosted Things in its code, so
   its release with `things/` comes before a place for anyone else. `_archive/` goes only when [the comparison](#the-archive) finds no difference and the second copy
   outside of the store is checked too. Then take `dev` out of the production folders in `places.json`, and delete `dev/` and the old folders by the steps
   in [hosting.md](hosting.md#take-the-files-of-one-thing-down).
   *Check.* The root shows the three files and `things/` only. **There is no sure way back.** source.coop can keep an old version for up to 90 days.

## Sources

1. <https://docs.source.coop/automated-access>
2. The operation **Get a product** in <https://source.coop/api/openapi>, read on 2026-12-31
