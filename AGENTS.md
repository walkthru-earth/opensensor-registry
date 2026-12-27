# Agent map for opensensor-registry

One YAML file per Thing points at its STAC Collection. CI checks the entries and
builds a network Catalog. Read [README.md](README.md) first.

| Path | What |
| --- | --- |
| `things/<uuid>.yaml` | The entries |
| `schema/entry.schema.json` | The fields of an entry. `admin/config.yml` and `admin/guest.yml` repeat the patterns, so change all |
| `spec.json` | The only place that pins stac-opensensor, opensensor-validator and the STAC schemas |
| `schema/vendor/` | Unchanged copies of the STAC schemas, by host and path. Never edit one |
| `.github/workflows/` | `validate` for pull requests, `test` on push, `daily` for all the rest |
| `scripts/validate.mjs`, `scripts/build.mjs` | The two commands |
| `scripts/lib/` | `entry` reads files, `fetch` reads URLs, `collection` checks a Thing, `document` has the checks that run in a thread with a time limit, `facts` takes the shown values out of it, `network` makes the output with one page for each language, `languages` reads and checks the language files, `store` runs the validator and has the table of what its rules do here, `spec` loads the pins, `text` escapes, `history` carries the last index over, `ownership` says who may change an entry, `admin` checks the copy of the form |
| `scripts/store-catalog.mjs`, `scripts/store-upload.mjs` | Plan and upload the root, year and month Catalogs of one store, [docs/store-catalogs.md](docs/store-catalogs.md) |
| `admin/` | The Sveltia CMS form, [docs/cms.md](docs/cms.md). The `guest` files are the form without an account |
| `brand/` | The logo, icons and fonts of the pages and the form, [docs/brand.md](docs/brand.md). `intake/public/` has copies, so change both |
| `intake/public/lang/` | The texts of the network page, the intake form and the page for guests, one file for each language, read by `scripts/lib/languages.mjs`, [docs/languages.md](docs/languages.md) |
| `intake/` | The Cloudflare Worker with the form for people who do not use GitHub, [docs/intake.md](docs/intake.md), and the page that opens a pull request for a guest at once, [docs/guest.md](docs/guest.md). TypeScript, with its own lock file |
| `scripts/intake.mjs`, `scripts/lib/intake.mjs`, `scripts/lib/intake-check.mjs`, `scripts/lib/entry-reader.mjs` | The intake jobs in `daily.yml` |
| `test/`, `intake/test/` | All tests, `npm test` |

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
  VAL["opensensor-validator<br/>checks a store"] --> REG
  APP -. "registration form" .-> INTAKE["intake Worker<br/>in opensensor-registry"]
  INTAKE --> REG
  AUTH["sveltia-cms-auth<br/>sign in for the CMS form"] --> REG
  REG --> BROWSE["Portolan browser<br/>outside tool, explores the Catalog"]
  REG --> DASH["opensensor-space<br/>analysis and reports"]
```

| Repo | Role | Depends on |
| --- | --- | --- |
| `opensensor-space-firmware` | Boards write `thing=<uuid>/year=/month=/day=/data_HHMM` Parquet, a STAC File Item per file and one Collection per Thing | `stac-opensensor` |
| `opensensor-space-mobile` | Phone app, and a web app that only shows public readings and settings. The phone app sets up a Thing, syncs files, sets the upload target, opens the registration form | firmware wire contract, intake API |
| `stac-opensensor` | The spec, schemas and column list. Always use a pinned commit, the published schema pages can be older | none |
| `opensensor-registry` | `things/<uuid>.yaml` entries, the entry check, the daily build of the Catalog and page, the Sveltia form under `admin/`, the no-account intake under `intake/` | spec, validator, sign in worker |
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

- An entry holds a pointer, a contact and notes. Never store a title, a place or
  another copy of what the Collection says.
- Never write a second version of a check that stac-opensensor or opensensor-validator
  has. Import it from the pinned checkout. Never use the schemas published on github.io.
- `validate.yml` uses `pull_request` and runs the scripts of the base branch. GitHub takes
  the workflow file itself from the pull request, so only the review of a code owner
  protects what is outside `things/`. Keep `.github/CODEOWNERS` covering all of it. Never
  run a file of the pull request, never put its text or file names in a shell
  line, and never use `pull_request_target`.
- Text from a store or an entry is hostile. Print it with `say` and put it in HTML
  with `escapeHtml`. A value of a Collection reaches the output only through `factsOf`,
  since its owner can change it at any time and no schema is a limit on size.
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
- A job that can sign in to the store, to Pages, to the intake Worker or as the App
  installs no package and reads no document of a Thing. `build` and `intake-check` do
  that and hand files over. Tests check it. What they hand over counts as hostile.
  The jobs `intake-read` and `intake-publish` may parse rows of our own Worker with
  `JSON.parse` only, and each value is checked against a strict pattern before use.
- Write no statement about the present state or a weak point of a live service. Say
  what is required.
- Pin each action to a full commit with a version comment. Keep `permissions: {}`
  at the top, `persist-credentials: false`, and no cache in a job with
  credentials.
- `daily.yml` is the only scheduled workflow, once a day. It also runs when `things/`
  changes on main. Do not add another schedule.
- Add no new outside service. README lists the ones in use. The network pages
  load nothing from another host and only link to the Portolan browser.
- No workflow deletes an entry or pushes to main. A change of an entry is always a
  pull request a person merges.
- The email address of an intake registration is private. It stays in D1. Never add it
  to an answer of the Worker, an artifact, a pull request or a log line, and never let an
  answer depend on it. Notes stay out of artifacts too. A backup or a key file never lies
  in a repository folder.
- What the intake tells an owner follows what is on main. Only the daily job ends a row,
  and it opens a removal only for an entry with the Collection address a pull request of the
  same row put on main. Nothing that `intake-check` hands over may decide a removal, a state
  of a listed row or the deletion of its contact. `intake-publish` reads each entry itself with
  `scripts/lib/entry-reader.mjs`, which only reads and is no second copy of the entry check.
  A form it does not know makes the row wait.
- A state that can turn back never deletes the contact. It goes only when the owner asks for
  removal, when the Thing is refused or when the row ends.
- In the intake Worker only the way for guests, `guest.ts`, `github.ts` and `store.ts`, signs in to GitHub and fetches a
  submitted address. The older form does neither. For guests Turnstile comes before both, the installation token
  is for this repository with Contents and Pull requests only, no key, token or fetched text reaches an answer or a log,
  and no call may delete anything, change a file or move a branch. Each attempt makes a new branch `guest/add-<uuid>-<number>`,
  so a pull request always shows what its own request checked. Tests check it. The page keeps the public removal address.
- An entry with `guest: true` has no contact. The bot or a maintainer adds it, and only a maintainer changes or removes it.
- The rules in `intake/src/rules.ts` and `intake/src/check.ts` follow `schema/entry.schema.json`, and tests compare
  them and `intake/registration.schema.json`. A consent text is in one file of
  `intake/public/lang/`, and the English one in `intake/public/index.html` too. Each language has a version of its own,
  and a changed text needs a new one. The owner approves it, or the manager agent the owner gave
  this to, see [docs/languages.md](docs/languages.md#the-consent-text). Only then the version and its SHA-256 go in
  `intake/src/consent.ts`, the one list. The Worker accepts each version in that list and stores
  the one that was sent. The schema names the same versions.
- The form changes its language in place and sends the version of the consent text on screen. A text of a
  language file reaches the page as a text node only, and the choice is not stored.
- For this flow say "register a Thing". Never say account or sign up, both app stores
  treat that in a special way.
- An email address may stand only in `contact` of an entry. Never print a contact on
  a page or in `index.json`. Tests use example.org. No keys and no signed URLs.
- Plain short English with no long dashes. Say what was tested and what was not.

## Where a deeper check goes

`readThing` in `scripts/lib/collection.mjs`, which `checkThing` calls, has the one marked
place. It calls `checkStore` of `scripts/lib/store.mjs`, which runs opensensor-validator
on the File Items and Parquet files of a store. The pull request check and the daily build
both use it.

- A new rule belongs in opensensor-validator. Then move its pin in `spec.json`.
- `POLICY` in `scripts/lib/store.mjs` is the one table that changes what a rule does to a
  Thing. README has the same table for owners.
- The validator runs in a process of its own for each Thing, with limits on time, memory
  and output. Keep it so, since it reads hostile files.
- That process has an empty working folder of its own, and the pinned checkouts are read only
  for it by convention.
- A Thing is marked only for what its board wrote. `writerOf` tells that by the path of a
  finding. A fault on our side is a warning, never a mark.

## Later work

Not built, on purpose.

- Group the children in sub Catalogs at 20 Things or more, as PORTO-CORE-078 of the
  Portolan specification asks. A moving Thing has no cell and no Collection names a
  country, so the grouping needs a decision first.
- Remove `tools/upload_catalog.*` from opensensor-space-firmware and move its test here,
  now that the daily workflow has written to the real store, tested on 2026-12-26.
- An issue that mentions the contact after some failed days. It needs `issues: write`.
- A proof file beside `collection.json` that names the GitHub user.
- A versioned schema for `index.json`, and an index as Parquet.
- rashid in CI. It needs Python and does not follow the links to other stores.
