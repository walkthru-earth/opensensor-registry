# Send a Thing without a GitHub account

A person with no GitHub account fills in the form of the registry. The form then opens a page of
the Worker in `intake/`. That page shows the values, runs Turnstile and has one button. The Worker
opens the pull request at once and the page shows its link. A maintainer merges it, as for any other entry.

Nobody is asked for a name, an email address or a consent. The page says that the entry, the Collection, its data and
its place are public, names the licence CC BY 4.0, and shows the address for a removal before and after sending. The Worker keeps nothing about the person
and uses no database for this. Facts were checked on 2026-12-27, numbers like [3] point to the sources at the end.

| Part | Where |
| --- | --- |
| The page | `intake/public/guest.html` and `guest.js`, served at `/guest` |
| Its texts | The group `guest` in `intake/public/lang/`, see [languages.md](languages.md) |
| The endpoint and its order of checks | `intake/src/guest.ts` |
| Sign in and calls to GitHub | `intake/src/github.ts` |
| The first look at the Collection | `intake/src/store.ts` |
| Who may add, change or remove such an entry | `scripts/lib/ownership.mjs` |

The older form with a private contact and a receipt is in [intake.md](intake.md). The two share only
`common.ts`, `rules.ts`, the look and the language files.

## The link

```text
https://opensensor-intake.walkthru-earth.workers.dev/guest#thing=<uuid>&collection=<encoded address>&notes=<encoded>&lang=<en or ar-EG>
```

- `notes` and `lang` can be left out. The CMS form and the app open the same link.
- Encode each value with `encodeURIComponent`. A plain `+` would become a space.
- The part after `#` is not sent to a server until the person presses the button.
- Anyone can make such a link. So the page shows each value as text only, and the person sees all of it before sending.
- With values that the Worker would refuse, the page says what is wrong and has no button.

## The endpoint

`POST /v1/guest` with JSON, only from the page, since the Worker checks the `Origin` header and the Turnstile token.

| Field | Rule |
| --- | --- |
| `thing` | The Thing UUID |
| `collection` | The https address. It ends in `/thing=<uuid>/collection.json`, with no user, `?` or `#`, at most 1000 characters. Its host is a public name and no IP address |
| `notes` | Optional, at most 280 characters, no email address. A line break becomes a space. The joiners ZWJ and ZWNJ and the marks LRM and RLM are fine, since emoji, Persian and Arabic use them. Each other hidden character is refused, also each one that turns the direction of the text around it |
| `token` | The answer of Turnstile, with the action `guest` |

A good request gets `201` and `{"pull_url": "https://github.com/..."}`. Each other answer has an `error`,
and the page has a text for each in every language.

| Status | `error` | When |
| --- | --- | --- |
| 429 | `slow` | Too many requests from one network |
| 403 | `origin` | Not sent from the page |
| 503 | `closed` | A setting of the App is missing |
| 400 | `input` | A field is wrong. `fields` names it and never repeats a value |
| 403 | `challenge` | Turnstile did not pass |
| 409 | `listed` | The Thing has an entry on main |
| 409 | `pending` | A pull request of the bot for this Thing is open. `pull_url` is its address |
| 503 | `full` | 20 pull requests of the bot are open |
| 422 | `store` | The address gave no usable answer |
| 422 | `collection` | The document is not a STAC 1.1.0 Collection with the id of the Thing |
| 409 | `busy` | The same Thing was sent less than 10 minutes ago and has no pull request yet |
| 502 | `github` | GitHub did not do it. A repeat is safe |
| 503 | `try again later` | Anything else |

The Worker does the checks in the order of this table, up to `github`, which can happen at each step
with GitHub. So a script reaches neither GitHub nor a store, and a request that can open nothing makes the Worker fetch nothing.

## What the Worker does on GitHub

1. It signs a token as the App and asks for an installation token for this one repository, with
   Contents and Pull requests write and nothing else, whatever more the App has [1] [2]. The token stays in
   the memory of the request.
2. It reads the head of main, whether `things/<uuid>.yaml` is there, and the open pull requests.
3. It reads the Collection, see below.
4. It makes a commit on top of main with that one new file, and only then a new branch `guest/add-<uuid>-<number>` [3] [4].
   So a branch never exists without its file.
5. It opens the pull request [5]. The title, the body and the commit message are fixed texts with the UUID. The
   notes and the address stand only in the file.

The entry is

```yaml
collection: "https://data.example.org/net/thing=3f2b9c1e-6a7d-4e58-9b1c-2d4f6a8e0c13/collection.json"
guest: true
notes: "On the roof"
```

Each value is written as a JSON text, so it cannot add a line or a field.

**The code can only add.** It has no call that deletes anything, changes a file or moves a branch, and
each branch it makes starts with `guest/add-`. What protects main against the key itself is the ruleset of main.

**Two requests at once.** Each attempt has a branch of its own, with the next number. GitHub makes a branch only once, so
of two requests only one gets the number, and the other one gets `busy` or `pending`. A branch is written once and never
again. So a pull request always shows what its own request checked.

**A request that stopped half way** can leave a branch without a pull request. What the next request does depends on the
age of the last branch.

| Age | The same values | Other values |
| --- | --- | --- |
| Less than 5 minutes | Goes on with that branch | `busy` |
| 5 to 10 minutes | `busy` | `busy` |
| 10 minutes or more | A new branch with the next number | The same |

The age counts at the moment of this decision. All limits on time of one request together, from its body to its last write, are
less than 5 minutes. So a request that goes on with a branch has ended before another
one starts a new attempt. The one case that is left is GitHub itself doing a request minutes after the Worker gave up on it. Then
two pull requests for one Thing can be open, each with its own values. Merge one and close the other. After
the merge the other one has a conflict or no change left.

The old branches stay. Delete them when you like, but not while their pull request is open.

**The limit of 20** counts open pull requests from branches of this repository that start with `guest/` or
`intake/`. Requests that run at the same moment can pass it by a few.

## The first look at the Collection

The Worker asks for the address only after Turnstile and the checks on GitHub. It sends no credential.

- Only https, and only a public host name. An IP address, a name without a dot and names such as `.local` are refused.
- At most 3 redirects, and each one must follow the same rules.
- 10 seconds and 1 MiB for all of it.
- It looks at `type`, `stac_version` and `id`. The answer is one of the two words above, never a text of the
  document. So the Worker is of no use as a proxy.

This only tells an honest person early about a wrong address. The check `Entries` of the pull request does
the whole check, as for each other entry.

## The entry on main

`guest: true` stands in the place of `contact`. It means that no contact was given.

- Only the bot in `INTAKE_BOT_LOGIN` or a maintainer may add such an entry.
- Only a maintainer may change or remove it. The bot may not, since nobody has a receipt for it.
- To change it or take it out, the person writes to the address on the page, with no GitHub account. With one they can also
  open an issue with the form **Remove a Thing**. A maintainer looks at the reason and opens the pull request.
- The daily job of the older form never touches such an entry or a branch that starts with `guest/`.

**The tests run on the push of the branch.** `test.yml` runs for each branch of this repository. The one new file is a
YAML file in `things/`. Of all tests only one opens the files there, with a reader that
takes at most 4096 bytes and runs nothing of them. The workflow names no secret, and its token can only read this
public repository. The secrets of the daily jobs belong to environments that only main may use. An App without the permission **Workflows** cannot change
a workflow file.

## A wave of unwanted pull requests

1. Close them without merging. The limit of 20 holds until then, so no more than about 20 are open.
2. When they go on, close the endpoint. Run `npx wrangler secret delete GUEST_APP_PRIVATE_KEY` in `intake/`. The page then says that
   this way is switched off, and the CMS form with a GitHub account, the older form and the daily build go on.
3. Delete the branches that start with `guest/add-`.
4. To open it again, set the secret as in step 10 below.

## Owner setup

You need the owner of the GitHub organization and access to Cloudflare on the free plan. The Worker has to be there, with
`HOSTNAME`, `REPOSITORY_ID`, the rate limit and the Turnstile widget. If it is not, do steps 1 to 10 in
[intake.md](intake.md#owner-setup-once) first.

- [ ] 1. **Merge this code first.** The check uses the scripts of main, so before that it refuses `guest: true`.
- [ ] 2. **Register the App.** In the organization open **Settings**, **Developer settings**, **GitHub Apps**, **New GitHub App** [7]. If
  `opensensor-space-bot` is there already, only compare it with this list.
  - Name `opensensor-space-bot`. Homepage the address of the repository.
  - **Webhook** not active.
  - Repository permissions **Contents** and **Pull requests**, both read and write. GitHub adds **Metadata**, read. No other
    permission, and above all not **Workflows** or **Administration**.
  - **Only on this account**.
- [ ] 3. **Install it.** In the App open **Install App**, choose the organization, **Only select repositories** and
  `opensensor-registry` alone.
- [ ] 4. **Protect main.** The ruleset of main must be on, with a pull request, a review and the check `Entries`, see step 7 of
  [Set up the repository](../README.md#set-up-the-repository-once). Keep the App **off its bypass list**, because Contents
  write could otherwise change main. The first call shows the rules, the second one the ids, and the third one who may bypass.

  ```sh
  gh api repos/walkthru-earth/opensensor-registry/rules/branches/main
  gh api repos/walkthru-earth/opensensor-registry/rulesets --jq '.[] | [.id, .name]'
  gh api repos/walkthru-earth/opensensor-registry/rulesets/<id> --jq .bypass_actors
  ```
- [ ] 5. **Name the bot**, so that the check lets it add such an entry.

  ```sh
  gh variable set INTAKE_BOT_LOGIN --body 'opensensor-space-bot[bot]' -R walkthru-earth/opensensor-registry
  ```
- [ ] 6. **The client ID.** Copy it from the page of the App to `GUEST_APP_CLIENT_ID` in `intake/wrangler.toml` and merge
  that change. It is public. `REPOSITORY` and `REPOSITORY_ID` are there already.
- [ ] 7. **Turnstile.** The page uses the widget the Worker has already. In the dashboard its mode is **Managed** and its one host name is
  the one in `HOSTNAME`. Its site key stands in `guest.html` and its secret key is `TURNSTILE_SECRET` of the Worker. The action needs no setting,
  since it is part of the page.
- [ ] 8. **The mail.** Check that mail to the removal address in `guest.html` reaches you.
- [ ] 9. **The folder to deploy from.** The next two steps use it, and it must have the merged client ID. On main run

  ```sh
  git switch main && git pull
  cd intake
  npm ci --ignore-scripts
  npx wrangler login
  grep GUEST_APP_CLIENT_ID wrangler.toml
  ```

  The last line must show the client ID of the App.
- [ ] 10. **The key.** In the App open **Credentials**, **Key pairs**, **New key** [6]. A `.pem` file is downloaded. In `intake/` run

  ```sh
  npx wrangler secret put GUEST_APP_PRIVATE_KEY < "$HOME/Downloads/<name of the file>.pem"
  rm "$HOME/Downloads/<name of the file>.pem"
  ```

  The file needs no conversion. GitHub gives a PKCS#1 key [6], and the Worker takes this form and PKCS#8. Never put the file in
  the folder of a repository.
- [ ] 11. **Deploy** with `npm run deploy` in `intake/`, never with `wrangler deploy` alone.
- [ ] 12. **A real test.** Open the link of [The link](#the-link) with a Thing of yours that is not listed. Send it.
  - The page must show a link, and the pull request must be by the bot, with one new file.
  - `Entries` must pass on its own, without an approval of the run.
  - Send the same again. The answer must be that a pull request is open.
  - Close the pull request, or merge it and take the entry out by hand. Then delete the branch `guest/add-<uuid>-1`.
  - Do it once in Arabic too.

**Turn it off** with `npx wrangler secret delete GUEST_APP_PRIVATE_KEY`. Then the endpoint answers `closed` and all else goes on.

**Rotate the key** once a year, and at once when someone may have seen it. A key has no end date [6].

1. Make a second key in the App and set it as in step 10.
2. Do the real test of step 12.
3. Delete the old key in the App. GitHub does not delete the last key, so the new one must be there first [6].

## When the older form goes

After the real test the older form can be deleted in a pull request of its own. These belong only to it.
In `intake/` they are `src/check.ts`, `config.ts`, `consent.ts`, `oidc.ts`, `schema.sql`, `registration.schema.json`, `public/index.html`,
`public/form.js`, the groups `form` and `consent` of the language files, the D1 binding and all of `index.ts` but the limit and the
route `/v1/guest`. Outside they are the three intake jobs in `daily.yml` with their scripts. `scripts/lib/languages.mjs`
asks for the consent texts, so it changes in the same step. `INTAKE_BOT_LOGIN`, the App, the
Worker, its Turnstile widget and the removal address in `guest.html` stay. Move steps 1 to 10 of the setup in intake.md that are still needed to this page then.

## Sources

1. https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/generating-a-json-web-token-jwt-for-a-github-app
2. https://docs.github.com/en/rest/apps/apps#create-an-installation-access-token-for-an-app
3. https://docs.github.com/en/rest/git/trees#create-a-tree
4. https://docs.github.com/en/rest/git/refs
5. https://docs.github.com/en/rest/pulls/pulls#create-a-pull-request
6. https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/managing-private-keys-for-github-apps
7. https://docs.github.com/en/apps/creating-github-apps/registering-a-github-app/registering-a-github-app
