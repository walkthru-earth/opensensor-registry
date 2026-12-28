# Host a Thing that has no store

There are two ways. An owner who has an object store uses their own, and nothing here is needed. An owner without one can ask
Walkthru.Earth for a place in its store on [Source Cooperative](https://source.coop), with no account there. **What
Walkthru.Earth hosts is public under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).** Anyone may use it, also for
business, when they name the owner.

A hosted Thing is a normal entry in `things/`, with the same form, the same checks and the same review. The registry stays a list.

## How it fits together

```mermaid
flowchart LR
  BOARD["board<br/>key of its own Thing"] -- "PUT" --> GATE["gateway/<br/>checks each file"]
  GATE -- "PUT with its own key" --> STORE[("source.coop<br/>one store, a folder for each Thing")]
  STORE --> DAILY["daily workflow<br/>Catalogs and the network page"]
  LIST["gateway/hosted.json"] --> GATE
```

- All hosted Things share the store that the daily workflow already reads, `https://data.source.coop/walkthru-earth/opensensor-space/dev/`.
  Each one has its folder `thing=<uuid>/`. So its Catalogs come from the same daily run.
- A key of source.coop reaches a whole product and has no smaller scope [1]. So no board gets one. The Worker in `gateway/`
  holds the only key, and each board has a key that opens only its own folder.
- The Worker takes only an upload. It cannot read, list or delete a file. People read the data at `data.source.coop`, not through it.
- The Worker is apart from the one in `intake/`, which holds a key of GitHub.

## Before you ask

Read this first. A copy that somebody made of public data cannot be called back.

- **Fixed sensors only.** The files of a sensor that moves show where a person was and when. The Worker refuses them at the
  first file. The owner of the network can decide otherwise later.
- **The place is public** as an H3 cell of about 0.74 km² [2]. Where few people live, a cell can point to one home.
- **Indoor readings can show when people are at home.** CO2, noise, light or heat follow the people in a room. Each reading has its time. Everyone who lives
  or works there should know that the readings are public, and agree.
- **A test upload is public too.** The test in the app writes two small files with the UUID of the Thing and the time, before any
  sensor file. The board never deletes them.
- Your data, the UUID and the times are public, under CC BY 4.0. A Collection with another license is refused.
- Walkthru.Earth can stop the upload or take the data down. Keep your own copy. The files also stay on the card of the board.

## For an owner

1. Open an issue with the form [Host my Thing](https://github.com/walkthru-earth/opensensor-registry/issues/new?template=hosting.yml).
   The issue is public. Never put a key, a password or an email address in it.
2. A maintainer makes the key and agrees with you on a private way to hand it over.
3. Type the settings the maintainer gives you into the app, under the upload target of the device. They are these.

   | Setting | Value |
   | --- | --- |
   | `up.kind`, `up.s3.flavor`, `up.s3.style` | `s3`, `generic`, `path` |
   | `up.endpoint` | `https://opensensor-gateway.walkthru-earth.workers.dev` |
   | `up.public_endpoint` | `https://data.source.coop` |
   | `up.s3.region` | `us-west-2` |
   | `up.s3.bucket`, `up.prefix` | `walkthru-earth`, `opensensor-space/dev` |
   | `up.s3.key_id` | The UUID of the Thing |
   | `up.s3.secret` | The key from the maintainer |
   | `up.host_name`, `up.host_url` | `Walkthru.Earth`, `https://walkthru.earth` |
   | `up.source_url` | Your page about the Thing, or `https://registry.opensensor.space/#<uuid>` |

   Leave `up.create_only` at `auto`. The board needs a firmware that knows `up.public_endpoint`. Without it the Collection
   names the Worker, where nobody can read, and the Worker refuses that Collection.
4. After the first upload [add the Thing](../README.md#add-a-thing) with the address
   `https://data.source.coop/walkthru-earth/opensensor-space/dev/thing=<uuid>/collection.json`.

A key for another Thing needs another request. If somebody else may have your key, say so in the issue and get a new one.

## What the Worker checks

In this order. Each answer has the form of an S3 store, and the app shows its code.

| Check | Answer |
| --- | --- |
| A setting of the Worker is missing | 503 `ServiceUnavailable` |
| Another host, a method other than PUT, a query | 404, 405, 400 |
| Signed with a key that is in `gateway/hosted.json` | 403 `AccessDenied` or `InvalidAccessKeyId` |
| The region, and a time at most 15 minutes away | 400 `AuthorizationHeaderMalformed`, 403 `RequestTimeTooSkewed` |
| The signature over the path as it was sent and the signed headers | 403 `SignatureDoesNotMatch` |
| At most 60 files in 60 seconds for each Thing [3] | 429 `SlowDown` |
| The path is one exact name that a board writes for its own Thing | 403 `AccessDenied` |
| `If-None-Match: *` on a Parquet file, a File Item and the first test file, and on no other | 400 `InvalidRequest` |
| The size, below | 411, 413 `EntityTooLarge` |
| The body is whole and has the signed SHA-256 | 408, 400 `XAmzContentSHA256Mismatch` |
| The content, below | 400 with a code of its own |

| Name | Most bytes | Content |
| --- | --- | --- |
| `thing=<uuid>/year=/month=/day=/data_HHMM.parquet`, also with `_NN` | 1 MiB | `MovingThing` when the footer says that the Thing moves |
| The File Item beside it, `.json` | 435,024 | `InvalidItem` for another Thing, `MovingThing` when it moves |
| `thing=<uuid>/collection.json` | 96 KiB | `InvalidCollection`, `LicenseNotAllowed`, `MovingThing`, and `PublicEndpointWrong` when it does not name the store at `data.source.coop` |
| `thing=<uuid>/README.md` and `AGENTS.md` | 24 KiB | Not looked at |
| `_probe/thing=<uuid>/create/` and `overwrite/`, the test | 256 | Not looked at |

The root Catalog and the ones of a year and a month belong to the daily workflow, so their names are refused.

- **A finished file is never replaced.** The store answers 412 when the name is there, and the Worker passes that on with the ETag.
- **A fault that is not the board's own is always 503.** A board waits and tries again after a 503, and it stops until a person acts after a 401 or 403.
- No key, no token and no text from source.coop goes into an answer or the log. The log has fixed words only.
- It does not check a File Item or a Parquet file as a whole. The daily check of the registry does that.

**A Thing that moves.** The footer of each Parquet file names the mobility as plain text, and the Parquet file goes first. So
the Worker refuses the first data file. Only the two files of a test upload can be public by then, and they hold no place. If a
later firmware wrote the footer in another way, the File Item right after it would be refused, and one Parquet file, 15 minutes of data
with its cells, would be public. A board that is set to fixed and still carried around is not noticed here.

## For a maintainer

Look at the request first. Is it one real board that stays in one place, and does its owner ask. For a sensor
indoors, do the people there know.

```sh
git switch main && git pull && git switch -c host-<uuid>
node scripts/host-thing.mjs <uuid> --master ~/opensensor-gateway-master.txt
```

The script adds the Thing to `gateway/hosted.json`, writes the key into a new file in your home folder that only you can read,
and prints the settings for the board. It never shows the key or the master secret. A UUID that has an entry or files already
is refused, since a key lets its holder replace that Collection. Add `--known` only when you are sure that its owner asks.

Then, in this order

1. Open a pull request with `gateway/hosted.json` and merge it.
2. Deploy the Worker, `git switch main && git pull`, then `npm ci --ignore-scripts` and `npm run deploy` in `gateway/`. It refuses anything that is not main as it is on GitHub.
3. Hand the key over in private, never in the issue. Delete the file.

**The key.** Its id is the UUID. Its secret comes from the master secret, the UUID and the version in `gateway/hosted.json`, so
nothing is stored. The list and the versions are public and are of no use without the master secret.

### A new key

`node scripts/host-thing.mjs <uuid> --master <file> --new-key` writes a new key and a higher version. The old key ends with the deploy. The
board stops until its owner types the new one, and then sends what waited.

### End the key of one Thing

1. Take its line out of `gateway/hosted.json` in a pull request and merge it.
2. Deploy the Worker as above. **The key works until the deploy**, not until the merge.
3. Each upload of the board now gets 403 `InvalidAccessKeyId`, and the board stops. An upload that had started can still end, so
   wait a minute before the next step.

When it cannot wait, stop all hosted uploads first with `source-coop service-account edit walkthru-earth--opensensor-gateway --disable`. The
boards get 503 and try again later, so nothing is lost. After the deploy turn it on with `--enable`.

A line that comes back later gets a new version, so the old key never works again.

### Take the files of one Thing down

How many days a removal may take is **open for the owner of the network** to decide.

Check who asks, as for [any removal](../CONTRIBUTING.md#remove-a-thing). End the key first, or the board writes the files again.
You need a login at source.coop with write access to the product, the AWS CLI, and Node.js. **A deleted file is gone**, so read each list
before you go on, and keep the `/` at the end of each address.

1. **The entry.** When there is a `things/<uuid>.yaml`, delete it in a pull request and merge it. The Thing leaves the
   network pages, `index.json` and the Catalog of the registry with that build.
2. **Sign in.** This gives a session to this terminal only.

   ```sh
   source-coop auth login
   eval "$(source-coop creds --format env)"
   export AWS_REGION=us-west-2 AWS_ENDPOINT_URL=https://data.source.coop
   STORE=s3://walkthru-earth/opensensor-space/dev
   ```
3. **Look at what would go.** Each line must have the UUID of this Thing.

   ```sh
   aws s3 rm "$STORE/thing=<uuid>/" --recursive --dryrun
   aws s3 rm "$STORE/_probe/thing=<uuid>/" --recursive --dryrun
   ```
4. **Delete.** Run both lines again without `--dryrun`. The folder holds the data, the Collection, its guides, and the year and month
   Catalogs of the Thing. The second folder holds the test uploads.
5. **The links.** The root `catalog.json` and `README.md` of the store still name the Thing. The daily job keeps a link whose target is gone, so this step is by
   hand. The first command only shows the plan, and the second one writes it.

   ```sh
   npm run store-catalog -- https://data.source.coop/walkthru-earth/opensensor-space/dev --drop <uuid>
   npm run store-catalog -- https://data.source.coop/walkthru-earth/opensensor-space/dev --drop <uuid> --upload
   ```
6. **Check.** Both `aws s3 ls "$STORE/thing=<uuid>/"` and the same for `_probe` show nothing. The addresses of `collection.json` and of one data file
   answer 404. The root `catalog.json` does not have the UUID.
7. Say in the issue what is done and what stays. Copies of others, the git history with the entry and with the line in
   `gateway/hosted.json`, and the issue itself stay. Whether source.coop keeps old versions or a backup of a deleted file was not checked.

## Owner setup

Do this once. Nothing of it is done by a workflow. You need an owner or maintainer of the account at source.coop and access to
Cloudflare on the free plan. Commands for the Worker run in `gateway/`.

- [ ] 1. **Decide the host name.** A board remembers its uploads by the address of the Worker. With another name each board sends all its files
  again and gets a 412 for each. So `HOSTNAME` in `gateway/wrangler.toml` stays the same for good. A name on your own domain, such as
  `upload.opensensor.space`, can move to another service later, and a `workers.dev` name cannot. On your own domain turn off what asks a visitor
  to prove that they are a person, for this host name, since a board cannot do that.
- [ ] 2. **Compare the store.** `UPSTREAM`, `BUCKET` and `PREFIX` in `gateway/wrangler.toml`, put together with a `/`, must be the
  repository variable `CATALOG_STORE_URL`. `gh variable get CATALOG_STORE_URL` shows it.
- [ ] 3. **Make the service account** for the Worker alone. Its key goes into a new file.

  ```sh
  source-coop auth login
  source-coop service-account create walkthru-earth--opensensor-gateway --name "OpenSensor gateway" \
    --access walkthru-earth/opensensor-space=write --key "Cloudflare Worker" --expires 1y --out ~/opensensor-gateway-source.txt
  ```

  Note the day it ends. After that day all hosted uploads get 503 and wait on the cards of the boards.
- [ ] 4. **Make the master secret.** Keep this file in a password manager. Without it no key of a board can be made again.

  ```sh
  (umask 077 && openssl rand -base64 32 > ~/opensensor-gateway-master.txt)
  ```
- [ ] 5. **Deploy.** The first deploy makes the Worker, and it answers 503 until it has both secrets.

  ```sh
  npm ci --ignore-scripts
  npm run deploy
  npx wrangler secret put MASTER_SECRET < ~/opensensor-gateway-master.txt
  npx wrangler secret put SOURCE_KEY < ~/opensensor-gateway-source.txt
  ```

  Then delete `~/opensensor-gateway-source.txt`.
- [ ] 6. **Try it with one board of your own.** Run the test upload in the app, then one real file, and look for them at `data.source.coop`.
- [ ] 7. **Decide the time for a removal** and write it into this page and the privacy text.

| Later | What to do |
| --- | --- |
| A new key of source.coop, before the old one ends | `source-coop service-account sign-in add walkthru-earth--opensensor-gateway --key worker --expires 1y --out <file>`, then `secret put SOURCE_KEY`, then take the old one out with `sign-in remove` |
| Somebody else may have the key of source.coop | Disable the service account first, which ends the writes within about a minute. A session that is open lives on after its key is revoked [1]. So wait 12 hours, the longest a session can last, before you enable it with a new key |
| Somebody else may have the master secret | Make a new one and set it. **All keys of all boards end with that**, so each owner needs a new key |

## Limits

- **Requests.** The free plan has 100,000 requests a day for the whole Cloudflare account, and the Worker in `intake/` counts to it [4] [5]. A board makes
  about 480 a day, a Parquet file, a File Item and three documents for each 15 minutes. That is **about 200 Things**, less when boards catch up after a time without
  network. When the day is used up, Cloudflare answers for the Worker with its error 1027 until midnight UTC [4]. What a board does
  with that answer was not tested.
- **CPU.** The free plan gives 10 ms for each request [4]. On a laptop with Node.js a normal file took less than 1 ms, and the largest
  allowed ones about 3 ms.
- **The daily listing is the first limit to come.** The daily job lists every file of the store. A Thing writes about 70,000 files a year, and source.coop
  was measured at about 1 second for 1000 names. The listings have 30 minutes together, which is about 25 years of data of all Things
  together, so 25 Things with one year each or 50 with half a year. A listing by month would lift this, and it is not built.

**One Thing cannot stop the Catalogs of the others.** The daily job looks at each Collection alone first, in a thread with a time limit. One that would
break a Catalog, or makes too many or too large documents, is left out, and so is a folder that takes more than about 4 minutes to list.
Its published links stay, the others go on, and the job ends red so that somebody looks. See [store-catalogs.md](store-catalogs.md#one-thing-and-the-others).

## What was tested

On 2026-12-28, on a computer with a stand in for source.coop.

- The tests in `gateway/test/` and `test/hosting.test.mjs`. The signer of the tests makes the signatures that the host tests of the firmware pin at `dc4aa399`.
- The Worker in the local runtime of Cloudflare, `wrangler dev`, with a whole round of uploads, paths with dots and double slashes sent as they are, and the rate limit.
- The checks of the content accept the Collection, a File Item and a Parquet file of a real board, read from the public store.

**Not tested.** A real board, the app, the Worker on Cloudflare, a write to source.coop with a service account key, an answer after the free
plan is used up, and the commands that delete files.

## Other catalogs

Only Things are hosted. For another dataset use your own repository with the
[Portolan template](https://github.com/portolan-sdi/portolan-catalog-template) and your own store, or propose it to the
[Portolan community](https://github.com/portolan-sdi/portolan-data).

## Sources

Read on 2026-12-28.

1. <https://docs.source.coop/automated-access>
2. <https://h3geo.org/docs/core-library/restable>, resolution 8, the average
3. <https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/>, counted in each location on its own
4. <https://developers.cloudflare.com/workers/platform/limits/>
5. <https://developers.cloudflare.com/workers/platform/pricing/>
