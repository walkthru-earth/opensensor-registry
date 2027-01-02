# Agent map for opensensor-registry

One YAML file per Thing points at its STAC Collection. CI checks the entries and
builds a network Catalog. Read [README.md](README.md) first.

| Path | What |
| --- | --- |
| `things/<uuid>.yaml` | The entries |
| `schema/entry.schema.json` | The fields of an entry. `admin/config.yml` and `admin/guest.yml` repeat the patterns, so change all |
| `spec.json` | The only place that pins stac-opensensor, opensensor-validator and the STAC schemas |
| `places.json` | The only place that names the products and folders of production, development and the archive, [docs/environments.md](docs/environments.md) |
| `schema/vendor/` | Unchanged copies of the STAC schemas, by host and path. Never edit one |
| `.github/workflows/` | `validate` for pull requests, `test` on push, `dev` by hand for the product of tests, [docs/environments.md](docs/environments.md#the-run-of-development), `daily` for all the rest, with its jobs for the page and the store in `publish` |
| `scripts/validate.mjs`, `scripts/build.mjs` | The two commands |
| `scripts/lib/` | `entry` reads files, `fetch` reads URLs, `collection` checks a Thing, `document` has the checks that run in a thread with a time limit, `facts` takes the shown values out of it, `network` makes the output with one page for each language, `languages` reads and checks the language files, `store` runs the validator and has the table of what its rules do here, `spec` loads the pins, `root-names` gives the neutral names in the root of the shared store, `places` keeps a test out of the public list and scripts out of the archive, `development` has what the run of development needs, `text` escapes, `history` carries the last index over, `ownership` says who may change an entry, `admin` checks the copy of the form, `used` says which Things had a key or an entry, for a deploy of the gateway only, `plan-guard` and its thread `plan-check` keep one Thing from stopping the store plan |
| `scripts/store-catalog.mjs`, `scripts/store-upload.mjs` | Plan and upload the root, year and month Catalogs of one store, [docs/store-catalogs.md](docs/store-catalogs.md) |
| `scripts/network-copy.mjs`, `store-root/` | Plans the copy of the network Catalog at the root of the product, the folder above the shared store, and the texts of its two guides, [docs/network-copy.md](docs/network-copy.md) |
| `scripts/previews.mjs` | Plans the map preview of each fixed Thing in the shared store, [docs/store-catalogs.md](docs/store-catalogs.md#the-map-preview) |
| `admin/` | The Sveltia CMS form, [docs/cms.md](docs/cms.md). The `guest` files are the form without an account |
| `brand/` | The logo, icons and fonts of the pages and the form, [docs/brand.md](docs/brand.md). `intake/public/` has copies, so change both |
| `intake/public/lang/` | The texts of the network page and the page for guests, one file for each language, read by `scripts/lib/languages.mjs`, [docs/languages.md](docs/languages.md) |
| `intake/` | The Cloudflare Worker with the page that opens a pull request for a person without a GitHub account, [docs/guest.md](docs/guest.md). TypeScript, with its own lock file |
| `gateway/` | A second Cloudflare Worker, which takes the uploads of Things without a store and writes them to source.coop, [docs/hosting.md](docs/hosting.md). TypeScript, with its own lock file. `hosted.json` is the list of those Things, and `moving.json` of those that may publish trips. `dev.mjs`, `hosted-dev.json`, `moving-dev.json` and `src/development.ts` are the same Worker for tests, [docs/environments.md](docs/environments.md#the-gateway-of-development). `migrations/` has the tables of its database and `database.mjs` makes it ready in each deploy, [docs/hosting.md](docs/hosting.md#the-list-in-the-database) |
| `desk/`, `scripts/lib/desk.mjs` | A third Cloudflare Worker, with the page where a Thing gets a place in the shared store and the app gets its key once, and the page for the trips of a sensor that moves, [docs/desk.md](docs/desk.md). TypeScript, with its own lock file. `desk.mjs` starts wrangler for both sides with the names in `places.json`, and `page.mjs` makes the page. Its inner side is `gateway/src/desk.ts` |
| `scripts/lib/neutral.mjs` | What a public log or file may say about a fault of a Thing with no entry, so no text of its owner |
| `scripts/lib/listed.mjs`, `gateway/unlisted.json` | The Things of the desk in the public list, which have no entry and a neutral name, and those that a person took out, [docs/hosting.md](docs/hosting.md#the-public-list) |
| `scripts/host-thing.mjs`, `scripts/lib/hosting.mjs` | Add a Thing to that list and write the key of its board, and write down the yes of one that moves |
| `scripts/check-hosted.mjs`, `scripts/report-hosted.mjs`, `scripts/lib/hosted.mjs` | The daily check of the Things in the shared store, also with no entry, and its report to the gateway, [docs/hosting.md](docs/hosting.md#the-daily-report). Its inner side is `gateway/src/report.ts` and `github.ts` |
| `docs/checks.md`, `docs/output.md`, `docs/setup.md` | The limits of the checks and how a mark ends, the fields of `index.json`, and the setup of the repository. README has the short form |
| `test/`, `intake/test/`, `gateway/test/`, `desk/test/` | All tests, `npm test` |
| `gateway/local/`, `desk/local/` | The tests with the local D1 and the local runtime of wrangler, `npm run test:local` in `gateway/` and in `desk/` |

## Ecosystem

This repo is one part of OpenSensor. Read this before a change that crosses a repo boundary.

```mermaid
flowchart LR
  FW["opensensor-space-firmware<br/>boards write Parquet and STAC"] --> STORE[("object store<br/>one prefix per Thing")]
  APP["opensensor-space-mobile<br/>setup, sync, upload target"] --> FW
  SPEC["stac-opensensor<br/>the contract"] -.-> FW
  SPEC -.-> VAL
  SPEC -.-> REG
  STORE --> REG["opensensor-registry<br/>one file per Thing, daily Catalog and page"]
  FW -- "a Thing with no store" --> GATE["gateway Worker<br/>in opensensor-registry"]
  GATE --> STORE
  VAL["opensensor-validator<br/>checks a store"] --> REG
  APP -. "will open the guest page" .-> GUEST["guest page of the Worker<br/>in opensensor-registry"]
  GUEST -- "pull request" --> REG
  AUTH["sveltia-cms-auth<br/>sign in for the CMS form"] --> REG
  REG --> BROWSE["Portolan browser<br/>outside tool, explores the Catalog"]
  REG --> DASH["opensensor-space<br/>analysis and reports"]
```

| Repo | Role | Depends on |
| --- | --- | --- |
| `opensensor-space-firmware` | Boards write `thing=<uuid>/year=/month=/day=/data_HHMM` Parquet, a STAC File Item per file and one Collection per Thing | `stac-opensensor` |
| `opensensor-space-mobile` | Phone app, and a web app that only shows public readings and settings. The phone app sets up a Thing, syncs files, sets the upload target. The plan is that it also opens the guest page of the Worker | firmware wire contract, and then the link of the guest page |
| `stac-opensensor` | The spec, schemas and column list. Always use a pinned commit, the published schema pages can be older | none |
| `opensensor-registry` | `things/<uuid>.yaml` entries, the entry check, the daily build of the Catalog and page, the Sveltia form under `admin/`, the Worker with the guest page under `intake/`, the Worker for uploads of Things without a store under `gateway/` | spec, validator, sign in worker |
| `opensensor-validator` | Checks STAC documents, links and Parquet footers of a store. Rules have the prefix `OST-` | spec |
| `sveltia-cms-auth` | Cloudflare Worker for GitHub sign in from the CMS form | none |
| `opensensor-space` | Public site for analysis, reports and blog posts | registry output |

Rules that hold in every repo.

- Providers are GitHub, the Cloudflare free tier and the object store. Add no other service.
- One scheduled run a day on GitHub runners.
- The spec is the contract. A change that another repo can observe starts there.
- No backward compatibility yet. Change a contract in all its consumers together.
- Each part has one job. The app is for setup, collecting and quick insights, the registry for the list and the checks, the Portolan browser for exploring, and `opensensor-space` for analysis.
- Text for people is in English and Egyptian Arabic, right to left and in the Cairo font, and more languages can be added. The CoreS3 screen stays in English. Machine output, logs and docs for developers stay in English. The plan is `opensensor-registry` issue 27.
- No secret values, no real email addresses and no detail about a weakness of a live service in any repo, issue or pull request.
- Every change is a branch and a pull request. The owner's open tasks are in `opensensor-space-firmware` issue 333.
- No long dashes, colons or semicolons in prose. Plain words.

## Rules

- An entry holds a pointer, a contact or `guest: true`, and notes. Never store a title, a place or
  another copy of what the Collection says.
- A test Thing has no entry. Its place marks it, by `addressError` and `storeError` in `scripts/lib/places.mjs`, and the build leaves such an entry out of every file.
  That is a rule of this network and not of the spec, so it stays here. No script lists or writes the archive, and each address goes through `addressOf`, which refuses it.
  In our account it takes only the folders of production, those of development with `--development`, and the root of production for the copy of the network Catalog.
- Never write a second version of a check that stac-opensensor or opensensor-validator
  has. Import it from the pinned checkout. Never use the schemas published on github.io.
- `validate.yml` uses `pull_request` and runs the scripts of the base branch. GitHub takes
  the workflow file itself from the pull request, so only the review of a code owner
  protects what is outside `things/`. Keep `.github/CODEOWNERS` covering all of it. Never
  run a file of the pull request, never put its text or file names in a shell
  line, and never use `pull_request_target`.
- Text from a store or an entry is hostile. Print it with `say` and put it in HTML
  with `escapeHtml`. A value of a Collection reaches the output only through `factsOf`,
  since its owner can change it at any time and no schema is a limit on size. The cell of a File Item
  reaches it only through `withCell`, and only when `placeOf` says that the run knows where the Thing is.
- No text of a network page stands in the code. It comes from `readLanguages`, goes through
  `escapeHtml` and only then gets our own elements at its placeholders. A text that is missing in a
  language is in English and marked with `lang` and `dir`. `index.json`, the Catalog and its two
  guides stay in English.
- Text can run in any direction. On a page put text from a store in `<bdi>`, and ids, cells
  and dates in `<bdi dir="ltr">`. Name no left or right side in a style, use the logical
  properties such as `margin-inline-start`. Tests check it.
- One Thing must never stop or hold up the build. What fails on a document marks that
  Thing. A check that computes on a document belongs in `document.mjs`, which runs in a
  thread with a time limit, after the limit on the number of values.
- A check that makes a buffer from a document needs a bound of its own, since the memory
  limit of the thread for `document.mjs` does not count buffers.
- A job that can sign in to the store or to Pages installs no package and reads no document
  of a Thing. `build` does that and hands files over. Tests check it. What it hands over
  counts as hostile.
- Write no statement about the present state or a weak point of a live service. Say
  what is required.
- Pin each action to a full commit with a version comment. Keep `permissions: {}`
  at the top, `persist-credentials: false`, and no cache in a job with
  credentials.
- `daily.yml` is the only scheduled workflow, once a day. It also runs when `things/`
  changes on main. Do not add another schedule. Its jobs `build`, `store` and `deploy` are in `publish.yml`, so that one limit holds for the three together. Never put it on each of them. Tests check it.
- Add no new outside service. [README](README.md#services-this-needs) lists the ones in use. The network pages
  load nothing from another host and only link to the Portolan browser.
- `dev.yml` starts by hand only and may run from any branch, so it never names a place, an account or an environment of production, publishes no page, and takes each name from `places.json`
  through `scripts/dev-place.mjs`. Its job that signs in follows the rules of the one in `publish.yml`. Tests check it.
  Its environment `catalog-dev` has the owner as a required reviewer, since the account behind it reaches the archive.
- No workflow deletes an entry or pushes to main. A change of an entry is always a
  pull request a person merges.
- The Worker asks for no name and no email address, has no database and keeps nothing about a person. A dump of data or
  a key file never lies in a repository folder.
- The Worker signs in to GitHub and fetches a submitted address, in `github.ts` and `store.ts`. The rate limit, the origin,
  the shape and Turnstile come before both, the installation token
  is for this repository with Contents and Pull requests only, no key, token or fetched text reaches an answer or a log,
  and no call may delete anything, change a file or move a branch. Each attempt makes a new branch `guest/add-<uuid>-<number>`,
  so a pull request always shows what its own request checked. Tests check it. The page keeps the public removal address.
- The Worker in `gateway/` is apart from the one in `intake/`, and neither ever gets a secret of the other. It has no package at run
  time and one call that writes to the store, a PUT. It never reads, lists or deletes there. Tests check it.
- The database of the gateway holds UUIDs, versions and what the Worker needs for them, and never a key, a name, an address or anything else about a person. The SHA-256 of a yes, its time and that of a yes for moving may stand there, which name nobody. Only the Worker in `gateway/` is bound to it, and only `list.ts`, `desk.ts` and `report.ts` ask it, all by `ask`.
  `hosted.json` comes first, and a Thing in it never touches the database. No answer, a late one and a wrong one are 503. Each side has its own, with the name of its Worker and its host name inside. Tests check it.
- A Thing of the database is new, full, on hold or ended, [docs/hosting.md](docs/hosting.md#the-four-states). Hold and an allowance that is used up are 503 and 429, so the board waits. Only an end is 403. An allowance is asked last, so only a good file counts,
  and the count of a new Thing and its limit are one question. That limit never ends between a data file and its File Item, by `pair` in the line, and lets in one file more at most. The same question has a limit on the changes of a day, `NEW_DAY`, and above it nothing is written. For a file of a board the Worker writes nothing but counts and `pair`. A Thing in `hosted.json` has none of it. Tests check it.
  A Worker from before the states reads none, so never go back to one once a Thing has a state.
- Only the Worker in `gateway/` reads the master secret, and it makes each key. The desk has no secret but that of its Turnstile widget and no database. It reaches the gateway by the export `Desk`, which has no public address. Tests check it.
- Each desk looks at the lists and the stores of both sides before it gives a key, by `deskConfig` in `scripts/lib/desk.mjs`, and one that does not answer means no key. Never take one away to make an answer more likely. Tests check it.
- A key that the desk gives goes into one answer with `no-store` and never into a log, an address, an error text, a count or the page. The conditions for a key and the change of the line are one question, and the same change ends the pass. A line is changed and never replaced. Tests check it.
- The desk never says if a UUID is known. The page answers the same for each one, `/v1/key` has one refusal for all reasons and asks the same questions each time, and the gateway says `InvalidAccessKeyId` for a Thing of the database until the signature is right. Tests check it.
- The switch of the desk and its number of places a day are fields of the database, off and 25 in a new one, and no deploy moves them. Only the owner opens it, and the command for production refuses while a form in `.github/ISSUE_TEMPLATE/` asks for a UUID, when the checkout is not main, or when the database lacks a line of what stays ended.
- A maintainer holds, frees and ends a Thing of the database by `desk:hold`, `desk:free` and `desk:end` only, makes a new one full by `desk:full`, and writes its yes for moving down or ends it by `desk:moving` and `desk:moving-end`. They refuse one in the list of their own side, where a state does nothing. The list of the other side only adds to the words, since a place that is there has to end at once. They never make a line. A UUID with no place is an error that says that no board was stopped. Each answer names the host and the side, and a lost one says that the change is not known. Tests check it.
- A Thing with no entry is in the public list by its folder in the shared store, never by a question to the gateway. `shownOf` in `scripts/lib/listed.mjs` is the one place that decides what is shown of it. **No text of its owner reaches a file of the network**, not
  in an error either, until an entry is merged. One that ever had an entry, a line in `hosted.json` or a place in `unlisted.json` is never added, and when that cannot be read none is shown. They come after the entries with the time that is left, and no fault of them
  stops the build. Those in the last index come before those in no list yet, and the rows of each are read. A listing with none of our own Things counts as none, by `isListing`. The checkout of `build` needs the full past for it. Tests check it.
- A Thing leaves the list for deleted data only when `isDeleted` in `scripts/lib/listed.mjs` says so, from a whole listing of its folder that agrees with the one of the store and with a direct read. A fault, a late answer and one that lacks a part take none off,
  [docs/hosting.md](docs/hosting.md#when-the-data-is-deleted). Tests check it.
- In the shared store the 30 days end only for a Thing whose board sent a file in the last two days, by `stays` of `deskThings` in `scripts/build.mjs`, [docs/output.md](docs/output.md#the-30-days). It keeps its real status and errors and is never good by it. Nothing public says that a place has ended, so never read more out of it than that no file comes. Ask the store by prefix and never with `StartAfter`, which not each store obeys. Tests check it.
- The last `index.json` is the only memory of the list. Only a 404 in each try means that there is none. After any other fault `loadHistory` throws `HistoryUnread` before a Thing is read or a file is written,
  and nothing of that run is published, by [docs/output.md](docs/output.md#the-30-days). So no step after the build and no job that publishes may run when the build failed.
  Only a person who starts `daily.yml` by hand can let one run go on, by `without_last_index`. Never set it for the schedule or a merge, and an index that can be read is used all the same. Tests check it.
- The build checks the shared store before the same run writes its Catalogs. What these lack then goes into `catalogs_late` and is a warning only when the last index has the same, by `lateOf` in `scripts/lib/history.mjs`. A store of another owner has the warning at once. Tests check it.
- The root `catalog.json` and `README.md` of the shared store have `neutralTitle` for each Thing with no merged entry, by `scripts/lib/root-names.mjs`, whoever starts the script. The planner of the spec makes both, so never edit its output as text. With each Thing accepted the plan is the one of the spec byte for byte. Tests check it.
- The daily report proves who it is with the token that GitHub signs for the run, never with a secret. The gateway checks all of `claimsOf` before it asks GitHub or the database for anything. A token counts once, and the time of a report only rises. The report makes a new Thing full and counts days with faults, and **never holds, frees or ends one**. Its path has a limit and a memory of its own, and nothing of it runs for an upload. The run never asks the gateway for its list, and the answer is the same for each UUID. Tests check it.
- `folderOf` in `scripts/lib/store.mjs` is the only place that reads the member `thing` of a report of the validator. A Thing is never good while a word is missing there, and a gap changes nothing. Tests check it.
- The jobs `hosted` and `report` are apart from the others, and nothing waits for them but `report` for `hosted`. One run has a limit on its Things and its time in `LIMITS` of `scripts/lib/hosted.mjs`, and those that waited longest come first, a new one after all that had a turn. `report` may ask for a token, so it follows the rules of a job that signs in.
- The link of the app has no UUID, only a SHA-256 over it and the receipt and its last four characters. What is kept of a yes is one SHA-256 over both, so the page never shows another Thing than the one that gets the key. The app part is in [docs/desk.md](docs/desk.md#what-the-app-does). Tests check the example there.
- Each deploy of a gateway writes `ended` for what `hosted.json` ever had, and makes an ended line for each other Thing that ever had an entry and has no line, [docs/hosting.md](docs/hosting.md#what-stays-ended). **It never ends a place in use because of an entry.** It names such a place and stops, and a person ends or holds it. An entry is read by `parseEntry` and compared by `isPlaceOf`, never by a pattern on its text. `usedThings` in `scripts/lib/used.mjs` reads the past, so never move or rename these files without a change there. Tests check it.
- The entry file of a Worker exports handlers and functions only, or the runtime does not start. Put a constant in another file.
- A file in `gateway/migrations/` never changes once it is on main, and a new one only adds, or makes a trigger again under its name. The Worker of before must work with the tables of after, since the tables come first in a deploy.
- In `gateway/` nothing of a request goes on before its signature, name, size, SHA-256 and content are checked, in the order of
  [docs/hosting.md](docs/hosting.md#what-the-worker-checks). The path is signed, compared and written as one text and never decoded or tidied.
  A new name needs a pattern of its own in `files.ts`, and no name of `HOST_FILE` may match one.
- A fault that is not the board's own is 503 there, never 401, 403 or 404, since a board stops on those. No key, token, UUID or fetched text goes into its log, and
  no secret or text of source.coop into an answer. `SETTINGS_CHECK` finds a wrong secret or setting before any other check.
- `ObjectNotAccepted` with 400 is final, since a board passes over the file and does not offer it again by itself. The spec has it in "Refused files". `passedOver` in `files.ts` names the faults, which are
  the date, the mobility, the size and a footer of a data file that is damaged or of another Thing, and the size alone of a File Item. A Collection, a guide and a probe never get it, nor does a fault of a key, a license, an address,
  the number of requests or a transfer. Tests check it.
  A file that is refused for its date or size is read first, up to `DROPPED_BYTES`, since a board reads no answer before it has sent all. That limit stays above the largest file of the firmware.
- A moving file goes in only when the owner said yes and its window starts at or after the time in `gateway/moving.json` of the same side. That time is the start of a quarter of an hour, so no
  window is partly before it. A line that cannot be read is a 503 and never a refusal. A data file that does not say if the Thing moves is refused. That file holds UUIDs and times and
  never who asked or how. It is written by `scripts/host-thing.mjs --moving` only, a time is always later than each one before and never earlier than the commit that brings it to main, and each Thing in it is in the list of keys of its side.
  `movingError` marks a Thing in `hosted.json` that moves with no line, and never one of the desk, which is in the public list also when it moves. The notice in the form and in [docs/hosting.md](docs/hosting.md#a-sensor-that-moves) says the risks and never promises that a home is hidden.
  [Which names become public](docs/hosting.md#which-names-become-public) names every place where a name can stand next to the UUID. Keep it complete, and never send a person who asked by mail to a public form or to an entry with a contact.
- All files of a Thing with a yes for moving wait, by `waitsUntil` in `files.ts`, [docs/hosting.md](docs/hosting.md#files-that-come-too-early). It looks at the name and the time of the yes before the body, so it is never earlier for a later file, and the firmware builds on that. `MOVING_WAIT` turns it on, in development always and in production only by the word of the owner. A value that is not `on` is a 503. Tests check it.
- The yes of a Thing of the database is in its line, by `moves`, and never in `moving.json`, and that of a Thing in `hosted.json` never in the database. `waits` comes with the first yes and stays for good, and it counts whatever `MOVING_WAIT` says.
  A yes begins with the next quarter of an hour by the clock of the database. A file that has to wait sets `tried` once, and when that fails the answer is 503. The commands `desk:moving`, `desk:moving-end` and `desk:moving-back` are the only ones of a maintainer that ask for these fields, so the others work with a database from before. Tests check it.
  **Nothing takes a wait away.** A new key of such a Thing is a change of its line, by `rekeyPlace` in `scripts/host-thing.mjs`, and a deploy stops at a line in `hosted.json` for a Thing with a wait, by `keepWaits`. `moved` is written only after the store has a data file of a trip, and then its File Item goes in whatever the yes says. Each of these is a change in the database, so one Thing has `TRIPS` of them in a day, by a limit inside that one question. Above it nothing is written. Tests check it.
  A new key for a Thing that had ended ends its yes and leaves its wait, and for production it needs `main` as it is on GitHub. Tests check it.
- The desk has a second page for trips, with its own notice, number, path and kind of yes, [docs/desk.md](docs/desk.md#a-sensor-that-moves). **A yes for a fixed sensor never counts as one for trips**, and a key that comes by it ends one for trips and leaves the wait. Each page has its own action for Turnstile. Its path on the inner side is its own too, so a gateway from before takes no such yes.
  The answer of `/v1/key` always says for which place the key is, by `for`, `fixed` or `trips`. It comes from the same question that makes the key and never from a second one. Tests check it.
  `/v1/moving` gives a time and never a key, only to the phone whose yes stands in the line, and the same time while that yes runs. After a key from a maintainer, which is `tried` with no `tried_at`, it gives none to anybody. The app can never end a yes. Each change of `moves` takes the pass of that phone away, by a trigger. Tests check it.
  Its switch `is_trips_open` is off in a new database, and only development has a command for it and the page itself, by `WITH_TRIPS` in `desk/desk.mjs`, until [what comes first](docs/desk.md#before-production) is done and the owner says so. `tried` counts for `TRIED` in `desk.ts` and never longer, by `tried_at`, but for good when a maintainer made the key. Tests check it.
- `desk:pause` lets each Thing of the database wait and closes the desk, and is the first step after the database went back in time. Only during it `desk:moving-back` writes the two times of a yes as they were written down before. Nothing else names a time for a yes. A deploy, `desk:open`, a new key and the answer to the daily report say that a pause is on, and never for which Thing. Tests check it.
- The day of a file may be one day ahead and `updated` of a Collection two, since it is the end of the last file. `files.ts` and `plan-guard.mjs` have the same limits.
- Source Cooperative hosts the files of the shared store. Walkthru.Earth runs that place and the upload service, gives the keys and does removals. Never write that Walkthru.Earth hosts files. Tests check it.
- The sizes in `files.ts` are what a board can write, and a data file above them is refused for good, so follow the firmware. `MAX_FILES` and `MAX_STORED` in `plan-guard.mjs` are the limit of one Thing in a shared store.
- A file must never cost the other Things their session at source.coop. Only 401, 403 and a 400 with exactly the code `ExpiredToken` end it, and a forced sign in waits 10 seconds. Any other 400 is the fault of one file.
- `readDevSettings` in `scripts/lib/hosting.mjs` is the one check that keeps the commands for development away from the Worker and the host of production. Each of them goes through it, nothing of production does, and
  the name in `gateway/package.json` is never the one of a Worker. Tests check it.
- The gateway of development has the code of production and its own name, host, secrets and list. `dev.mjs` makes its settings from `places.json` and names them in each command, so nothing about it goes into
  `wrangler.toml`. It writes only into the folders of development, never into the archive, and no Thing is in both lists. Tests check it.
- `gateway/hosted.json` is written by `scripts/host-thing.mjs` only. A version is always above each one the Thing had before, and `ready.mjs` and CI compare it
  with the past. One with a wrong year is refused only while its line is there, so a deploy that ends a key always has a way through. The text a key is made from never changes. `HOSTNAME` in its `wrangler.toml` never changes, since boards
  would send all files again. `UPSTREAM`, `BUCKET` and `PREFIX` are the store in `CATALOG_STORE_URL`.
- A master secret or a key of a board never lies in a repository folder and is never printed.
- The shared store is `dev/`. The root of the product above it holds a copy of the network Catalog. It comes from the output of `build.mjs` and never from a second build, and
  `canonical` names the one of the registry. Only `catalog.json`, `README.md` and `AGENTS.md` are written there, and nothing in a folder. An empty
  build, a site with no last index or a file of somebody else stops the plan of the copy, not the run.
  Everything of the copy runs after the Catalogs of the store in both jobs, so no fault of it holds them or the page up. Its texts have whole addresses only.
- `thumbnail.png` is the one file the host writes in the folder of a Thing beside the documents of its board. `scripts/previews.mjs` draws it with the code of the pinned spec, and only
  `--previews` of `store-upload.mjs` takes its name. Text of a store reaches it only as a cell in the `bbox` of the Collection. Its steps come last in both jobs and never end one. Tests check it.
- In a shared store one owner must not hold up the others. What a Collection or a folder can do to the whole plan of `store-catalog.mjs` belongs in `plan-guard.mjs`,
  with a test. The log of that plan is public, so with `--minutes` no text of a document is in a note, and the guard keeps back each Collection whose text the planner of the spec would print. Tests check it.
- An entry with `guest: true` has no contact. The bot or a maintainer adds it, and only a maintainer changes or removes it.
  The bot can do nothing else.
- The rules in `intake/src/rules.ts` follow `schema/entry.schema.json`, and tests compare them with it and with
  `intake/public/guest.js`.
- The page for guests changes its language in place. A text of a language file reaches the page as a text node only,
  and the choice is not stored.
- An email address may stand only in `contact` of an entry. The one exception is the public address of Walkthru.Earth, on the page and in the guide for guests and for a Thing that moves. Never print a contact on
  a page or in `index.json`. Tests use example.org. No keys and no signed URLs.
- Plain short English with no long dashes. Say what was tested and what was not.

## Where a deeper check goes

`readThing` in `scripts/lib/collection.mjs`, which `checkThing` calls, has the one marked
place. It calls `checkStore` of `scripts/lib/store.mjs`, which runs opensensor-validator
on the File Items and Parquet files of a store. The pull request check and the daily build
both use it.

- A new rule belongs in opensensor-validator. Then move its pin in `spec.json`.
- `POLICY` in `scripts/lib/store.mjs` is the one table that changes what a rule does to a
  Thing. [README](README.md#the-check-of-the-store) has the same table for owners, and a test compares them.
- The validator runs in a process of its own for each Thing, with limits on time, memory
  and output. Keep it so, since it reads hostile files.
- That process has an empty working folder of its own, and the pinned checkouts are read only
  for it by convention.
- A run that meets an upload marks nobody. The validator decides by the time of the upload how long the rest can still come, and no second version of that belongs here. `onItsWay` in `scripts/lib/store.mjs` names such a file, and `checkThings` looks at all of those again after one wait in common, for the build and for the daily report. An error is final, and a data file that stays alone is one. Tests check it.
- A Thing is marked only for what its board wrote. `writerOf` tells that by the path of a
  finding. A fault on our side is a warning, never a mark.

## Later work

Not built, on purpose.

- The workflow that holds or ends a Thing from a phone, a hold by the daily run, and the button in the app. The step from new to full must never need a Collection, [docs/hosting.md](docs/hosting.md#how-a-new-thing-becomes-full).
- Group the children in sub Catalogs at 20 Things or more, as PORTO-CORE-078 of the
  Portolan specification asks. A moving Thing has no cell and no Collection names a
  country, so the grouping needs a decision first.
- The map preview of a Thing that moves. It needs the cells of each File Item, and no run reads them all.
- List the shared store by month. The listings of `store-catalog.mjs` have 30 minutes, about 25 years of data of all Things together.
- Remove `tools/upload_catalog.*` and its test from opensensor-space-firmware. The test is here now, `test/store-catalog.test.mjs`.
- An issue that mentions the contact after some failed days. It needs `issues: write`.
- A proof file beside `collection.json` that names the GitHub user.
- A versioned schema for `index.json`, and an index as Parquet.
- rashid in CI. It needs Python and does not follow the links to other stores.
