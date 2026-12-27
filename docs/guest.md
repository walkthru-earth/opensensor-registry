# Send a Thing without a GitHub account

A person with no GitHub account fills in the form of the registry. The form then opens a page of
the Worker in `intake/`. That page shows the values, runs Turnstile and has one button. The Worker
opens the pull request at once and the page shows its link. A maintainer merges it, as for any other entry.

Nobody is asked for a name, an email address or a consent. The page says that the entry, the Collection, its data and
its place are public, names the licence CC BY 4.0, and shows the address for a removal before and after sending. The Worker keeps nothing about the person
and has no database. Facts were checked on 2026-12-27, numbers like [3] point to the sources at the end.

| Part | Where |
| --- | --- |
| The page | `intake/public/guest.html` and `guest.js`, served at `/guest` |
| Its texts | The group `guest` in `intake/public/lang/`, see [languages.md](languages.md) |
| The endpoint and its order of checks | `intake/src/guest.ts` |
| Sign in and calls to GitHub | `intake/src/github.ts` |
| The first look at the Collection | `intake/src/store.ts` |
| The paths and the rate limit | `intake/src/index.ts` |
| Who may add, change or remove such an entry | `scripts/lib/ownership.mjs` |

All else on this host is 404, but for `/`, which leads to the form of the registry.

## The link

```text
https://opensensor-intake.walkthru-earth.workers.dev/guest#thing=<uuid>&collection=<encoded address>&notes=<encoded>&lang=<en or ar-EG>
```

- `notes` and `lang` can be left out. The CMS form and the app open the same link.
- Encode each value with `encodeURIComponent`. A plain `+` would become a space.
- The part after `#` is not sent to a server until the person presses the button.
- Anyone can make such a link. So the page shows each value as text only, and the person sees all of it before sending.
- With values that the Worker would refuse, the page says what is wrong and has no button.
- An app opens the link in the system browser and not in a web view. There is nothing to log in to, so the app says "register a Thing".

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

A method other than `POST` and each unknown path get `404` and `not found`.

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

**The rate limit.** It is the binding `LIMITER` in `wrangler.toml`, 20 requests in 10 seconds for each client. One IPv4
address counts as one client, and so does one IPv6 /64. Cloudflare counts in each of its locations on its own and calls the
limit approximate [8]. Without the binding the endpoint answers 503.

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
- Only a maintainer may change or remove it. The bot can add such an entry and do nothing else.
- To change it or take it out, the person writes to the address on the page, with no GitHub account. With one they can also
  open an issue with the form **Remove a Thing**. A maintainer looks at the reason and opens the pull request.
- No job changes such an entry or a branch that starts with `guest/`.

**The tests run on the push of the branch.** `test.yml` runs for each branch of this repository. The one new file is a
YAML file in `things/`. Of all tests only one opens the files there, with a reader that
takes at most 4096 bytes and runs nothing of them. The workflow names no secret, and its token can only read this
public repository. The sign in of the daily jobs belongs to environments that only main may use. An App without the permission **Workflows** cannot change
a workflow file.

## Privacy

This is a description of what is built, not legal advice.

- The publisher is Walkthru.Earth, and the removal address is `hi@walkthru.earth`. Cloudflare hosts the Worker for it [9].
- **IP addresses.** The Worker reads the address of the visitor from the header `cf-connecting-ip`, only for the rate limit. It
  does not store it, does not send it to Turnstile and writes no log of requests. Cloudflare turns Workers Logs on for a new
  Worker [10], and `wrangler.toml` turns it off here. Cloudflare itself processes traffic data to run its network, under its own policy [9].
- **Turnstile** uses the IP address, the TLS fingerprint, the browser name and the site to tell people from robots, for the
  publisher and also for Cloudflare itself [11]. It runs only on this page. The site of the registry never loads it, since the
  form in `admin/` keeps a GitHub token there.
- **Never promise that a removal clears everything.** The UUID, the address and the notes stay in the git history and in copies of it.
- When something fails the Worker writes one fixed text, with no part of the request.

## When a part is gone

| Case | What happens |
| --- | --- |
| Cloudflare is gone or the Worker is down | Nobody can send a Thing without a GitHub account. The site, the check, the CMS form with an account and all listed Things go on |
| The free plan is used up, 100,000 requests to the Worker in a day [12] | The same until the next day. The files of the page do not count to it [12] |
| The repository is renamed | Change `REPOSITORY` in `wrangler.toml` and deploy |

## A wave of unwanted pull requests

1. Close them without merging. The limit of 20 holds until then, so no more than about 20 are open.
2. When they go on, close the endpoint. Run `npx wrangler secret delete GUEST_APP_PRIVATE_KEY` in `intake/`. The page then says that
   this way is switched off, and the CMS form with a GitHub account and the daily build go on.
3. Delete the branches that start with `guest/add-`.
4. To open it again, set the secret as in step 12 below.

## Owner setup

You need the owner of the GitHub organization and access to Cloudflare on the free plan. Do it after
"Set up the repository" in the [README](../README.md#set-up-the-repository-once). Commands for the Worker run in `intake/`.

- [ ] 1. **Register the App.** In the organization open **Settings**, **Developer settings**, **GitHub Apps**, **New GitHub App** [7]. If
  `opensensor-space-bot` is there already, only compare it with this list.
  - Name `opensensor-space-bot`. Homepage the address of the repository.
  - **Webhook** not active.
  - Repository permissions **Contents** and **Pull requests**, both read and write. GitHub adds **Metadata**, read. No other
    permission, and above all not **Workflows** or **Administration**.
  - **Only on this account**.
- [ ] 2. **Install it.** In the App open **Install App**, choose the organization, **Only select repositories** and
  `opensensor-registry` alone.
- [ ] 3. **Protect main.** The ruleset of main must be on, with a pull request, a review and the check `Entries`, see step 7 of
  [Set up the repository](../README.md#set-up-the-repository-once). Keep the App **off its bypass list**, because Contents
  write could otherwise change main. The first call shows the rules, the second one the ids, and the third one who may bypass.

  ```sh
  gh api repos/walkthru-earth/opensensor-registry/rules/branches/main
  gh api repos/walkthru-earth/opensensor-registry/rulesets --jq '.[] | [.id, .name]'
  gh api repos/walkthru-earth/opensensor-registry/rulesets/<id> --jq .bypass_actors
  ```
- [ ] 4. **Name the bot**, so that the check lets it add such an entry.

  ```sh
  gh variable set INTAKE_BOT_LOGIN --body 'opensensor-space-bot[bot]' -R walkthru-earth/opensensor-registry
  ```
- [ ] 5. **The settings in `wrangler.toml`.** All of them are public.
  - `HOSTNAME`, the host name of the Worker without `https://`. We use its `workers.dev` address, so no zone at Cloudflare is
    needed. For a host name of your own the zone must be at Cloudflare. Then set `workers_dev = false`, so that the page has one address,
    and add this line below it [13]. Change the address in `admin/guest.js` too.

    ```toml
    routes = [{ pattern = "<host name>", custom_domain = true }]
    ```
  - `REPOSITORY`, and the number from `gh api repos/walkthru-earth/opensensor-registry --jq .id` in `REPOSITORY_ID`.
  - `GUEST_APP_CLIENT_ID`, the client ID from the page of the App.
- [ ] 6. **Turnstile.** In the dashboard make a widget, mode **Managed**, with the host name of `HOSTNAME` and no other. Put its site key in
  `public/guest.html`. The site key is public. The action needs no setting, since it is part of the page.
- [ ] 7. **The mail.** Check that mail to the removal address in `public/guest.html` reaches you.
- [ ] 8. **Merge these changes.**
- [ ] 9. **The folder to deploy from.** The next steps use it, and it must have the merged settings. On main run

  ```sh
  git switch main && git pull
  cd intake
  npm ci --ignore-scripts
  npx wrangler login
  grep GUEST_APP_CLIENT_ID wrangler.toml
  ```

  The last line must show the client ID of the App.
- [ ] 10. **Deploy** with `npm run deploy`, never with `wrangler deploy` alone, since only this one writes
  `public/lang/index.json`, the list of languages of the page. It stops while a placeholder is left, a file of the look is not the one in
  `brand/`, see [brand.md](brand.md), or a language file is wrong, see [languages.md](languages.md).
- [ ] 11. **The secret of Turnstile.** `npx wrangler secret put TURNSTILE_SECRET` and paste the secret key of the widget. It goes in no file.
- [ ] 12. **The key.** In the App open **Credentials**, **Key pairs**, **New key** [6]. A `.pem` file is downloaded. Then run

  ```sh
  npx wrangler secret put GUEST_APP_PRIVATE_KEY < "$HOME/Downloads/<name of the file>.pem"
  rm "$HOME/Downloads/<name of the file>.pem"
  ```

  The file needs no conversion. GitHub gives a PKCS#1 key [6], and the Worker takes this form and PKCS#8. Never put the file in
  the folder of a repository.
- [ ] 13. **Try the rate limit.** It must work before anything links to the page. Send wrong requests for about 20 seconds and look for `429`.

  ```sh
  for i in $(seq 60); do
    curl -s -o /dev/null -w '%{http_code}\n' -X POST https://opensensor-intake.walkthru-earth.workers.dev/v1/guest
  done | sort | uniq -c
  ```
- [ ] 14. **A real test.** Open the link of [The link](#the-link) with a Thing of yours that is not listed. Send it.
  - The page must show a link, and the pull request must be by the bot, with one new file.
  - `Entries` must pass on its own, without an approval of the run.
  - Send the same again. The answer must be that a pull request is open.
  - Close the pull request, or merge it and take the entry out by hand. Then delete the branch `guest/add-<uuid>-1`.
  - Do it once in Arabic too.
- [ ] 15. **Link to it.** Set the variable `FORM_GUEST` to `true`, see [cms.md](cms.md#add-a-thing-without-an-account).

**Turn it off** with `npx wrangler secret delete GUEST_APP_PRIVATE_KEY`. Then the endpoint answers `closed` and all else goes on.

**Rotate the key** once a year, and at once when someone may have seen it. A key has no end date [6].

1. Make a second key in the App and set it as in step 12.
2. Do the real test of step 14.
3. Delete the old key in the App. GitHub does not delete the last key, so the new one must be there first [6].

## After the merge that took the older form out, once

An older form of this Worker asked for an email address and kept it in the D1 database `opensensor-intake`. Its code is gone from
this repository. **Look in the database and settle each row before you delete anything.** Take the folder of step 9, and paste no
address in an issue, a pull request or a chat.

- [ ] 1. **Look for rows that wait.**

  ```sh
  npx wrangler d1 execute opensensor-intake --remote --command \
    "SELECT thing, state, collection, notes, pull FROM registration WHERE state <> 'refused'"
  ```
- [ ] 2. **Settle each one.** No job reads the rows any more.
  - `waiting` or `review`. Write to the person and ask them to send the Thing again with the form without an account. The second
    command below shows the address. Close the pull request of the row if one is open.
  - `removing`, `listed`, `outdated` or `replaced`. Look for `things/<uuid>.yaml` on main. Take it out with a pull request of your own
    when the person asked for removal.

  ```sh
  npx wrangler d1 execute opensensor-intake --remote --command "SELECT contact FROM registration WHERE thing = '<uuid>'"
  ```
- [ ] 3. **Deploy** with `npm run deploy`. This takes the old form, its endpoints and the binding of the database away. The database stays.
- [ ] 4. **Check that the old form is gone.** The answers must be `302`, `404`, `404`, `404` and `200`.

  ```sh
  H=https://opensensor-intake.walkthru-earth.workers.dev
  for P in / /form.js /v1/job /v1/registrations /guest; do curl -s -o /dev/null -w "%{http_code} $P\n" "$H$P"; done
  ```
- [ ] 5. **Check the page for guests** with the real test of step 14 above.
- [ ] 6. **Look for rows again** with the command of step 1, since the old form took new ones until the deploy. Settle those too.
- [ ] 7. **Delete the database.** This cannot be undone, and the addresses in it are gone then.

  ```sh
  npx wrangler d1 delete opensensor-intake
  ```

  If you made a backup, delete it too, with `rm "$HOME/opensensor-intake-backup/intake.sql"`.
- [ ] 8. **Delete the two environments of the old jobs**, with any secret in them.

  ```sh
  gh api -X DELETE repos/walkthru-earth/opensensor-registry/environments/intake-read
  gh api -X DELETE repos/walkthru-earth/opensensor-registry/environments/intake
  ```
- [ ] 9. **Delete the variables of the old jobs** if the list has them. Keep `INTAKE_BOT_LOGIN`, `FORM_GUEST` and `FORM_SIGN_IN`.

  ```sh
  gh variable list -R walkthru-earth/opensensor-registry
  gh variable delete INTAKE_URL -R walkthru-earth/opensensor-registry
  gh variable delete INTAKE_APP_CLIENT_ID -R walkthru-earth/opensensor-registry
  ```
- [ ] 10. **Look at the secrets.** `npx wrangler secret list` must show `TURNSTILE_SECRET` and `GUEST_APP_PRIVATE_KEY`. Both are in use. Delete any
  other one with `npx wrangler secret delete <name>`.
- [ ] 11. **In the App** open **Credentials**, **Workload federation**, and delete a policy for `daily.yml` if there is one.

## What was tested

| Check | Result |
| --- | --- |
| A guest request from an Android phone in Chrome, 2026-12-27 | It opened pull request 39 as the bot, and its checks started by themselves. `Entries` refused it, since the example has no data file. It was closed without merging |
| The merge of an entry of a guest | **Not tested** |
| The page in Safari and with a screen reader | **Not tested** |

## Sources

1. https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/generating-a-json-web-token-jwt-for-a-github-app
2. https://docs.github.com/en/rest/apps/apps#create-an-installation-access-token-for-an-app
3. https://docs.github.com/en/rest/git/trees#create-a-tree
4. https://docs.github.com/en/rest/git/refs
5. https://docs.github.com/en/rest/pulls/pulls#create-a-pull-request
6. https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/managing-private-keys-for-github-apps
7. https://docs.github.com/en/apps/creating-github-apps/registering-a-github-app/registering-a-github-app
8. https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/
9. https://www.cloudflare.com/privacypolicy/
10. https://developers.cloudflare.com/workers/observability/logs/workers-logs/
11. https://www.cloudflare.com/turnstile-privacy-policy/
12. https://developers.cloudflare.com/workers/platform/pricing/
13. https://developers.cloudflare.com/workers/configuration/routing/custom-domains/
