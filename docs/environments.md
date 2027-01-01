# Production and everything else

Production is for the public. Development, tests, trials and the archive have a product of their own at source.coop. [places.json](../places.json) has
the names of both, and nothing else in this repository decides what is a test.

This page has every step for the owner, with the check after it and the way back. No workflow does one of them.

## The two sides

| | Production | Development |
| --- | --- | --- |
| Product | `walkthru-earth/opensensor-space`, public | `walkthru-earth/opensensor-space-dev`, Unlisted |
| Folders for Things | `things/`, and `dev/` until [the switch](#the-switch) | `dev/`, `staging/` and `poc/` |
| Other files | The three files at the root | `archive/`, which [no script writes](#the-archive) |
| List of Things | [things/](../things), a pull request for each | None. A test Thing has no entry |
| Check and Catalogs | The daily workflow, from `main` | [The run of development](#the-run-of-development), by hand and from any branch |
| Gateway for boards | `opensensor-gateway`, settings in `gateway/wrangler.toml`, lists in `gateway/hosted.json` and `gateway/moving.json` | `opensensor-gateway-dev`, settings in `places.json`, lists in `gateway/hosted-dev.json` and `gateway/moving-dev.json` |
| [Database with more of the list](hosting.md#the-list-in-the-database) | `opensensor-gateway` | `opensensor-gateway-dev` |
| [Desk](desk.md), closed until its owner opens it | `opensensor-desk` at `place.opensensor.space` | `opensensor-desk-dev` at `place-dev.opensensor.space` |

- **An account at source.coop reaches a whole product**, never one folder of it [1]. So each side has its own accounts, and no account has access to both products.
- **The product of development has to stay, and stay open to read.** Before it gives a place the desk of production looks there too, [for a Thing that has one on that side](desk.md#what-holds). When the product is deleted or closed, production gives no new places and answers 503. Boards that have a place notice nothing. An empty product is right.
- **Unlisted is not private.** The product is not in the search, and anyone with the address can read it [2]. Put nothing there that may not be public.
- The tests of this repository use no store at all.
- Both sides use this repository and the same accounts at GitHub and Cloudflare. The free plan of Cloudflare counts the requests of all Workers together, see [hosting.md](hosting.md#limits).

## What marks a test

The place does. There is no flag that somebody could forget.

| Check | What it refuses | Where it runs |
| --- | --- | --- |
| The address of an entry | An address in our account at source.coop that is not `https://data.source.coop/<account>/<product>/<folder>/thing=<uuid>/collection.json` in a production folder | The pull request, before anything is read, and each daily build |
| The store that the Collection names | A store in our account that is not the product of production, and its archive, also when the address is a custom domain or a redirect | The same |
| The address of a plan and of an upload | Each place in our account that is not a production folder. With `--development` each one that is not a folder of development. For the copy of the network Catalog each one but the root of production | `store-catalog.mjs`, `network-copy.mjs` and `store-upload.mjs`, so also a wrong variable of the daily workflow |
| The two lists of the gateways | A UUID that is in both | `host-thing.mjs`, the tests of each push and each deploy of development. A deploy of production does not read the other list, so a fault there cannot hold it up |
| The lists of Things that may move | A Thing that is not in the list of keys of the same side. So a yes for a test never counts in production, and none of production for a test | Each gateway reads the list of its own side only, and so do the daily run and the run of development. The tests of each push and each deploy compare the lists |
| The database of a gateway | The one of the other side. It has the name of its Worker and holds the host name that it belongs to | The tests of each push and each deploy, and each gateway with a 503 |
| The desk of a gateway | The gateway of the other side, by its host name. Each desk also refuses a Thing that the lists or the stores of the other side have, [so none is on both](desk.md#what-holds) | The gateway with a 503, and the tests of each push |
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

- keep a second copy outside of the store, compared file by file, and finish it before any account can write to this product
- type the folder in each command by hand that writes or deletes, such as `.../opensensor-space-dev/dev/`, and look at `--dryrun` first
- never delete the product to clean up. Delete the files of one folder.

These folders are gone from production since 2027-01-01. Their files are here and in the second copy, and nowhere else is a copy to rely on.

| Deleted folder | Files | Where they are now |
| --- | --- | --- |
| `enviroplus/` | 46,529 | `archive/enviroplus/` |
| `enviroplus-health/` | 44,225 | `archive/enviroplus-health/` |
| `openaq/` | 2,700 | `archive/air-quality-archive/openaq/` |
| `_archive/`, a first copy of a part of the old data | 16,047 | The same paths in `archive/` |

**Compare the rest** before step 8 of [the switch](#the-switch) deletes an old folder. This is a second look beside the lists of the copy itself. It only reads, takes no sign in and needs less than a minute. Run it in an empty folder outside of the repository, since it leaves its lists there.

```bash
list() { aws s3api list-objects-v2 --no-sign-request --endpoint-url https://data.source.coop --region us-west-2 --bucket walkthru-earth \
  --prefix "$1/" --query 'Contents[].[Key,Size,ETag]' --output text > raw.txt && sed "s|^$1/||" raw.txt | LC_ALL=C sort > "$2" && [ -s "$2" ] && ! grep -qx None "$2"; }
compare() { list "opensensor-space/$1" old.txt && list "opensensor-space-dev/$2" new.txt || { echo "$1 STOP, a list is empty or was cut short"; return 1; }
  LC_ALL=C comm -23 old.txt new.txt > "missing-$1.txt"; echo "$1 has $(wc -l < old.txt) files, and $(wc -l < "missing-$1.txt") are not in $2"; }
compare openaq-aggregates archive/air-quality-archive/openaq-aggregates
compare share archive/share
```

*Check.* Each of the two lines ends with 0 files that are not there, and none says STOP. A file counts as missing when its name, size or ETag differs. The ETag also differs
when a file was sent in parts, so download both and compare them.
*Way back.* While the old folder is still there, copy what `missing-<folder>.txt` names again.

`dev/` is not in the archive. What step 8 says about it comes first.

## Who may write

**Change nothing on production before [step 7 of the switch](#the-switch).** A board that is refused stops until a person acts, so an access that is taken away too early
can stop a live sensor.

Look at the list now, and again in step 7. These commands change nothing.

```sh
source-coop auth login
source-coop service-account list walkthru-earth
source-coop service-account view <account>
```

**Check, from step 7 on.** Only the accounts in this table have access, each to one product and with `write`. A board that is hosted has no account, since the gateway writes for it.

| Account, after `walkthru-earth--` | Product | Used by |
| --- | --- | --- |
| `registry-catalog` | `opensensor-space` | The job `store` of the daily workflow |
| `opensensor-gateway` | `opensensor-space` | The Worker in `gateway/` |
| `opensensor-gateway-dev` | `opensensor-space-dev` | The gateway of development |
| `registry-catalog-dev` | `opensensor-space-dev` | The job `store` of the run of development |

In step 7, and not before, take the access of any other account away. The way back is the same command with `=write`.

```sh
source-coop service-account edit <account> --access walkthru-earth/opensensor-space=none
```

## The gateway of development

It is the code of `gateway/` as a second Worker, with its own name, host, master secret, key of source.coop, list, database and rate limit. It can be deployed from any branch, so a change is tried there before it is
merged. The commands with `:dev` make its settings from `places.json` at each start and name them to wrangler, so none of them reaches the Worker of production. **For development never run a `wrangler` command by hand that deploys, deletes or sets a secret.** Without
those settings it means production.

They stop before wrangler starts when the block `gateway` in `places.json` has no worker or host, one that does not end in `-dev`, or the one of production.

### Set it up, once

Commands run in the folder of the repository, or in `gateway/` where it says so. Nothing in production notices these steps. The second copy of [the archive](#the-archive) must be finished before step 1, since its
account can write to the whole product.

1. **The service account**, for this Worker alone. Its key goes into a new file. It never ends by itself, so [revoke it by hand](hosting.md#a-key-of-sourcecoop-that-never-ends) when somebody else may have it or when nothing uses it any more.

   ```sh
   source-coop auth login
   source-coop service-account create walkthru-earth--opensensor-gateway-dev --name "OpenSensor gateway, development" \
     --access walkthru-earth/opensensor-space-dev=write --key "Cloudflare Worker" --expires never --out ~/opensensor-gateway-dev-source.txt
   ```

   *Check.* `source-coop service-account view walkthru-earth--opensensor-gateway-dev` shows one product, `opensensor-space-dev`. *Way back.* `source-coop service-account delete walkthru-earth--opensensor-gateway-dev`.
2. **A master secret of its own**, and its check value. Keep the file in a password manager.

   ```sh
   (umask 077 && set -C && openssl rand -base64 32 > ~/opensensor-gateway-dev-master.txt)
   node scripts/host-thing.mjs --check --master ~/opensensor-gateway-dev-master.txt --dev
   ```

   `set -C` keeps a file that is there already, so a second start never replaces the secret. The other command prints `"settings_check"` for `places.json`, which is public. Put it there with a pull request. In that block only `settings_check` may change. The command refuses the master secret of production.
   *Check.* `node gateway/ready.mjs --dev` names `opensensor-space-dev/dev`. *Way back.* Make another one. That ends each key of a test board.
3. **Deploy, then the two secrets**, in `gateway/`, with the `settings_check` of step 2 in the checkout. It answers 503 until the master secret is the right one and the key is there.

   ```sh
   npm ci --ignore-scripts --prefix ..
   npm ci --ignore-scripts
   npx wrangler login
   npx wrangler whoami
   npm run deploy:dev
   npm run --silent secret:dev -- MASTER_SECRET < ~/opensensor-gateway-dev-master.txt
   npm run --silent secret:dev -- SOURCE_KEY < ~/opensensor-gateway-dev-source.txt
   ```

   The deploy makes [the database](hosting.md#the-list-in-the-database) of this side too.
   *Check.* `whoami` shows the account that has the domain. The deploy names `opensensor-gateway-dev` and its host, and says that the database is ready. `curl -sS -o /dev/null -w '%{http_code}\n' https://<host>/` prints 405, with the host in `places.json`, and the same with the one of production. A new host name can need some minutes
   until it answers. 405 does not say that the key of source.coop is a right one. The first file of a test board shows that, and a wrong key is a 503 there.
   Then delete `~/opensensor-gateway-dev-source.txt`. *Way back.* `npm run delete:dev`. Its question names `opensensor-gateway-dev`. Then look in the dashboard of Cloudflare that
   the host name is gone too, since its docs do not say that. The database `opensensor-gateway-dev` stays. It can be deleted there with one click.
4. **Browser Integrity Check off** for its host too, in the rule of [hosting.md](hosting.md#the-rules-of-the-domain). The rate rule of the domain counts each address over both hosts, so a test board and a real one behind
   one address share it. *Check.* The test upload of a test board passes. *Way back.* Take the host out of the rule.

### A test board

**You want to test with a board of your own?** Ask with [the form for a place](https://github.com/walkthru-earth/opensensor-registry/issues/new?template=hosting.yml), write there that it is for the store for tests, and a maintainer does the steps below and gives you the key in private. The form is public, anyone with the address can read what the board sends, it comes into no public list, and we can delete it at any time.

**For a maintainer.**

```sh
node scripts/host-thing.mjs <uuid> --master ~/opensensor-gateway-dev-master.txt --dev
git add gateway/hosted-dev.json && git commit -m "Host a test board"
cd gateway && npm run deploy:dev
```

The first command writes the key into a new file in your home folder and prints the settings for the app, where the target is a custom one. A UUID that has an entry or is in the list of production is refused, also with `--known`.
Bring the list to `main` with a pull request, or the next deploy from another branch ends the key.

*Check.* `https://data.source.coop/walkthru-earth/opensensor-space-dev/dev/thing=<uuid>/collection.json` opens. *Way back.* Take the line out and deploy, as for [any key](hosting.md#end-the-key-of-one-thing).

**A test board that moves** needs `node scripts/host-thing.mjs <uuid> --moving --dev` too, which writes `gateway/moving-dev.json`. Its trips are public like all others, so read [the notice](hosting.md#a-sensor-that-moves)
first. The time in that list is a day away, and the change must be on `main` before it. Set the board to Moving only when the deploy is done and that time is 15 minutes past. **From that time on all its files wait**, also the fixed ones. [Those of a day in UTC](hosting.md#files-that-come-too-early) go in 24 hours after the day has ended, and until then the app shows `throttled` with `ObjectTooEarly`.

**To stop all test uploads at once**, `source-coop service-account edit walkthru-earth--opensensor-gateway-dev --disable`. The boards wait. `--enable` starts them again.

## The run of development

`.github/workflows/dev.yml` does for one folder of development what the daily workflow does for production. It lists the Things in the folder, checks each one, and builds the pages, `index.json` and the Catalog as a
file to download. Then it writes the root, year and month Catalogs into that folder. It publishes no page, has no schedule and reads no entry. All names come from `places.json`.

For the folder `dev` it also checks the Things there and tells the gateway of development what it found, as [the daily report](hosting.md#the-daily-report) does for production. That gateway takes a report of any branch. The job `Report` fails while there is no gateway of development.

### Set it up, once

Nothing in production notices these steps. Without them the job `Build` works and the job `Store` fails at its sign in. **Do not start a run before step 1.**

1. **The environment at GitHub, with you as its required reviewer.** Do this before step 2. The account of step 2 can write to the whole product, the archive too, and everybody who can push a branch can change what a
   run does there. With the reviewer no branch reaches that account without your click. The second copy of [the archive](#the-archive) must be finished before step 2 as well.

   ```sh
   gh api -X PUT repos/walkthru-earth/opensensor-registry/environments/catalog-dev --input - <<JSON
   {"reviewers": [{"type": "User", "id": $(gh api user --jq .id)}], "deployment_branch_policy": null}
   JSON
   ```

   It takes the account that is signed in to `gh`. There is no rule for branches, since a change is tried here before it is merged, and no secret.
   *Check.* This prints your login. When it prints nothing, stop here.

   ```sh
   gh api repos/walkthru-earth/opensensor-registry/environments/catalog-dev \
     --jq '.protection_rules[] | select(.type == "required_reviewers") | .reviewers[].reviewer.login'
   ```

   An administrator can still go past the rule by hand [3]. A run that names a missing environment makes it without the rule, so look again when it was ever deleted. The environment `catalog` must still allow `main` only, see [setup.md](setup.md).
   *Way back.* Delete the service account first, and then the environment, by the same address with `-X DELETE`.
2. **The service account**, which trusts that environment and has no key.

   ```sh
   source-coop auth login
   source-coop service-account create walkthru-earth--registry-catalog-dev --name "Registry, development" --environment catalog-dev \
     --github "walkthru-earth@230347109/opensensor-registry@1511599126" --access walkthru-earth/opensensor-space-dev=write
   ```

   *Check.* `source-coop service-account view walkthru-earth--registry-catalog-dev` shows one product, `opensensor-space-dev`, and the environment `catalog-dev`.
   *Way back.* `source-coop service-account delete walkthru-earth--registry-catalog-dev`.

### Start it

The branch must have `.github/workflows/dev.yml` already, so bring `main` into an older one first.

```sh
gh workflow run dev.yml -R walkthru-earth/opensensor-registry --ref <branch> -f folder=dev
```

The job `Store` then waits for you. **Look at what the branch changes before you approve**, above all in `.github/` and `scripts/`, since that run can then write to the whole product. Reject a run that you do not want, since the
next one waits behind it.

*Check.* The run is green. Its file `development-site` has the pages, and `https://data.source.coop/walkthru-earth/opensensor-space-dev/dev/catalog.json` opens once a test board has sent files. An empty folder is green too
and writes nothing. *Way back.* Delete the Catalogs that it wrote, by the steps in [hosting.md](hosting.md#take-the-files-of-one-thing-down). They are made again by the next run.

The same without GitHub, which only reads.

```sh
npm run build -- --dev dev
```

## The switch

It moves production from `dev/` to `things/`. Do the steps in this order, on one day, and stop at the first check that fails. Before step 8 no step deletes a file.

**Choose first what happens to the boards that write to `dev/`.**

| | A. Move the Thing | B. Reset the board |
| --- | --- | --- |
| On the board | A new upload target and key | Factory reset, setup, then target and key |
| Stays | The Thing id, PIN, Wi-Fi and the history | The old files on the card and in the store |
| Is lost | The old addresses, once `dev/` is deleted | Also the Thing id, PIN, Wi-Fi, pairing, and the history in the public list |
| Look at | The board sends every file on its card, also old ones in an older version of the spec. The daily check reads only the newest files | The Thing has little data in the first hours |

A Parquet file and a File Item have only relative links, so a move does not change a byte of them. The Collection, its two guides and the Catalogs name the address and are written again.

1. **The copy of the network Catalog at the root** is written once, while the folder with the archived root files is still in the production product. Its first write compares the two and stops without them.
   [Turn it on](network-copy.md#turn-it-on) has the two commands, and the next run of the daily workflow writes it.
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
   git switch main && git pull && npm ci --ignore-scripts && cd gateway && npm ci --ignore-scripts && npm run deploy
   gh variable set CATALOG_STORE_URL -R walkthru-earth/opensensor-registry -b https://data.source.coop/walkthru-earth/opensensor-space/things
   ```

   *Check.* `npm run deploy` names `opensensor-space/things`, and `curl -sS -o /dev/null -w '%{http_code}\n' https://<host>/` prints 405, with `HOSTNAME` of `gateway/wrangler.toml` as the host. 503 means that a setting does not fit.
   *Way back.* Step 3 back, deploy, and the variable with `/dev`.
5. **Each board**, by way A or B. Every board goes through the gateway, as a custom target in the app with the settings that `scripts/host-thing.mjs` prints. In way A a Thing that has a line in
   `gateway/hosted.json` keeps its key, and only `up.prefix` changes. Any other one needs [a line and a key](hosting.md#for-a-maintainer) first, with `--known` for a Thing that has an entry, and one more deploy.
   *Check.* `https://data.source.coop/walkthru-earth/opensensor-space/things/thing=<uuid>/collection.json` opens, its `partition:glob` names `things/`, and the app shows no file that waits. A board has 20 files
   a minute, so a card with 1,000 pairs of files needs at least 100 minutes.
   *Way back*, in this order, since the gateway takes one folder only and a board that it refuses stops until a person acts.
   1. Upload off on every board that has the new target already.
   2. The way back of step 4.
   3. On each board the old target with its old key, then upload on. A board never gives a key back, so have the old one at hand before you change it, or make a new one.
   4. The way back of step 6, when that one was done.

   The board finds its old record on the card and sends only what is new. After way B the old Thing id does not come back.
6. **One pull request for the entries.** Way A changes the address in each entry. Way B adds the new entries and takes the old ones out. The merge starts the daily workflow.
   *Check.* The run is green, the network page and `https://data.source.coop/walkthru-earth/opensensor-space/things/catalog.json` have the Things. *Way back.* Take the pull request back.
7. **Look at [who may write](#who-may-write) again**, once every Thing in our product has a line in `gateway/hosted.json` and sends its files through the gateway. Then take away what is not in the table.
   *Check.* A next file of each board arrives. *Way back.* The same command with `=write`.
8. **Clean up**, only after a clear yes to the exact list and number of files, and only when nothing reads the old folders any more. The app has the folder for hosted Things in its code, so
   its release with `things/` comes before a place for anyone else. The folders that are left are `dev/`, `openaq-aggregates/` and `share/`, and each waits for a yes of its own.
   - All but `dev/` go only when [the comparison](#the-archive) finds nothing missing and the second copy outside of the store is checked too.
   - `dev/` has no copy in the archive. In way A the boards send what is on their cards to `things/`, and in way B nothing of it. So first keep a copy outside of the store of each file that is not in `things/`, or say yes to its loss.

   **The keys in `gateway/hosted.json` and the entries in `things/` stay.** The Things live on in the new folder, so do not follow the steps for the removal of a Thing. Those end its key and take it off the list.

   1. Take `dev` out of the production folders in `places.json` with a pull request. *Check.* The tests are green. They fail while an entry still names `dev/`.
   2. Sign in, in an empty folder outside of the repository. This gives a session to this terminal only.

      ```sh
      source-coop auth login
      eval "$(source-coop creds --format env)"
      export AWS_REGION=us-west-2 AWS_ENDPOINT_URL=https://data.source.coop
      ```
   3. Look at one folder. This deletes nothing.

      ```sh
      FOLDER=dev
      aws s3 rm "s3://walkthru-earth/opensensor-space/${FOLDER:?}/" --recursive --dryrun > "would-go-$FOLDER.txt"
      wc -l "would-go-$FOLDER.txt"
      grep -vcF "s3://walkthru-earth/opensensor-space/$FOLDER/" "would-go-$FOLDER.txt"
      ```

      *Check.* The first number is the one that has the yes, and the second one is 0. If not, stop.
   4. Delete that folder. When the session ends before it is done, sign in and run it again.

      ```sh
      aws s3 rm "s3://walkthru-earth/opensensor-space/${FOLDER:?}/" --recursive
      ```
   5. Do 3 and 4 again for the next folder.

   *Check.* `aws s3 ls s3://walkthru-earth/opensensor-space/` shows the three files and `things/` only, and a next file of each board arrives there. **There is no sure way back.** source.coop can keep an old version for up to 90 days.

## Sources

1. <https://docs.source.coop/automated-access>
2. The operation **Get a product** in <https://source.coop/api/openapi>, read on 2026-12-31
3. <https://docs.github.com/en/actions/reference/workflows-and-actions/deployments-and-environments>
