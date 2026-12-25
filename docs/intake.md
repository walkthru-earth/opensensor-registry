# Register a Thing with the form

A person who does not use GitHub can register a Thing with one form. A small Cloudflare
Worker keeps the registration in a queue. Once a day a job checks the queue and opens a
pull request for each good Thing. A maintainer merges it, as for any other entry.

The [owner setup](#owner-setup-once) comes first. Facts were checked on 2026-12-25, numbers like [3] point to the sources at the end.

| Part | Where |
| --- | --- |
| The Worker, its form page and the table | `intake/` |
| The jobs | `intake-read`, `intake-check` and `intake-publish` in `daily.yml`, with `scripts/intake.mjs` |
| The private contacts | Only in D1, the database of the Worker |

The entry the job writes has `contact_private: true` and no contact. The Worker never
opens the submitted address and holds no GitHub credential. Its one secret is the key
of Turnstile, the check against robots.

## The contract

One contract for the form and for the app. All bodies are JSON.

### Send a registration

`POST /v1/registrations`, only from the form page, since the Worker checks the `Origin`
header and the Turnstile token.

| Field | Rule |
| --- | --- |
| `thing` | The Thing UUID |
| `collection` | The https address. It ends in `/thing=<uuid>/collection.json`, with no user, `?` or `#`, at most 1000 characters |
| `contact` | One email address, at most 254 characters. **Private** |
| `notes` | Optional, one line, at most 280 characters, no email address. **Public** |
| `consent` | The version of the text the person accepted, now `2026-12` |
| `receipt` | The secret text, see [The receipt](#the-receipt). The form uses it when it makes the receipt itself |
| `receipt_hash` | **Instead of `receipt`**, for a client that keeps the secret. SHA-256 of the receipt text, as 64 lower case hex characters |
| `token` | The Turnstile token |

Give exactly one of `receipt` and `receipt_hash`.
[registration.schema.json](../intake/registration.schema.json) has the rules of all fields.

| Answer | Meaning |
| --- | --- |
| `202` | Stored, the state is `waiting` |
| `200` | The same registration was sent before. The answer has its state |
| `400 input` | `fields` names the wrong fields, never their values |
| `403 origin` | Not sent from the form page |
| `403 challenge` | Turnstile did not accept the token. Get a new one |
| `409 registered` | This Thing was sent with another receipt, for example from an older phone. Use that receipt, or ask a maintainer, see [Remove without a receipt](#remove-without-a-receipt) |
| `409 in_review` | It is in review, listed or being removed, so it cannot be changed. Remove it first |
| `503 full` | 100 Things are waiting. Try again in a day or two |
| `503 try again later` | The error is `try again later`. Sending the same again is safe |

An error is `{"error": "<word>"}`. Turnstile comes before `409 registered`, so a script
cannot ask which Things were sent. While a Thing is `waiting` or `refused`, the same
receipt can send it again with other values.

### The receipt

The receipt proves that a registration is yours. The client makes it, and the Worker
stores only its hash.

- **Format.** `osr_` and then 43 characters from `A-Z`, `a-z`, `0-9`, `-` and `_`, so 47 in
  all. They are 32 bytes (256 bits) from a secure random generator, as base64url without
  `=`. The pattern is `^osr_[A-Za-z0-9_-]{43}$`.
- **Hash.** SHA-256 over the 47 characters as ASCII, **with** `osr_`, written as 64 lower
  case hex characters. The pattern is `^[0-9a-f]{64}$`.
- **Example to test a client.** For `osr_` and 43 times `A` the hash is
  `0bcd010c1086ee7f0273c65d449520f76f848ec0240db31dba0c31054b197cac`.
- Anything else gets `400 input` with the name of the field. That covers a hash in
  `receipt`, as hex or as base64url, a receipt in `receipt_hash`, a hash in upper case,
  and both fields at once.
- `GET` and `DELETE` take the receipt, never the hash.

### Read the state and remove

`GET /v1/registrations/<thing>` and `DELETE /v1/registrations/<thing>`, both with
`Authorization: Bearer <receipt>`. They need no Turnstile token, so an app can call
them. A wrong receipt and an unknown Thing both give `404`.

```json
{ "thing": "3f2b9c1e-6a7d-4e58-9b1c-2d4f6a8e0c13", "state": "review", "pull_url": "https://github.com/walkthru-earth/opensensor-registry/pull/7" }
```

| State | Meaning | Row kept | Contact kept |
| --- | --- | --- | --- |
| `waiting` | The daily job has not accepted it yet. A store that gives no answer is tried again each day | 14 days | Yes |
| `review` | The check passed and the pull request is open, see `pull_url` | Until it is merged or closed | Yes |
| `listed` | The pull request was merged | While the entry exists | Yes |
| `refused` | The check failed, a maintainer closed the pull request, or the Thing has an entry already | 14 days | **Deleted** |
| `removing` | Removal was asked. A pull request takes the entry out | Until the entry is gone | **Deleted** |
| `removed` | Only in the answer to a `DELETE` of a waiting or refused Thing. Later, and after any finished removal, `GET` gives `404` | Deleted | **Deleted** |

The contact is kept only while the Thing is waiting, in review or listed. The days are in
one place, `intake/src/config.ts`. Old rows go with each registration and with each daily
run. When a maintainer closes a removal without merging, the state goes back to `listed`,
with that pull request as `pull_url` and without a contact. The owner can ask again.

`listed` and `refused` show up with the daily run after the decision. The state has no
reason for `refused`. The person can run the check in the
[README](../README.md#what-the-check-looks-at).

### First release and later

The contract serves both kinds of client with no change.

**First.** The client only opens the form, in the **system browser** and not in a web view.

```text
https://<intake host>/#thing=<uuid>&collection=<address>
```

The form makes the receipt and shows it to the person, who keeps it. State and removal
are on the same page. The client learns nothing about the registration.

**Later.** The client keeps the receipt.

1. Make a [receipt](#the-receipt) with the secure random generator of the system. Store the
   text in the Keychain or the Android Keystore, one for each Thing, before the
   next step.
2. Open the form with the hash of that text. The form then shows no receipt.

   ```text
   https://<intake host>/#thing=<uuid>&collection=<address>&receipt_hash=<64 hex>
   ```
3. Read the state with `GET` and the receipt itself. A `404` means that nothing was sent
   yet. Ask when the person opens the screen and not more than once an hour, since most
   states change once a day. Offer `pull_url` as a link.
4. Offer **Remove from the registry**, which sends `DELETE`. A `404` after `removing` means
   it is done, so delete the receipt then.

For both.

- The fragment has `thing`, `collection` and `receipt_hash`, and nothing else. Encode each
  value for a URL. **Never put a receipt, notes or an email address in it.** A browser does
  not send the fragment to a server, and the page takes it out of the address bar.
- A client that does not read the Collection itself can still open the form. The intake
  trusts nothing from the client. The checks of the daily job are the only gate, and the
  form lets the person open the address in a new tab.
- A second phone has no receipt. Its registration gets `409 registered`, and the person
  uses the first receipt or asks a maintainer.
- Say "register a Thing" in the app. There is nothing to log in to.

### What `stale` means

To know how a listed Thing is doing, read the whole `index.json` of the registry. Never ask
the intake for one Thing to learn that. `stale` there means that the check of the
**Collection** by the registry fails now, and the last known data is shown. It does **not**
mean that the sensor is silent. A silent sensor can have a good Collection, and a working
one can be stale because its store did not answer.

## The daily job

It runs after the schedule or **Run workflow**, not after a merge. It is three jobs, so
that a hostile Collection is never read where something can sign in.

| Job | Signs in to | Reads a Collection | What it does |
| --- | --- | --- | --- |
| `intake-read` | The Worker | No | Hands over the waiting rows |
| `intake-check` | **Nothing** | **Yes** | Runs the checks of this registry on each row |
| `intake-publish` | The Worker, and GitHub as the App `opensensor-space-bot` | No | Opens at most 5 pull requests in a run, removals first and then the oldest registrations. Reports each one to the Worker at once |

- The result of `intake-check` counts as hostile. `intake-publish` reads the rows from the
  Worker again and takes only how the check of one version of a row ended. The file for
  the pull request must have exactly the values of that row, or the row fails.
- When `intake-check` fails, new Things wait for the next run. Removals go on.
- The jobs hand files over as artifacts. Anyone with a GitHub account can download those of
  a public repository [4]. So they are kept for 1 day and have only public values, the UUID,
  the address and the notes, with the version of the row. **Never** put a contact in one.
- The intake starts after `build`, `store` and `deploy`, so it cannot touch their files.
- The branches are `intake/add-<uuid>` and `intake/remove-<uuid>`. A title has only the
  Thing UUID. The body is a fixed text.
- It never merges and never writes to `main`.
- The log has the UUID and the result, not the errors of a check. To see them, write the
  entry in a file and run `npm run validate -- <file>`.
- When the owner takes a Thing back, its open pull request is closed.
- It removes only entries with `contact_private`. When a maintainer deletes such an
  entry or gives it a public contact, the row and the email address are deleted too.
- When a maintainer closes a removal without merging, the Thing stays listed. The job does
  not open the same removal again by itself.

### How the job proves who it is

GitHub signs a token for the job. The Worker checks the signature with the public keys
of GitHub, the issuer, the audience, the times, the id of this repository, the workflow
file, the branch, the environment `intake` and the event [1]. The App checks the same
kind of token through workload federation [2]. So by default no key is stored for either.

### If the keyless sign in is not available

Workload federation for GitHub Apps is a public preview [2]. If it does not work here, the
**same App** signs in with a private key. The key is the secret `INTAKE_APP_PRIVATE_KEY` of
the environment `intake`, never of the repository. The secret is the switch. While it
exists the action uses only the key, and without it only the keyless sign in [5]. Only the
sign in step of `intake-publish` gets it.

**Start.** In the App choose **Generate a private key** [6]. Then set it and delete the
file, on macOS and Linux with

```sh
gh secret set INTAKE_APP_PRIVATE_KEY -R walkthru-earth/opensensor-registry --env intake < key.pem
rm key.pem
```

**Rotate** once a year, and at once when someone may have seen the key. Generate a second
key in the App, set the secret again, run **Daily**, and when the job is green delete the
old key in the App. A key has no end date, so it works until you delete it there.

**Go back** as soon as the keyless sign in works. Delete the secret and run **Daily**. When
the job is green, make the old key useless. GitHub does not let you delete the last key of
an App [6], so generate a new one, delete its file at once and then delete the old key.

```sh
gh secret delete INTAKE_APP_PRIVATE_KEY -R walkthru-earth/opensensor-registry --env intake
```

## For maintainers

Run these in `intake/`, after `npm ci --ignore-scripts` and `npx wrangler login`. Do not
paste a contact in an issue, a pull request or a chat.

### Look up a contact

```sh
npx wrangler d1 execute opensensor-intake --remote \
  --command "SELECT contact, state, pull FROM registration WHERE thing = '<uuid>'"
```

There is no admin page and no API for this, on purpose.

### Remove without a receipt

People lose receipts, and a new phone has none. This works for each state.

1. **The person asks.** They write to the removal address on the form, with the Thing UUID,
   from the address they registered with. The public issue form **Remove a Thing** also
   works, but nobody may write an email address there.
2. **Look up the contact** with the command above. The state and the pull request are in
   the same answer.
3. **Check the request.** Never act on a request that only claims an address, since the
   sender of a mail can be forged. Write a new mail, not a reply, **from the published
   removal address to the stored address**, with the UUID and a short random word. Wait for
   an answer that comes from that same stored address and has the word. No answer means no
   removal. Never tell the person which address is stored.
4. If the stored address no longer works, or a refused removal has deleted it, ask for a
   proof from the store. The person puts a small file with your word beside
   `collection.json`. If that is not possible either, or someone who lives there asks, the
   maintainers decide together.
5. **Start the removal.** This does what `DELETE` does. The contact is deleted now.

   ```sh
   npx wrangler d1 execute opensensor-intake --remote --command \
     "UPDATE registration SET state = 'removing', contact = NULL, pull = NULL, version = lower(hex(randomblob(8))), changed = unixepoch() WHERE thing = '<uuid>'"
   ```

6. **Run the Daily workflow** or wait for the next day. The job closes an open pull request
   that adds the Thing. If the Thing is listed, it opens one that deletes its file.
7. **Review and merge** that pull request. The next run deletes the row.
8. Answer the person. The Thing UUID, the address and the notes stay in the git history, and
   the database can be restored for 7 days.

If there is no row, the entry was not made by the form or its row is gone. Open a pull
request that deletes `things/<uuid>.yaml` by hand.

The same steps help an owner who gets `409 registered`. When the row is gone, they can
register the Thing again with a new receipt.

### Backup

```sh
npx wrangler d1 export opensensor-intake --remote --output intake-backup.sql
```

The file holds every email address. Keep it encrypted, outside this repository, and
delete it within 7 days, so that the text of the form stays true. After a restore, delete again what people had removed
since.

## Privacy

This is a description of what is built, not legal advice.

- The **publisher** decides about the data. Its name and the removal address are marked
  placeholders in the form, `[[DATA CONTROLLER NAME]]` and `[[REMOVAL ADDRESS]]`, until the
  owner gives them.
- **Cloudflare is the processor.** It hosts the Worker and the database and handles the
  contact for the publisher [8]. The maintainers with access to the Cloudflare dashboard of
  the publisher can read it. So never write that nobody else handles it.
- **IP addresses.** The Worker reads none, stores none and writes no log of requests.
  Cloudflare turns Workers Logs on for a new Worker [9], and `wrangler.toml` turns it off
  here. That does not stop Cloudflare itself. It processes the IP address and other traffic
  data of each visitor to run its network, under its own policy [8].
- **Turnstile** uses the IP address, the TLS fingerprint, the browser name and the site to
  tell people from robots. Cloudflare does that for the publisher, and also for itself, to
  make Turnstile better [10].
- **Never promise that data is deleted at once.** On the free plan D1 can be restored to any
  minute of the last 7 days [7], so a deleted address can come back for that time. A backup
  file must not keep it longer, see above.
- **Never promise that a removal clears everything.** The Thing UUID, the address of the
  Collection and the notes are public from the first daily run after the form was sent, also
  when the Thing is refused. After a pull request they stay in the git history and in copies
  of it.
- **Never promise that we write to the person, or that the address was verified.** Nothing
  sends a mail or checks the address. Someone can type the address of another person, so
  begin a mail with why you write.
- The form states that the data of a registered Thing is published under CC BY 4.0. An app
  does not record that the person saw it.
- The Collection names a place, often a home. That is why the contact is private.
- Turnstile runs only on this page. The site of the registry never loads it, since the
  form in `admin/` keeps a GitHub token there.
- When something fails the Worker writes one fixed text, with no part of the request.

## What can go wrong

| Case | What happens |
| --- | --- |
| Cloudflare is gone or the Worker is down | The form stops and the job `intake-read` fails. The page, the check and all listed Things go on. Delete `INTAKE_URL` to turn the jobs off. The contacts are only in your last backup, which `sqlite3` can read |
| Someone sends a Thing of another person | The receipt of that sender blocks it with `409 registered`. A maintainer looks at the host before each merge, see [CONTRIBUTING.md](../CONTRIBUTING.md#for-reviewers-look-at-the-host), and can delete the row |
| Someone fills the queue | Turnstile is in front of the queue, and 100 waiting rows is the limit for all. New ones get `503 full` until rows are handled or are 14 days old |
| Someone asks if a Thing was sent | Each question needs its own Turnstile check, and the answer names no person |
| A link with a `receipt_hash` comes from a stranger | That stranger could see the state and ask for removal, never the contact. The page tells a person who did not come from an app to close it |
| The repository is renamed | The Worker refuses the job. Change `WORKFLOW_REF` in `wrangler.toml` and the policy of the App |

## Owner setup, once

You need the owner of the GitHub organization, and access to Cloudflare on the free plan. Do it after "Set up the repository" in the README.

**Cloudflare**, in `intake/`.

- [ ] 1. `npm ci --ignore-scripts`, then `npx wrangler login`.
- [ ] 2. `npx wrangler d1 create opensensor-intake`. Put the id in `database_id` in
  `wrangler.toml`.
- [ ] 3. `npx wrangler d1 execute opensensor-intake --remote --file schema.sql`.
- [ ] 4. Choose the host name, `opensensor-intake.<your subdomain>.workers.dev`. Put it in
  `HOSTNAME`, without `https://`.
- [ ] 5. Put the number from `gh api repos/walkthru-earth/opensensor-registry --jq .id` in
  `REPOSITORY_ID`.
- [ ] 6. In the dashboard make a **Turnstile** widget, mode **Managed**, with that host name
  and no other. Put the site key in `public/index.html`. The site key is public.
- [ ] 7. Fill in the data controller and the removal address in `public/index.html`. Have
  the text of the page read by someone who knows the privacy law that applies.
- [ ] 8. `npx wrangler secret put TURNSTILE_SECRET` and paste the secret key. It goes in no
  file. If the Worker does not exist yet, the command offers to make it.
- [ ] 9. `npm run deploy`. It stops while a placeholder is left. Commit the changed files.

**GitHub App.**

- [ ] 10. In the organization register the GitHub App `opensensor-space-bot`. No webhook.
  Repository permissions **Contents** and **Pull requests**, both read and write. It must
  be owned by the organization and private, which GitHub calls **Only on this account** [2]. Make no
  private key.
- [ ] 11. Install it on the repository `opensensor-registry` only.
- [ ] 12. In the App open **Credentials**, **Workload federation**, **New policy** [3].
  Repository `walkthru-earth/opensensor-registry`, workflow file
  `.github/workflows/daily.yml`, branch `main`, selected events `schedule` and
  `workflow_dispatch`, and one more claim, `environment` with the value `intake`.

**Repository.**

- [ ] 13. Make the environment `intake` for `main` only, with the calls of step 3 in the
  README and `intake` as the name. Add no reviewer, since the daily run would wait for one.
- [ ] 14. The ruleset of `main` in the README must be on. Keep the App **off its bypass
  list**, because Contents write could otherwise change `main`.
- [ ] 15. Set the repository variables.

  | Variable | Value |
  | --- | --- |
  | `INTAKE_URL` | `https://` and the host name of step 4, nothing after it |
  | `INTAKE_APP_CLIENT_ID` | The client ID of the App |
  | `INTAKE_BOT_LOGIN` | `opensensor-space-bot[bot]` |

**Try it.**

- [ ] 16. Send a Thing of yours with the form. Keep the receipt. Run the **Daily** workflow.
  A pull request by the bot must open and `Entries` must pass on its own.
- [ ] 17. Read the pull request and the log of the run. Your email address must be in
  neither.
- [ ] 18. Close it, or merge it and then remove the Thing with the receipt.
- [ ] 19. Try to push to `main` with the App, or check in the ruleset that it cannot.

While `INTAKE_URL` is empty the jobs are skipped and nothing else changes.

## Sources

1. https://docs.github.com/en/actions/reference/security/oidc
2. https://docs.github.com/en/actions/how-tos/secure-your-work/security-harden-deployments/workload-federation-in-github-apps
3. https://docs.github.com/en/apps/creating-github-apps/registering-a-github-app/creating-a-workload-federation-policy-for-a-github-app
4. https://docs.github.com/en/actions/how-tos/manage-workflow-runs/download-workflow-artifacts
5. https://github.com/actions/create-github-app-token/tree/acaece7d8da19e4b5d04e168913c70a76932682e, v3.5.0
6. https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/managing-private-keys-for-github-apps
7. https://developers.cloudflare.com/d1/reference/time-travel/
8. https://www.cloudflare.com/privacypolicy/
9. https://developers.cloudflare.com/workers/observability/logs/workers-logs/
10. https://www.cloudflare.com/turnstile-privacy-policy/
