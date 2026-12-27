# Register a Thing with the form

A person who does not use GitHub can register a Thing with one form. A small Cloudflare
Worker keeps the registration in a queue. Once a day a job checks the queue and opens a
pull request for each good Thing. A maintainer merges it, as for any other entry.

The [owner setup](#owner-setup-once) comes first. Facts were checked on 2026-12-25, numbers
like [3] point to the sources at the end.

| Part | Where |
| --- | --- |
| The Worker, its form page and the table | `intake/` |
| The jobs | `intake-read`, `intake-check` and `intake-publish` in `daily.yml`, with `scripts/intake.mjs` |
| The private contacts | Only in D1, the database of the Worker |

The entry the job writes has `contact_private: true` and no contact. For this form the Worker never
opens the submitted address and never signs in to GitHub. It needs one secret, the key
of Turnstile, the check against robots.

The same Worker has a page that opens a pull request at once and asks for no contact. It has a secret
of its own and is in [guest.md](guest.md).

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
| `consent` | The version of the text the person read and accepted, `2026-12-25` for English and `2026-12-25-ar-EG` for Egyptian Arabic. The Worker stores the one that was sent. It accepts only those in [consent.ts](../intake/src/consent.ts) |
| `receipt` | The secret text, see [The receipt](#the-receipt). The form uses it when it makes the receipt itself |
| `receipt_hash` | **Instead of `receipt`**, for a client that keeps the secret. SHA-256 of the receipt text, as 64 lower case hex characters |
| `token` | The Turnstile token |

Give exactly one of `receipt` and `receipt_hash`.
[registration.schema.json](../intake/registration.schema.json) has the rules of all fields.

| Answer | Meaning |
| --- | --- |
| `202` | Stored, the state is `waiting`. A repeat with the same receipt gives the same answer |
| `400 input` | `fields` names the wrong fields, never their values |
| `403 origin` | Not sent from the form page |
| `403 challenge` | Turnstile did not accept the token. A token works once, so a repeat needs a new one |
| `429 slow` | Too many requests from this client. Nothing was read or changed. Wait a minute, then send the same again. The Turnstile token was not used |
| `409 registered` | This Thing was sent with another receipt, for example from an older phone. Use that receipt, or ask a maintainer, see [Remove without a receipt](#remove-without-a-receipt) |
| `409 in_review` | It is in review, listed or being removed. Nothing was changed. Read the state with the receipt |
| `503 full` | The queue takes no more now. Try again in a day or two |
| `503 try again later` | The error is `try again later`. Sending the same again is safe |

An error is `{"error": "<word>"}`.

The Worker checks the rate limit first, then the `Origin` header, then the shape and the size,
then Turnstile, and only then it asks the database. So every answer about a stored Thing needs a
passed Turnstile check.

**A repeat.** While a Thing is `waiting` or `refused`, the same receipt sends it again and all
values are replaced. In every other state the answer is `409 in_review`. The Worker never
compares what was sent with what is stored, and no answer says whether they are equal. The
person who holds a receipt is not always the person who typed the contact, so an answer
that differs could tell one the contact of the other.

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
Both count for the same rate limit as `POST`, and it is checked before the receipt. So both can
answer `429` with `{"error": "slow"}`. That says nothing about the Thing, and nothing was changed.
Keep the receipt and the last known state, and wait a minute before the next try. Both can also
answer `503` with `try again later`.
`DELETE` gives `202` and the state `removing`, whatever the state was before.

```json
{ "thing": "3f2b9c1e-6a7d-4e58-9b1c-2d4f6a8e0c13", "state": "review", "pull_url": "https://github.com/walkthru-earth/opensensor-registry/pull/7" }
```

| State | Meaning | Row kept | Contact kept |
| --- | --- | --- | --- |
| `waiting` | The daily job has not accepted it yet. A store that gives no answer is tried again each day. With `second_look` a check failed, see below | Until its turn, until the check failed on two days, or until the store was silent on 14 days in a row on which the check ran | Yes |
| `review` | The check passed and the pull request is open, see `pull_url` | Until it is merged or closed | Yes |
| `listed` | The pull request was merged | While the entry exists | Yes, unless it was deleted before |
| `outdated` | An older version of what the owner sent is listed, since its pull request was merged after a newer one was sent. To change it, remove it and send it again | While the entry exists | Yes, unless it was deleted before |
| `replaced` | The Thing is listed with an entry that is not the one of this registration, for example after a maintainer changed its address or made its contact public. The receipt cannot remove it. Ask a maintainer. It turns back when the listed entry is there again | While the Thing has an entry | Yes, unless it was deleted before |
| `refused` | The check failed on two days, the store was silent on 14 days, a maintainer closed the pull request, or the Thing has an entry already | 14 days | **Deleted** |
| `removing` | Removal was asked. If the Thing is listed, a pull request takes the entry out | Until the daily job sees that the entry is not on main | **Deleted** |

**A second look.** One failed check refuses nothing. The row stays `waiting` with its contact,
and the answer of `GET` has one more field, `"second_look": true`. When the check fails again
on a later day, the row becomes `refused`. A good check in between clears the first failed
one, and so does sending the Thing again. Several runs on one day count as one day. A day on
which the store was silent or the check had no time counts as nothing here. In every other case
the field is missing.

A failed check is an answer of the store, so the 14 silent days start again after it. A silent day
does not clear a failed check, also while a pull request is open. So a row that only fails or is
silent still has an end.

A pull request that is open while the row waits stays open after the first failed check and is
closed with the refusal. When a maintainer closes it, the next run makes the row `refused`. When the
owner sends the same values again while the job opens a pull request, it stays open for them.

**The limit of this.** A good check is stored by a report to the Worker, also when GitHub gives
an error. If the job `intake-publish` does not run or cannot reach the Worker, nothing can be
stored. Then a failed check before that day still counts, unless a pull request was opened on that
day.

After a finished removal `GET` gives `404`. So a `404` after `removing` means that the row is gone.
That is the same as no entry, except after a maintainer deleted the row by hand. A `replaced`
row says that it still has one. The Worker never says that a Thing is removed, since it cannot
see `main`. Only the daily job can, and it ends the row then.

The contact is deleted when the owner asks for removal, when the Thing is refused and when the
row ends. No other change deletes it, since a state can turn back and a deleted address cannot.

A row counts as listed while the entry on main has the Collection address that the row listed
and a private contact.
Other notes by a maintainer change nothing. The days are in
one place, `SILENT_DAYS` and `KEEP_REFUSED` in `scripts/lib/intake.mjs`, and only the daily job
ends a row by its age. When a maintainer closes a removal without merging, the state goes back
to `listed` or `outdated`, with that pull request as `pull_url` and without a contact. The
owner can ask again.

**The state follows what is on `main`.** A report of the job can be lost, and a maintainer can
reopen a refused pull request and merge it. So each run compares the rows with the entries
on `main` and with the pull requests of the job. A `waiting` or `refused` row whose pull
request was merged becomes `listed`, or `outdated` when the owner has sent other values since,
and a `refused` one that is open again becomes `review`.

**One case this cannot see.** The owner sends other notes while the job opens a pull request, the
answer of GitHub or of the Worker is lost, and a maintainer merges before the next run. The row
becomes `listed` and not `outdated`, and `main` has the older notes. The job reads it like notes
that a maintainer changed before the merge, since neither the row nor the pull request says for
sure who wrote them. The owner can remove the Thing and send it again.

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
   that the row is gone, so delete the receipt then. That is the same as no entry, except after
   a maintainer deleted the row by hand. While the state is `replaced` the receipt
   cannot remove the Thing, but keep it, since the state can turn back.

For both.

- **The language.** Add `lang` with the language that the app shows, as a tag like `ar` or `ar-EG`. It is
  optional. Without it the form follows the browser, and with one it does not have it is in English.
  A reload starts with the language of the browser again, since the page keeps nothing of the link.
  The person can change it on the page, see [languages.md](languages.md#how-the-form-chooses).

  ```text
  https://<intake host>/#thing=<uuid>&collection=<address>&lang=ar
  ```
- The fragment has `thing`, `collection`, `receipt_hash` and `lang`, and nothing else. Encode each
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
the intake for one Thing to learn that. `stale` there means that the
**Collection** or the store did not pass the check of the registry, and the last known data is
shown. It does **not** mean that the sensor is silent. A silent sensor can have a good
Collection, and a working one can be stale because its store did not answer.

## The daily job

It runs after the schedule or **Run workflow**, not after a merge. It is three jobs, so
that a hostile Collection is never read where something can sign in.

| Job | Signs in to | Reads a Collection | What it does |
| --- | --- | --- | --- |
| `intake-read` | The Worker, to read only | No | Hands over the waiting rows |
| `intake-check` | **Nothing** | **Yes** | Runs the checks of this registry on each row |
| `intake-publish` | The Worker, and GitHub as the App `opensensor-space-bot` | No | Opens at most 5 pull requests in a run, removals first and then the oldest registrations. Reports each one to the Worker at once |

- **Nothing that `intake-check` hands over may decide a removal, a state of a listed row or the
  deletion of its contact.** Its result counts as hostile. `intake-publish` reads the rows from the
  Worker again and takes only how the check of one version of a waiting row ended. False words
  on two days can at worst refuse a good Thing, which its owner can send again. One false word
  can open a pull request that the check **Entries** looks at again. The job checks each value
  of a row against a strict pattern and writes the file for the pull request itself.
- `intake-check` looks at the Collection only and not at the
  [store](../README.md#the-check-of-the-store). A full queue of 100 rows runs in 13 rounds of 8.
  With the longest time for each row that is 13 times 100 seconds, about 22 minutes, and the
  job has 25 for it and 35 in all. The store would add 90 seconds to each round, which makes
  about 41 minutes. The check **Entries** of the pull request looks at the store.
- `intake-publish` reads each entry itself from `main`, with the small reader in
  `scripts/lib/entry-reader.mjs`. That is not a second copy of the entry check. It only reads, and it
  knows one key on each line, with a plain or quoted value and comments. Any other form makes
  the row wait and changes nothing, and the log says so. A folder in the place of the file does
  the same. This is about the entry only. A waiting row still ends when the check of its
  Collection fails on two days or its store is silent on 14 days. One row does not end that way.
  When a pull request of the row was merged and the job cannot read the entry on `main`, or the
  one that pull request put there, the row stays `waiting`. To let a row go on, write the entry
  in the simple form. When the merged pull request itself had the other form, remove the entry
  by hand.
- When `intake-check` fails, or its result is missing or broken, new Things wait for the next run.
  Removals go on.
- The jobs hand files over as artifacts, and anyone can read those of a public repository [4].
  So they are kept for 1 day, the shortest time there is, and hold only what the next job
  needs. `queue.json` has the UUID, the version of the row and the address. `result.json` has
  the UUID, the version and one word. **Never** put a contact or notes in one.
- **The queue.** At most 100 rows wait and a run opens at most 5 pull requests, so the last
  of 100 good rows gets its turn after 20 runs. Removals come first and can make that longer.
  A good row has no end while it waits. Only a day on which the check ran and the store gave
  no answer counts as silent, and a good answer starts the count again. A row that the check
  had no time for waits, and that day does not count. So neither a full queue nor a gap in the
  daily runs ends a row.
- The intake starts after `build`, `store` and `deploy`, so it cannot touch their files. All runs
  of **Daily** wait for each other, so a Thing that is merged while the intake jobs run waits at
  most 55 minutes for them.
- The branches are `intake/add-<uuid>` and `intake/remove-<uuid>`. A title has only the
  Thing UUID. The body is a fixed text.
- It never merges and never writes to `main`.
- The log has the UUID and the result, not the errors of a check. To see them, write the
  entry in a file and run `npm run validate -- <file>`.
- When the owner takes a Thing back, its open pull request is closed.
- **It opens a removal only for an entry that matches what the same row listed.** The row keeps
  the number of the pull request that listed it and the Collection address that pull request put
  on main. If that report was lost, the job takes them from a merged pull request on the branch
  of the Thing that is not older than the row. The row counts as the owner of the entry when the
  entry on main has that same address and a private contact. It does not matter who wrote the
  entry, so this also covers one that a maintainer changed or added by hand. When the address
  differs or the contact is public, no removal is opened and the state becomes `replaced`. A row
  that listed nothing removes nothing. When the entry is gone, the row is deleted too.
- When a maintainer closes a removal without merging, the Thing stays listed. The job does
  not open the same removal again by itself.

### How the job proves who it is

GitHub signs a token for the job. The Worker checks the signature with the public keys
of GitHub, the issuer, the audience, the times, the id of this repository, the workflow
file, the branch, the environment and the event [1]. It keeps those keys for 10 minutes and asks
for them at most every 30 seconds. After a `401` the job asks once more, 35 seconds later and at
most 5 times in a run. The App checks the same
kind of token through workload federation [2]. So by default no key is stored for either.

The two jobs have an environment each. With `intake-read` a job can only read the rows, and
the App does not trust it. Only `intake` can report to the Worker and sign in as the App.

### If the keyless sign in is not available

Workload federation for GitHub Apps is a public preview [2]. If it does not work here, the
**same App** signs in with a private key. The key is the secret `INTAKE_APP_PRIVATE_KEY` of
the environment `intake`, never of the repository. The secret is the switch. While it
exists the action uses only the key, and without it only the keyless sign in [5]. Only the
sign in step of `intake-publish` gets it.

**Start.** In the App choose **Generate a private key** [6]. Then set it and delete the
file, on macOS and Linux with

```sh
gh secret set INTAKE_APP_PRIVATE_KEY -R walkthru-earth/opensensor-registry --env intake < "$HOME/Downloads/opensensor-space-bot.pem"
rm "$HOME/Downloads/opensensor-space-bot.pem"
```

Give the file that name in the download folder. **Never** put it in a folder of a repository.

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
   When the state becomes `replaced`, the entry is not the one of this row, so check who it
   belongs to and delete its file by hand if that is right.
7. **Review and merge** that pull request. The next run deletes the row.
8. Answer the person. The Thing UUID, the address and the notes stay in the git history, and
   the database can be restored for 7 days.

If there is no row, the entry was not made by the form or its row is gone. Open a pull
request that deletes `things/<uuid>.yaml` by hand.

The same steps help an owner who gets `409 registered`. When the row is gone, they can
register the Thing again with a new receipt.

When a Thing goes to another owner and keeps its address, ask a maintainer with access to the
Cloudflare dashboard to delete the old row, since that row can still remove the entry. Delete it
when no **Daily** run is in progress, and afterwards close by hand any open removal pull request
of that Thing. The old owner then gets `404` with the receipt, while the entry stays.

```sh
npx wrangler d1 execute opensensor-intake --remote --command \
  "DELETE FROM registration WHERE thing = '<uuid>'"
```

### Backup

```sh
(umask 077 && mkdir -p "$HOME/opensensor-intake-backup")
npx wrangler d1 export opensensor-intake --remote --output "$HOME/opensensor-intake-backup/intake.sql"
```

The file holds every email address. It must stay **outside of any repository**, encrypted,
and in no folder that is synced or shared. Delete it within 7 days, so that the text of the
form stays true. After a restore, delete again what people had removed since.

```sh
rm "$HOME/opensensor-intake-backup/intake.sql"
```

### Turn the intake off

Delete the variable `INTAKE_URL`, and the jobs stop. Rows do not end without the daily job, so
then delete what is left of the contacts too.

```sh
npx wrangler d1 execute opensensor-intake --remote --command "UPDATE registration SET contact = NULL"
```

Take the form offline as well, so that nobody sends a new one.

## Privacy

This is a description of what is built, not legal advice.

- The **publisher** decides about the data. It is Walkthru.Earth, and the removal address is
  `hi@walkthru.earth`. The form names both.
- **Cloudflare is the processor.** It hosts the Worker and the database and handles the
  contact for the publisher [8]. Only the registry maintainers, and Cloudflare that stores it
  for us, can read the contact. The form says the same, and a test compares both. Of the
  maintainers it is those with access to the Cloudflare dashboard of the publisher.
- **IP addresses.** The Worker reads the address of the visitor from the header
  `cf-connecting-ip`, only for the rate limit. It gives the binding `LIMITER` the whole IPv4
  address, or the first 64 bits of an IPv6 address, and Cloudflare counts with that. The Worker
  does not store the address, does not send it to Turnstile and writes no log of requests.
  Cloudflare turns Workers Logs on for a new Worker [9], and `wrangler.toml` turns it off here.
  That does not stop Cloudflare itself. It processes the IP address and other traffic data of
  each visitor to run its network, under its own policy [8].
- **Turnstile** uses the IP address, the TLS fingerprint, the browser name and the site to
  tell people from robots. Cloudflare does that for the publisher, and also for itself, to
  make Turnstile better [10].
- **Never promise that data is deleted at once.** On the free plan D1 can be restored to any
  minute of the last 7 days [7], so a deleted address can come back for that time. A backup
  file must not keep it longer, see above.
- **Never promise that a removal clears everything.** The Thing UUID and the address of the
  Collection are public from the first daily run after the form was sent, also when the Thing
  is refused. The notes are public with the pull request. After it all three stay in the git
  history and in copies of it.
- **Never promise that we write to the person, or that the address was verified.** Begin each
  mail with why you write, since the reader may not know the registry.
- The form states that the data of a registered Thing is published under CC BY 4.0. An app
  does not record that the person saw it.
- The Collection names a place, often a home. That is why the contact is private.
- Turnstile runs only on this page. The site of the registry never loads it, since the
  form in `admin/` keeps a GitHub token there.
- When something fails the Worker writes one fixed text, with no part of the request.

## What must hold

| Case | What is required |
| --- | --- |
| Cloudflare is gone or the Worker is down | The form stops and the job `intake-read` fails. The page, the check and all listed Things go on. Delete `INTAKE_URL` to turn the jobs off. The contacts are only in your last backup, which `sqlite3` can read |
| Someone sends a Thing of another person | A maintainer must look at the host before each merge, see [CONTRIBUTING.md](../CONTRIBUTING.md#for-reviewers-look-at-the-host). A maintainer may delete the row, and the owner then registers |
| Many requests | The rate limit of step 10 below comes first, then the origin, shape and size, and Turnstile before the database. The number of waiting rows has a limit |
| Someone asks if a Thing was sent | Each answer about it needs a passed Turnstile check or the receipt, and no answer has a contact |
| A link has a `receipt_hash` | The page must tell the person to close it when they did not come from their app. The receipt gives the state and the removal and never the contact |
| The repository is renamed | The Worker refuses the job. Change `WORKFLOW_REF` in `wrangler.toml` and the policy of the App |

## Owner setup, once

You need the owner of the GitHub organization, and access to Cloudflare on the free plan. Do it
after "Set up the repository" in the README.

**Cloudflare**, in `intake/`.

- [ ] 1. `npm ci --ignore-scripts`, then `npx wrangler login`.
- [ ] 2. `npx wrangler d1 create opensensor-intake`. Put the id in `database_id` in
  `wrangler.toml`.
- [ ] 3. `npx wrangler d1 execute opensensor-intake --remote --file schema.sql`. It does not change a
  table that exists. One made from an older `schema.sql` must be deleted and made again, and that
  deletes all registrations.
- [ ] 4. Choose the host name and put it in `HOSTNAME`, without `https://`. We use the
  `workers.dev` address of the Worker, so no zone at Cloudflare is needed. For a host name of
  your own the zone must be at Cloudflare. Then set `workers_dev = false`, so that the form has
  one address, and add this line below it [12].

  ```toml
  routes = [{ pattern = "<host name>", custom_domain = true }]
  ```
- [ ] 5. Put the number from `gh api repos/walkthru-earth/opensensor-registry --jq .id` in
  `REPOSITORY_ID`.
- [ ] 6. In the dashboard make a **Turnstile** widget, mode **Managed**, with that host name
  and no other. Put the site key in `public/index.html`. The site key is public.
- [ ] 7. Check that mail to the removal address in `public/index.html` reaches you. Have
  the text of the page read by someone who knows the privacy law that applies.
- [ ] 8. `npx wrangler secret put TURNSTILE_SECRET` and paste the secret key. It goes in no
  file. If the Worker does not exist yet, the command offers to make it.
- [ ] 9. `npm run deploy`, and never `wrangler deploy` alone, since only this one writes
  `public/lang/index.json`, the list of languages of the form. It stops while a placeholder is left or a file of the
  look is not the one in `brand/`, see [brand.md](brand.md), or a language file is wrong,
  see [languages.md](languages.md). Commit the changed files.

- [ ] 10. **The rate limit must work before the form goes live.** It is the binding `LIMITER` in
  `wrangler.toml`, 20 requests in 10 seconds for each client on every path that starts with
  `/v1/registrations`. One IPv4 address counts as one client, and one IPv6 /64 counts as one
  client. The limit leaves out `/v1/job`, since the daily job sends many reports in a row.
  Cloudflare counts in each of its locations on its own and calls the limit approximate [11]. To
  test it, send requests with a wrong receipt for about 20 seconds and look for `429`.

**GitHub App.**

- [ ] 11. In the organization register the GitHub App `opensensor-space-bot`. No webhook.
  Repository permissions **Contents** and **Pull requests**, both read and write. It must
  be owned by the organization and private, which GitHub calls **Only on this account** [2]. The daily job
  needs no private key. [guest.md](guest.md#owner-setup) needs one.
- [ ] 12. Install it on the repository `opensensor-registry` only.
- [ ] 13. In the App open **Credentials**, **Workload federation**, **New policy** [3].
  Repository `walkthru-earth/opensensor-registry`, workflow file
  `.github/workflows/daily.yml`, branch `main`, selected events `schedule` and
  `workflow_dispatch`, and one more claim, `environment` with the value `intake`. Never add
  `intake-read` there.

**Repository.**

- [ ] 14. Make the two environments `intake-read` and `intake`, each for `main` only. Use the
  calls of step 3 in the README with `for E in intake-read intake`. Add no reviewer, since the
  daily run would wait for one. Only `intake` may ever hold the key of the App.
- [ ] 15. The ruleset of `main` in the README must be on. Keep the App **off its bypass
  list**, because Contents write could otherwise change `main`.
- [ ] 16. Set the repository variables, only after steps 3 and 9. The table and the Worker must be
  live first, since the job accepts a row only when it has all the fields the job knows.

  | Variable | Value |
  | --- | --- |
  | `INTAKE_URL` | `https://` and the host name of step 4, nothing after it |
  | `INTAKE_APP_CLIENT_ID` | The client ID of the App |
  | `INTAKE_BOT_LOGIN` | `opensensor-space-bot[bot]` |

**Try it.**

- [ ] 17. Send a Thing of yours with the form. Keep the receipt. Run the **Daily** workflow.
  A pull request by the bot must open and `Entries` must pass on its own.
- [ ] 18. Read the pull request and the log of the run. Your email address must be in
  neither.
- [ ] 19. Close it, or merge it and then remove the Thing with the receipt.
- [ ] 20. Try to push to `main` with the App, or check in the ruleset that it cannot.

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
11. https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/
12. https://developers.cloudflare.com/workers/configuration/routing/custom-domains/
