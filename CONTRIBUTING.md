# Contributing

## A Thing

Follow [Add a Thing](README.md#add-a-thing). **One file under `things/` for each pull
request, and nothing else.** Only register a Thing you own or may speak for.

- **Change.** Edit the file and open a pull request. A new title or place needs no
  change here, the next build reads it from the Collection.
- **The contact is public.** Everyone can read it, and it stays in the git history
  after a change. Use an address you are fine to show, or a GitHub username.
- **Never** put a key or a signed URL in a file or a pull request, and no email
  address anywhere but in `contact`.

### For reviewers, look at the host

The check cannot prove who owns a Thing. Anyone can copy a Collection with its UUID to
another host, and the first entry holds that UUID. Before you merge a new entry

1. Look at the list of changed files. It is one file under `things/`.
2. Open the `collection` address. Is the host a store the owner is likely to use.
3. Read the notes of the check. One appears when the address is not in the store the
   Collection names. Ask the author why, a custom domain is a good answer.
4. With an email contact nobody was compared with the author. Ask when in doubt.
5. With `guest` nobody gave a contact, and the notes are the text of a stranger. Only a maintainer or
   the bot of this registry may open that pull request. Look at the commits too, since anyone with
   write access can push to its branch, and merge only what the bot or you wrote. Nobody can be
   asked, so close it when the host leaves a doubt.
6. An address below `https://data.source.coop/walkthru-earth/opensensor-space/dev/` is in the shared place at Source Cooperative. Its UUID must be in
   `gateway/hosted.json`, or be a Thing of Walkthru.Earth. Compare the author with the issue that asked for
   [the place](docs/hosting.md). When the Thing moves, that issue can be missing, since its owner may ask by mail. Its line
   in `gateway/moving.json` is the yes then, and nothing in the pull request may tie a name to it that its author did not give.
   A Thing that got its place from the desk is in no file and in no issue. It gets an entry from a maintainer only, [with `guest`](docs/hosting.md#the-public-list).

### Remove a Thing

- Your GitHub username is the contact. Open a pull request that deletes the file.
- You sent it without a GitHub account and gave no contact. Write to the address on the page where you sent it,
  see [docs/guest.md](docs/guest.md#the-entry-on-main).
- There is no entry, the entry has `guest`, the contact is an email address, or you are someone else with a reason, such as
  the person who lives where the Thing stands. Open an issue with the form **Remove a
  Thing**. A maintainer checks it and opens the pull request that deletes the file, or [takes it out of the list](docs/hosting.md#the-public-list).

For a [hosted Thing](docs/hosting.md#take-the-files-of-one-thing-down) a maintainer also deletes the data when
the request asks for it, within 30 days of the request.
The merge starts a build, and the Thing leaves the network pages when that is done. Other data stays in the store of its
owner and the file stays in the git history. If the history itself must be cleaned,
say so in the issue.

The check needs the Collection online. If it failed because the store was down,
ask a maintainer to run it again.

## A language

The texts of the network page and of the page for guests can be in your language with one file and no
code. The file gives the network page a folder of its own, such as `/ar-EG/`.
[docs/languages.md](docs/languages.md) says how.

## Code

```sh
npm ci --ignore-scripts
npm test
```

The first run fetches stac-opensensor, opensensor-validator and their packages into
`.cache/`. After that the tests need no network.
The tests need Node.js 22.18 or newer, since those of `intake/` and `gateway/` are TypeScript.

- Every new rule comes with a test that breaks it.
- Use the checks of stac-opensensor. A rule about Collections belongs there.
- Update the docs in the same pull request, in short plain English.
- For a change in `intake/` or `gateway/` also run `npm ci --ignore-scripts` and `npm run check` there.
- Lint a workflow change on your computer. CI does not do it.

  ```sh
  pixi exec -s actionlint==1.7.12 -s shellcheck==0.11.0 -- actionlint
  pixi exec -s zizmor==1.33.1 -- zizmor .github
  ```

The tests do not run for a pull request from a fork, so that code from outside
never runs here. The check `Entries` also fails for a change outside `things/` from
anyone but a maintainer. So a maintainer reads the change, pushes it to a branch and
opens the pull request.

## Move the stac-opensensor pin

1. Change `commit` in `spec.json`, and `published` if the version of the schemas
   changed.
2. If the Collections name a new extension, put its schema and every
   schema it refers to in `schema/vendor/<host>/<path>`, add each URL and SHA-256
   under `schemas`, and update `THIRD_PARTY_NOTICES.md`. A schema that is not listed
   is an error, never a download.
3. Move the `commit` of `validator` in `spec.json` to one that pins the same commit of
   stac-opensensor. A test compares them.
4. Run `npm test`, `npm run validate` and `npm run build`.

To move only the validator, change that `commit` and compare its `RULES.md` with the table
`POLICY` in `scripts/lib/store.mjs`. A new rule that says a run is not complete needs a line there,
and a test looks for it. Each line of `POLICY` also needs its row in the [README](README.md#the-check-of-the-store).

By contributing you agree that your work is licensed [CC-BY-4.0](LICENSE).
