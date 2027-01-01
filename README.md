# OpenSensor registry

An [OpenSensor](https://github.com/walkthru-earth/opensensor-space-firmware)
Thing is a sensor board that uploads its data to an object store. An owner uses a store of their own, or gets a place in a
[shared one](docs/hosting.md).
This registry makes the Things of different owners discoverable as one network.
Each owner adds one small file that points at their Thing, and the registry
checks it and builds one STAC Catalog that links them all.

The data stays in that store. Nothing is copied into this repository.

| What | Where |
| --- | --- |
| The network page, with the state of each Thing | <https://registry.opensensor.space>, and in [Egyptian Arabic](https://registry.opensensor.space/ar-EG/) |
| The form to add a Thing | <https://registry.opensensor.space/admin/> |
| The Catalog for programs | <https://registry.opensensor.space/catalog.json> |
| A copy of that Catalog as plain files at Source Cooperative | <https://source.coop/walkthru-earth/opensensor-space>, see [docs/network-copy.md](docs/network-copy.md) |
| Every registered Thing with its place, dates and errors | <https://registry.opensensor.space/index.json> |
| The entries | [things/](things) |
| The data | In the store of each Thing. The Collection of the Thing leads to it |

## How the parts fit together

| Part | Its job |
| --- | --- |
| [The app](https://github.com/walkthru-earth/opensensor-space-mobile) | The phone app sets up a Thing, collects its data and gives quick insights. The [web app](https://app.opensensor.space) only shows public readings and settings |
| This registry | The list of Things, their checks and the way to add one |
| [Portolan browser](https://browser.portolan-sdi.org/#/external/registry.opensensor.space/catalog.json) | Exploring the Catalog. It is an outside tool, and the network page links to it |
| [opensensor.space](https://opensensor.space) | The place for analysis, reports and blog posts |

[AGENTS.md](AGENTS.md#ecosystem) has a drawing of all repositories and what each one depends on.

## Add a Thing

You need a Thing whose `collection.json` anyone can read over https. With no store of your own, ask for a place first, see
[docs/hosting.md](docs/hosting.md). There are three ways, and each
one ends in a pull request that adds one file.

1. **The form, with a GitHub account.** Open the [form](https://registry.opensensor.space/admin/), sign in and
   accept the copy of this repository it asks to make. Fill in the form, save, then choose **Send for Review**.
   That opens the pull request from your account, see [docs/cms.md](docs/cms.md#add-a-thing-for-contributors).
2. **The form, without an account.** On the same page choose **Continue without an account**. It asks for
   no contact. Fill in the form and choose **Save**. The next page has the **Send** button, and then a bot
   opens the pull request, see [docs/guest.md](docs/guest.md).
3. **By hand.** Open a pull request that adds `things/<thing-uuid>.yaml`. The UUID is the `id` in the
   `collection.json`, in lower case.

   ```yaml
   collection: https://data.example.org/net/thing=3f2b9c1e-6a7d-4e58-9b1c-2d4f6a8e0c13/collection.json
   contact: your-github-username   # or an email address
   notes: Optional short text for the reviewers
   ```

| Field | Required | Meaning |
| --- | --- | --- |
| `collection` | Yes | The https address of the `collection.json`. It ends in `thing=<uuid>/collection.json` and has no `@`, `?` or `#`, so a signed URL cannot slip in |
| `contact` | Yes, or `guest` | The person who answers for the entry, as a GitHub username without `@` or an email address. **It is public**, here and in the git history |
| `guest` | Instead of `contact` | Always `true`. No contact was given. The bot writes it for a person without a GitHub account |
| `notes` | No | At most 280 characters, no email address |

An entry only points. The title, the place, the columns and the dates are read
from the Collection at each build, so a renamed site or a moved Thing never leaves
an old copy here. [schema/entry.schema.json](schema/entry.schema.json) defines the
fields.

The contact stays in the entry file only. The network pages and `index.json` do not
show it, so an email address is not handed to address collectors there. The entry
file itself can still be read by anyone.

**What happens next.** The check `Entries` runs on the pull request, see
[below](#what-the-check-looks-at). For a pull request from a fork a maintainer may have to start it. Then a maintainer
looks at the entry and merges it. The merge starts a build, and the Thing is on the network page when
that is done. To change an entry or take it out, see [CONTRIBUTING.md](CONTRIBUTING.md#a-thing).

## Who may change an entry

The check compares the author of a pull request with the contact.

| Change | Allowed for |
| --- | --- |
| Add an entry with a GitHub username | That user |
| Add an entry with an email address | Anyone. A maintainer asks when in doubt |
| Change or remove an entry with a GitHub username | The contact on `main` |
| Change or remove an entry with an email address | Maintainers |
| Add an entry with `guest` | The bot of this registry |
| Change or remove an entry with `guest`, or take the contact out of an entry | Maintainers |
| Any of these | Maintainers, the owner and members of the organization as GitHub reports them in `author_association` |

The bot opens the pull requests for people without a GitHub account. It can add an entry with `guest` and nothing
else. [docs/setup.md](docs/setup.md#the-bot-of-this-registry) says how it is named.

The check looks at who **opened** a pull request and not at who pushed to it. So what protects these rules is
the review of every merge and the protection of `main`.

## What the check looks at

A pull request is checked only for the entries it changes.

1. The file name is a UUID in lower case, the file has at most 4096 bytes, and the fields follow the schema.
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
   `item` links stay in that folder. In our own account at source.coop it must be a place of
   production, since [a test has no entry](docs/environments.md#what-marks-a-test). A hosted Thing
   that moves needs [the yes of its owner](docs/hosting.md#a-sensor-that-moves).
8. The author may make the change, as above. If not, the Collection is not read. A pull request that
   changes a file outside `things/` fails unless its author is a maintainer.
9. Its store follows the profile, see [below](#the-check-of-the-store). This runs only when
   the entry passes steps 1 to 7 and its author may change it. It reads the newest 200 data files
   of the newest three months only, and a redirect to another host is refused there.

When the address is not in the store the Collection names, the check prints a note
and a reviewer looks at it. It can be a custom domain or a copy.

Steps 4 and 5 run the scripts of stac-opensensor and its locked
stac-node-validator, at the commit in [spec.json](spec.json). Only the schemas of that
commit and the copies in `schema/vendor/` are used, never one from the web, so the
result does not change until the pin does.

### The check of the store

Step 9 runs [opensensor-validator](https://github.com/walkthru-earth/opensensor-validator)
at the commit in [spec.json](spec.json). A Thing is marked only for what its board wrote. A missing thumbnail,
a Catalog that is behind and a limit of ours are at most a warning.

| Result | Meaning |
| --- | --- |
| `valid` | All is good, or there are only warnings |
| `invalid` | A rule is broken, in the entry, the Collection or the store |
| `unreachable` | The store gave no good answer |
| `unread` | The run had no time to read the Collection. This is no fault of the Thing |
| `unchecked` | Only from `npm run validate`, as in a pull request. The run had no time for the store, or its check could not start |

In a pull request each result but `valid` fails. After `unread` or `unchecked` run the check again, or change
fewer entries in one pull request.

The [RULES.md](https://github.com/walkthru-earth/opensensor-validator/blob/main/RULES.md) of the validator explains
each rule id. This table says what a rule does here.

| Rule | Reason | Effect here |
| --- | --- | --- |
| `OST-FIL-001` | No thumbnail in the store. The host draws it for a Thing in one place, [docs/store-catalogs.md](docs/store-catalogs.md#the-map-preview), and it is optional | A warning |
| `OST-LNK-001` | A Catalog links a document that is gone or not written yet, and the stale document is the one of the host. Or `collection.json` was gone when the check read it | A warning |
| `OST-LNK-002` | A month Catalog does not link a File Item yet. The host writes it, so in the shared place it is said only when it is still so in the next run | A warning |
| `OST-LNK-004` | The root Catalog does not link the Thing. The host writes it | A warning |
| `OST-CRL-001` | A read failed, such as by an HTTP 403, 429 or 500 | `unreachable` for a document of the board when no File Item was read with its Parquet file, otherwise a warning |
| `OST-CRL-002` | A limit of ours stopped the check. A good store that answers slowly can meet it | A warning |
| `OST-CRL-003` | Older files were left out, since the check asks for the newest 200 | Not shown |
| `OST-CRL-008` | Something is beyond a limit of the validator, which says nothing bad about it | A warning |
| `OST-CRL-009` | No data file was found. The Thing can be new | A warning |
| `OST-CRL-010` | A gap in the validator, not a fault of the store | A warning |
| `OST-CRL-011` | A symbolic link or a special file, only in a local folder | A warning |
| `OST-CRL-012` | Older months were left out, since the check asks for the newest three, or a year Catalog links a name that is no month | Not shown |
| `OST-CRL-013` | A data file has no File Item yet, and its board can still be about to send it, [docs/checks.md](docs/checks.md#a-check-that-meets-an-upload) | A warning |
| `OST-NAM-004` | Files that start more than one day after the check are not read. The clock of the board can be ahead | A warning |
| `OST-PQT-015` | A file names another board template than the Collection, which is right after an update | Not shown |
| Any other with severity error | The board wrote it wrongly | `invalid`, and a warning when it is not about a document of the board |
| Any other with severity warning | | A warning |

[docs/checks.md](docs/checks.md) has the limits of a run, what a check costs, what a warning means and how a mark ends.

Run the same check yourself with Node.js 22.18 or newer and git.

```sh
npm ci --ignore-scripts
npm run validate -- things/<thing-uuid>.yaml
```

Without a file name it checks every entry. The first run fetches the two pinned checkouts from GitHub and their
packages from npm into `.cache/`.

## What the build writes

One workflow checks every entry again, and `npm run build` writes `_site/`, which it
publishes to GitHub Pages. It is planned for 02:50 UTC each day, and GitHub can
start it later. It also runs when a change in `things/` is merged. **Run workflow** on the Actions page starts it by hand.

| File | Content |
| --- | --- |
| `catalog.json` | A STAC root Catalog with one absolute `child` link for each Thing, and a `self` link when `SITE_URL` is set |
| `index.json` | Every registered Thing, valid or not, and [those with no entry](docs/hosting.md#the-public-list) |
| `index.html` | The network page, which lists them in English |
| `ar-EG/index.html` | The same page in Egyptian Arabic, from right to left. Each other file in `intake/public/lang/` gives one such folder, [docs/languages.md](docs/languages.md) |
| `README.md`, `AGENTS.md` | The two guides the Portolan profile asks for beside a Catalog, in English |
| `admin/` | A copy of the form |
| `brand/`, `favicon.ico` | The logo, icons and fonts of the pages and the form, [docs/brand.md](docs/brand.md) |

The pages link to each other, and nothing sends a reader to another language on its own. With
`SITE_URL` set they also name each other for search engines, with English as the default, and
link to the Catalog in the Portolan browser. Only the pages are translated.

A Thing that stops passing stays in `catalog.json` for 30 days with its last known title and place, so its
owner has time to fix it. Then it leaves until it passes again. It stays in `index.json` with its errors, and
no workflow deletes its file in `things/`. One whose data was deleted from the shared place leaves both
[by itself](docs/hosting.md#when-the-data-is-deleted), and one there that fails and sends nothing any more stays. [docs/output.md](docs/output.md) has each field of `index.json` and
how the 30 days are counted.

The same workflow writes the Catalogs inside the shared place that Walkthru.Earth runs and Source Cooperative hosts, see
[docs/store-catalogs.md](docs/store-catalogs.md). The [hosted Things](docs/hosting.md) are in that store too. This registry cannot write into
the bucket of another owner. The root of the product, the folder above it, gets a copy of `catalog.json` from the
same build, see [docs/network-copy.md](docs/network-copy.md).

## Languages

The network page and the page for guests are in English and Egyptian Arabic. The form is too, but the buttons and
messages of the CMS itself are in formal Arabic. A new language for the two pages is one new file and no code, see
[docs/languages.md](docs/languages.md). For the form see [docs/cms.md](docs/cms.md#languages).

An AI wrote our Egyptian Arabic, and an AI agent approved it for the owner. No native speaker has reviewed it.
Corrections are welcome.

## Services this needs

| Service | Used for | If it goes away |
| --- | --- | --- |
| GitHub | The repository, Actions and Pages. Also the pinned checkouts of stac-opensensor and opensensor-validator | The entries are plain files in git. `npm run build` makes the site on any computer, and any web server can host the folder. The store sign in would need another way, such as a key |
| npm registry | The packages of the scripts. Each run installs them with `npm ci` from the lock file | Runs stop until the packages come from somewhere else. The lock files name each one by hash |
| Object stores | The data and the Collections. Each owner picks their own store or asks for a place in the shared one. [Source Cooperative](https://source.coop) hosts the shared place that Walkthru.Earth runs | The Things in that store become `unreachable` and the others stay. For the shared place, move the files, change the repository variables and the `collection` address of its entries. Another store also needs its own sign in step in `daily.yml` |
| One Cloudflare Worker, free tier | Only the GitHub sign in of the form in `admin/` | Nobody can sign in to the form. The form without an account and a pull request by hand still work, and so does the daily job |
| One more Cloudflare Worker with Turnstile, free tier | The page that sends a Thing without a GitHub account, [docs/guest.md](docs/guest.md) | Nobody can send a Thing without an account. Listed Things stay, and everything else works |
| A third Cloudflare Worker with a small D1 database, free tier | The uploads of Things that have no store of their own, [docs/hosting.md](docs/hosting.md). The database has [a part of their list](docs/hosting.md#the-list-in-the-database), UUIDs and versions of keys | Hosted boards keep their files on the card and wait. What is uploaded stays readable, and owners with their own store notice nothing. The Worker speaks S3, so it can run elsewhere, best with the same host name |
| A fourth Cloudflare Worker with Turnstile, free tier | The page where a Thing gets a place in the shared store, [docs/desk.md](docs/desk.md). It is closed until its owner opens it | No new Thing gets a place by itself. A maintainer can still add one, and boards that have a place go on |
| Portolan browser, `browser.portolan-sdi.org` | Nothing the registry needs. The network page only links to it, so that people can explore the Catalog | The link leads nowhere. Take it out of `scripts/lib/network.mjs` |

The registry itself has no database. The network pages load nothing from another
host, and the STAC schemas the check needs are in `schema/vendor/`.

## Work on the code

[CONTRIBUTING.md](CONTRIBUTING.md#code) has the commands and the rules for a change. [AGENTS.md](AGENTS.md) has the map of
the files and the rules that hold for all of them.

| Read | For |
| --- | --- |
| [docs/checks.md](docs/checks.md) | The limits of the checks and how a mark ends |
| [docs/output.md](docs/output.md) | The fields of `index.json` and how the 30 days are counted |
| [docs/setup.md](docs/setup.md) | Each step to set up a registry |
| [docs/cms.md](docs/cms.md) | The form in `admin/`, its sign in and its update |
| [docs/guest.md](docs/guest.md) | The Worker for people without a GitHub account |
| [docs/store-catalogs.md](docs/store-catalogs.md) | The Catalogs inside one store |
| [docs/network-copy.md](docs/network-copy.md) | The copy of the network Catalog at the root of the product |
| [docs/hosting.md](docs/hosting.md) | A place for a Thing that has no store, for owners and maintainers |
| [docs/desk.md](docs/desk.md) | The page where a Thing gets such a place with one button, and its switch |
| [docs/environments.md](docs/environments.md) | Production and development, and each step of the owner for them |
| [docs/languages.md](docs/languages.md) | The texts of the pages and how to translate them |
| [docs/brand.md](docs/brand.md) | The logo, colors and fonts |

## Set up the repository, once

[docs/setup.md](docs/setup.md) has each step with its command, for the owner of a registry. The daily workflow leaves out a
part that is not set up, with a notice.

| Part | Needs |
| --- | --- |
| The site | GitHub Pages with GitHub Actions as its source, and the repository variable `SITE_URL`, steps 4 and 5 |
| The protection of `main` | The ruleset of step 7. Its review of code owners is not optional, since the check alone cannot protect the workflows and the scripts |
| The links to the form | `FORM_SIGN_IN` for the form and `FORM_GUEST` for the way without an account, step 9 |
| The store Catalogs | `CATALOG_STORE_URL` and `CATALOG_ROLE_ARN`, [docs/store-catalogs.md](docs/store-catalogs.md) |
| The copy of the network Catalog | The site, the store Catalogs and `NETWORK_COPY_URL`, [docs/network-copy.md](docs/network-copy.md#turn-it-on) |
| The bot for people without an account | `INTAKE_BOT_LOGIN` and a Worker, [docs/guest.md](docs/guest.md#owner-setup) |
| The place for Things without a store | A service account at source.coop and a Worker, [docs/hosting.md](docs/hosting.md#owner-setup) |

## License

Code and entries are [CC-BY-4.0](LICENSE), with attribution to Walkthru.Earth. That
license does not cover the names and logos of OpenSensor.Space, Walkthru.Earth and Source Cooperative, see
[Names and logos](#names-and-logos). The
data of each Thing has the license its Collection names. The npm packages keep
their own, [yaml](https://github.com/eemeli/yaml) is ISC and
[ajv](https://github.com/ajv-validator/ajv) is MIT. The schemas in `schema/vendor/`,
the Sveltia CMS and its fonts in `admin/` are copies of others with their own licenses, see
[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

The split into entry files, a check for pull requests and a scheduled build follows
the [Portolan registry](https://github.com/portolan-sdi/portolan-registry). No code
was taken from it.

### Names and logos

The names and logos of OpenSensor.Space and Walkthru.Earth are not covered by the open
license of this repository. That means the peacock, the arrow and the wordmark, also
where they are part of a page or an icon here. All rights to them are reserved. Remove
or replace them in a copy that is not ours. You may still use the names to say where the
work comes from, as the license asks. [brand/README.md](brand/README.md) lists the files.

The name and the logo of Source Cooperative belong to Source Cooperative. They are here only to say who hosts the files.

The fonts [Quicksand](brand/quicksand.LICENSE.txt) and [Cairo](brand/cairo.LICENSE.txt) in `brand/` and
`intake/public/brand/` are the work of others and stay under the SIL Open Font License 1.1.
