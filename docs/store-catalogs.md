# Catalogs of one store

A board uploads its files and its Collection and never reads the store. So a
computer writes the documents that link them, the root `catalog.json`,
`README.md` and `AGENTS.md` and the same three files for each year and month of
a Thing. Nothing links a new File Item until that has run, so it has to run
regularly.

`scripts/store-catalog.mjs` does it. It runs the catalog host job of
stac-opensensor at the commit in [spec.json](../spec.json) [1]. It was moved here
from `tools/upload_catalog.mjs` of opensensor-space-firmware [2] and adds seven
things to that job.

1. A File Item is linked only when its Parquet file is there too.
2. The plan goes into a local folder. Only `--upload` changes the store.
3. Every document is checked with the validators of the spec before a write.
4. An upload carries `Cache-Control: no-cache`.
5. One Thing cannot stop the plan for the others, see [below](#one-thing-and-the-others).
6. With `--minutes` one Thing has a limit on its files and bytes.
7. In the root of the shared store a Thing with no entry has a neutral name, see
   [below](#the-names-in-the-root).

## Who runs it

The daily workflow here serves the shared place that Walkthru.Earth runs and Source Cooperative hosts, with the
[hosted Things](hosting.md) in it. A new File
Item is linked there within about a day. The Parquet files can be read at once
with the `partition:glob` of the Collection. **This
registry cannot write into the bucket of another owner.** An owner with their own
store runs the job themselves, with this script or with the catalog host of the
spec [1]. A Thing can be registered here either way, but a reader who follows
links finds no File Items until its owner has run the job.

## Run it on a computer

```sh
npm ci --ignore-scripts
npm run store-catalog -- https://data.source.coop/<account>/<product>/<prefix>
```

This changes nothing online and needs no key for a public store. The new and
changed documents go into `artifacts/store-catalog/`, or the folder after `--out`.

- A store with no root `catalog.json` needs `--host host.json` once, a JSON file
  with the `id`, `title` and `description` of the root.
- `--upload` plans again and then writes. Credentials come only from the
  standard AWS environment variables or profile, and need read, list and write.
  For source.coop see [below](#a-key-of-sourcecoop-for---upload).
- Credentials go over https, or over http only to this computer or a private IPv4
  address. The script asks the AWS SDK for the address it will really use, also the one
  that signs in, and stops before the first request when it breaks this rule.
- Each write has a condition, the ETag the plan read or that nothing is there yet. In a store
  that honors it, a run stops when another one changed the document. Run it again then. A store
  that ignores the condition, as Garage does with `If-None-Match` [2], has no such guard, so let only
  one run at a time write there. A store that refuses the condition cannot be written.
- In the account of Walkthru.Earth at source.coop only the folders in [places.json](../places.json) are taken. Those of production need no option, and
  those of [development](environments.md) need `--development`. So a wrong `CATALOG_STORE_URL` stops the plan and the upload. The store of another owner is not looked at.
- `--join` adds the Thing links to a root Catalog that someone else wrote. Without it such a root
  is left alone.
- The store can also be `s3://bucket/prefix` with `--region`, and with
  `--endpoint` for a store that is not Amazon S3, or a local folder, which is
  only read. Azure is not supported.
- Exit code 0 is good, 1 a failure and 2 a usage error. 3 means a published link
  has no target in the listing, and 4 a Collection that is not valid.
- `--drop <uuid>` takes out the dead links of one Thing. The job never deletes a
  file and never writes a name that a board writes.
- Each run lists every object. The firmware docs measured 0.8 to 1.2 s for a page
  of 1000 on source.coop and estimate 35 to 50 minutes for 18 Things with two
  years of data [2]. The daily job passes `--minutes 30`, the time for all listings together, so a store near that
  size needs a listing by month, which is not built. Without `--minutes` there is no limit, also not on the files and bytes of one Thing, since then the store has one owner.

### A key of source.coop for `--upload`

The daily workflow needs no key. This is for a person who runs `--upload` by hand.

1. At source.coop create a service account for this job alone, with **Read and
   write** on the product. Under **Signs in with** add an **API key** [6]. The key starts
   with `sck_` and is shown once. It reaches the whole product, so it never goes on a
   board or into a repository folder.
2. Save it in a file that only you can read. Paste the key, press Enter and then Ctrl-D.

   ```sh
   mkdir -p ~/.source-coop && chmod 700 ~/.source-coop
   (umask 077; cat > ~/.source-coop/store-catalog.key)
   ```
3. Run **all** of these lines in the terminal, with your own values in the last two. The first
   three lines turn off your other AWS settings. The SDK can take keys or a sign in from
   them before the key file, or ignore the address in the line for STS.

   ```sh
   unset AWS_ACCESS_KEY_ID AWS_SECRET_ACCESS_KEY AWS_SESSION_TOKEN AWS_PROFILE AWS_IGNORE_CONFIGURED_ENDPOINT_URLS
   export AWS_CONFIG_FILE=/dev/null
   export AWS_SHARED_CREDENTIALS_FILE=/dev/null
   export AWS_REGION=us-west-2
   export AWS_ENDPOINT_URL_STS=https://data.source.coop/.sts
   export AWS_ROLE_ARN=arn:aws:iam::<account>--<name>:role/FullAccess
   export AWS_WEB_IDENTITY_TOKEN_FILE=/absolute/path/of/the/key/file
   ```

   **When `AWS_ENDPOINT_URL_STS` is missing or ignored, the key goes to AWS and not to
   source.coop.** The SDK trades the key for a session at that address, and its own default is
   AWS. It ignores the variable when `AWS_IGNORE_CONFIGURED_ENDPOINT_URLS` is `true`, or
   `ignore_configured_endpoint_urls` in the profile. The script does not stop this, since AWS is
   an https address too. If it happened, revoke the key and issue a new one.
4. Look at the plan first, then run the same command with `--upload`.

   ```sh
   npm run store-catalog -- https://data.source.coop/<account>/<product>/<prefix>
   npm run store-catalog -- https://data.source.coop/<account>/<product>/<prefix> --upload
   ```

## One Thing and the others

People who do not know each other share the store. So the script looks at each Collection alone before the planner of the spec
sees it, in a thread with 10 seconds and a limit on memory.

| Case | What happens |
| --- | --- |
| The Collection is not valid | The planner of the spec leaves it out, exit code 4 |
| It has more than 20,000 values or 1,000 items in one list, or a title with more than 200 characters or half a character | The same |
| Its field `updated` is more than two days ahead | The same. A file whose day is more than one day ahead is not linked, and the others of the Thing are |
| Its Catalogs break a rule, or it takes too long | The same |
| It needs more than 400 Catalog documents, or one with more than 8 MiB, which the upload refuses | The same |
| With `--minutes`, its folder takes more than a seventh of that time to list, or the time is used up | Its new files are not linked, exit code 3 |
| With `--minutes`, its folder has more than 200,000 files or 4 GiB | Its new files are not linked, exit code 4. [What to do](hosting.md#a-thing-with-too-much-data) |

With `--minutes`, which the daily run has, **no text of a document or a name of an unknown file is in the log**, since that log is public. It names the
Thing and the reason in our own words, in a line that begins with `note`. The line `warning` after it then always says that it is not a Collection, so look at the `note`. To see all that is wrong run the plan without `--minutes` on your computer. It is a dry run that reads the public store with no sign in, and it prints the texts too, so do not copy them into an issue.

```sh
npm run store-catalog -- https://data.source.coop/walkthru-earth/opensensor-space/dev
```

A link that is published stays in each case. The log names the Thing and the reason. The plan of the others is written and uploaded, and
then the job `store` fails, so that somebody looks. A Thing with a problem is looked at again in each run.

## The names in the root

In the shared store that the daily workflow serves the root `catalog.json` and `README.md` show a Thing by a neutral name, `New sensor` and the first
eight characters of its UUID, until a maintainer has merged its entry. It is the name in [the public list](hosting.md#the-public-list).
From the next run after the merge its own title is there. When the entry is taken out again, the neutral name is back.

- An entry counts when it is in `things/` of the checkout, can be read and has the address of the Thing in a folder of production in [places.json](../places.json). So pull `main` before `--upload` by hand.
- It is so with and without `--minutes`. The stores of other owners, a local folder and [development](environments.md) show each title as it is.
- Only these two files have it. The Collection, its guides and the Catalogs of the years and months in the folder of the Thing have its own title.

## The map preview

The Collection of a Thing names `./thumbnail.png`, a picture of its H3 cells, and the spec asks the host for it. After the plan of
the Catalogs the daily run draws it with `scripts/previews.mjs`.

```sh
node scripts/previews.mjs https://data.source.coop/<account>/<product>/<prefix>
```

This changes nothing online. The pictures go into `artifacts/previews/`.

- It is drawn here and not in the host tool of stac-opensensor. That tool writes no picture yet, and the daily run already has the
  Catalogs, the sign in and the upload with its checks. The drawing itself is the one of the spec, `renderThumbnail` at the commit
  in [spec.json](../spec.json), so there is no second version of it.
- It shows cells on a plain ground, with no map and no service of anybody else.
- It lists nothing. The Catalogs name the File Items, and `grid:code` of a File Item names its cell. The `bbox` of the Collection covers
  each cell the Thing was ever in, so the run knows when it has them all. A Thing that never moved costs one File Item. For one that
  moved the run looks for the places where the cell changes, with 100 File Items at most.
- A picture is drawn only when the cells found fill that `bbox`. Otherwise the one in the store stays and the log says why. A cell where
  the Thing was only for a short time between two stays in one other cell can be missing, when the others fill the `bbox` without it.
- **Only a Thing with `opensensor:mobility` `fixed` gets one.** For one that moves each File Item would have to be read each day, and that is
  not built. `OST-FIL-001` stays a warning there.
- It is written when there is none yet or when the cells change. A file with this name that is no PNG of 256 x 256 pixels in RGB stays. One that is gets replaced, whoever made it.
- **The picture of a Thing that came back to an old place can change with no move.** The run looks at some of the files, and with new ones at others. So a short stay that the `bbox` does not need can be in the
  picture on one day and not on the next one. Each cell in it is always one that a File Item names.
- **An old picture stays when no new one can be drawn**, such as when the Thing moves now. See [the steps for a removal](hosting.md#take-the-files-of-one-thing-down).
- `store-upload.mjs --previews` takes this one name and no other, so no document of a board is in its reach.
- It comes after the Catalogs and the copy of the network Catalog, and a fault of it is a warning in the run and nothing more. One Thing with a
  fault does not stop the others, also not in the upload. The order is another one on each run, so slow Things never keep the same others waiting.
- The run of [development](environments.md) makes no pictures.

Tested on 2027-01-01 from a computer. A dry run against the public store made the pictures of both stations. One of them moved once, and a read of
all its 885 File Items named the same two cells. The daily run
of that day then wrote both to source.coop, and the next plan had nothing to do.

## Turn the daily store step on

`.github/workflows/daily.yml` runs once a day at 02:50 UTC, and once when a change
in `things/` is merged. Its jobs for the page and the store are in `publish.yml`, which only it starts. GitHub can delay or drop a
scheduled run [4]. The workflow leaves the store alone until these steps are done once, and
the rest runs without them. No key is stored.

1. At source.coop create a service account for this job alone, with **Read and
   write** on the product. Under **Signs in with** add a GitHub workflow for this
   repository and allow runs from the **Environment** `catalog` [3]. For a
   repository created after July 2026 the name carries numeric IDs, as in
   `owner@123/repo@456`. The dialog offers that form for a public repository [3].

   The source.coop CLI (0.4.1) can do the same in place of the dialog. Run
   `source-coop auth login` first. `--github` takes the value of the field
   `sub_claim_prefix` without the leading `repo:`. It comes from
   `gh api repos/<owner>/<repo>/actions/oidc/customization/sub`.

   ```sh
   source-coop service-account create <account>--<name> --name <name> \
     --github "<owner>@<id>/<repo>@<id>" --environment catalog \
     --access <account>/<product>=write
   ```
2. Check that only the branch `main` may use the environment `catalog`, see
   step 3 of [the setup of the repository](setup.md).
3. Set two repository variables.

   | Variable | Value |
   | --- | --- |
   | `CATALOG_STORE_URL` | `https://data.source.coop/<account>/<product>/<prefix>` |
   | `CATALOG_ROLE_ARN` | `arn:aws:iam::<account>--<name>:role/FullAccess` |

The store needs a root `catalog.json` first, since the job passes no `--host`.

Two jobs do the work, so that no document of a Thing is read where the sign in is.

- `build` makes the plan from the public store with no sign in and hands it over.
- `store` installs nothing. `scripts/store-upload.mjs` takes only names a catalog host may
  write, compares the size and SHA-256 of each file with the plan, and then writes with
  the AWS CLI of the runner. A file that changed after the plan is not overwritten.

The build checks the store before the job `store` writes, and boards keep uploading.
So that check finds about a day of File Items that no Catalog links yet, and at the start of a month or a year
a Catalog that is missing. For a Thing in the shared store it only notes them in `catalogs_late` of
[index.json](output.md#the-fields-of-indexjson). When the same one is missing in the next run, the warning `OST-LNK-002`, `OST-LNK-003` or `OST-LNK-001`
says so, since then the job `store` did not mend it. A run on a site that has no last index says each as a warning.

- To see a plan first, run the script on a computer. **Run workflow** on the
  Actions page does the whole daily job at once.
- Only the upload step gets the credentials, and those of the [copy of the network Catalog](network-copy.md) and of the [map previews](#the-map-preview).
- A failed sign in or write, and exit code 3 or 4 of the plan, do not stop the network
  page. The job `store` then fails, so the owner sees it.
- The access covers the whole product, not one prefix. The environment keeps the
  sign in away from every other workflow and branch.
- GitHub turns a schedule off after 60 days with no activity in a public
  repository [4]. Turn it on again on the Actions page.

Tested on 2026-12-25 from a computer.

- A dry run read a public store on source.coop and made a plan with no credentials, and
  the checks of `store-upload.mjs` accept that plan.
- With a local [moto](https://github.com/getmoto/moto) S3 server, `store-upload.mjs` and the
  AWS CLI wrote the 21 planned documents for the 3 example Things of the spec. A next plan
  had nothing to do. After one more File Item it replaced 2 documents, and the same plan a
  second time was refused by its ETags.

Tested on 2026-12-26 on GitHub.

- The first scheduled run of the daily workflow started at 09:04 UTC, more than six hours
  after its 02:41 UTC slot, and was green.
- In one run [5] the jobs `build`, `deploy` and `store` were green. The job `store` signed
  in to source.coop through GitHub OIDC with the environment `catalog` and no stored key,
  and uploaded 5 files to the real store.
- After that run the December Catalogs of the two Things linked 332 and 333 File Items.
  Before it they linked 36 and 37.

Tested on 2026-12-29 from a computer, with a small S3 server on it in
`test/store-catalog.test.mjs`.

- The whole command, with uploads, a second writer, a key over http, links in the output
  folder and text of a store that tries to control the terminal.
- A sign in with a false key and `AWS_ENDPOINT_URL_STS`. The key went only to that address, and
  the session it gave went to the store.
- The pinned SDK, asked for its STS address with nothing sent. It names
  `sts.us-west-2.amazonaws.com` without the variable and with each of the two settings that ignore
  it. After the lines of step 3 it names `data.source.coop`, also when all of that was set before.

**Not tested.** A store with many months, and an upload by hand to source.coop with a real key.

## Sources

1. <https://github.com/walkthru-earth/stac-opensensor/blob/770f0886eb8c72a7b3a3abd609f17c245ea10ec0/docs/catalog-host.md>
2. `tools/upload_catalog.mjs` and `docs/shared/development.md` in
   <https://github.com/walkthru-earth/opensensor-space-firmware>, read at commit
   `019d3fab`
3. <https://docs.source.coop/automated-access#github-actions>
4. <https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#schedule>
5. <https://github.com/walkthru-earth/opensensor-registry/actions/runs/51957825678>
6. <https://docs.source.coop/automated-access#api-keys>
