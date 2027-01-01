# The desk, a place with one button

> **The desk is closed on both sides**, and nothing uses it yet. The button in the app and the daily check of these Things come later.

A Thing with no store can get [a place in the shared store](hosting.md) without a GitHub account and without a maintainer. The app opens a page, a person reads what becomes public and says yes, and the app gets the key of the board once.

```mermaid
sequenceDiagram
  participant A as App
  participant P as Page in the browser
  participant D as desk/
  participant G as gateway/, inner side
  A->>A: make a receipt, 32 random bytes, and keep it
  A->>P: open the page with the UUID and the SHA-256 of the receipt
  P->>D: the yes, with the answer of Turnstile
  D->>G: keep a pass for one hour
  A->>D: UUID and receipt
  D->>G: one key, when all is right
  G-->>A: the key, through the desk
```

| Part | File |
| --- | --- |
| The Worker and its three paths | `desk/src/index.ts` |
| Whether a UUID is public already | `desk/src/known.ts` |
| The page, one for each language | `desk/page.mjs` and `desk/public/desk.js`, texts in the group `desk` of [the language files](languages.md) |
| The settings of both sides | `desk` in `places.json`, read by `scripts/lib/desk.mjs`. `desk/desk.mjs` makes the files for wrangler from it at each start |
| The inner side | `gateway/src/desk.ts`, the export `Desk` of the gateway. It has no public address |
| The tables | `gateway/migrations/0003_desk.sql` |

## Who can read the master secret

**The Worker in `gateway/` and no other, the same as before.** It needs the secret for each file, to check the signature of the board, and it makes the new key from the same secret. So nothing gets a copy.

| | `gateway/` | `desk/` | `intake/` |
| --- | --- | --- | --- |
| Master secret | Yes | No | No |
| Key of source.coop | Yes | No | No |
| The database | Yes | No, it asks the gateway | No |
| Key of the GitHub App | No | No | Yes |
| Secret key of its own Turnstile widget | No | Yes | Yes |
| A new key of a board | Makes it | Passes it on once and keeps nothing | Never |

Both gateways have a master secret of their own, and each desk is bound to the gateway of its side.

## The link and the two requests

```
https://place.opensensor.space/#thing=<uuid>&receipt=<SHA-256 of the receipt as 64 hex digits>&lang=<en or ar-EG>
```

The receipt is 32 random bytes as base64url, which are 43 characters. The hash is of these characters. What stands behind `#` goes to no server. The page takes it out of the address before Turnstile starts.
Without `lang` the languages of the browser count, and the whole tag counts before the language alone.

After the page the app asks for the key. It is a request of the app itself and not of a web page, so there are no CORS headers.

```
POST /v1/key
{ "thing": "<uuid>", "receipt": "<the receipt>" }
```

| Answer | What it means | What the app does |
| --- | --- | --- |
| 200 `{ "secret": "..." }` | The key, this once | Give it to the board and forget it |
| 403 `refused` | There is no key for this request. It never says why | Say that it did not work. Opening the page again is safe |
| 400 `input` | The request is not right | A fault of the app |
| 429 `slow` | More than 20 requests in 10 seconds from one address | Wait |
| 503 `again` | The gateway, the database or a public list gave no answer | Try again within the hour. The pass stays |

The page uses `GET /v1/state` and `POST /v1/pass`. Each answer has `cache-control: no-store`.

## What holds

- **One key for one yes.** The conditions and the change are one question to the database, and the same change takes each pass of the Thing away. So of many requests at the same moment one gets the key.
- **A Thing that has a place gets no second key here.** That counts for a line in `hosted.json`, a line in the database that a board used, an entry in the registry and a file in the shared store.
- **When the answer with the key got lost**, the same phone can go to the page again. It gets a new key and the old one ends. This works until the board has sent its first file. After a day without one, another phone can have the place too.
- **The version of a new key is the time**, so it is above each one that the Thing had in `hosted.json` before. A deploy and CI refuse a version there from a time that is still to come.
- **The page says the same for each UUID**, and the app hears one refusal for all reasons. The gateway also says the same about a Thing of the database as about one it does not know, until the signature is right. Only a person who said yes on the page, and then asks with the receipt, hears whether there is a key.
- **The key is in no log, no address, no error text and no count.** Both Workers log fixed words only, the request log of Cloudflare is off, and the page never sees the key.
- **25 places a day**, `NEW_PLACES` in `gateway/wrangler.toml` for both sides, and 500 people who said yes and did not get their key yet.
- The desk reads two things outside, `index.json` of the registry and the public list of the shared store, and only after a yes. When one of them gives no answer, nobody gets a key. The gateway still never reads the store.
- **Development refuses a Thing of production**, since its desk looks at the lists and stores of both sides. Production does not look at tests.

**What is kept.** One line for each Thing with the UUID, the version of its key, the SHA-256 of the receipt, the time and the number of the notice that was on the page. No name, no address of a person or a network, and no key. A pass that was not used goes with the next yes after its hour. So the record says what was agreed
to and when, and it cannot say by whom. The app shows the page in the browser of the phone, so Cloudflare sees the address of the network there, as with each page.

**A new text of the notice** needs a new number in `desk/src/notice.ts`. A test holds the two together.

**To end a place**, a Thing of the database gets [the state](hosting.md#the-four-states) `ended`. A Thing in `hosted.json` is never looked up there, so a state does nothing for it. That one ends only as in [End the key of one Thing](hosting.md#end-the-key-of-one-thing).

## Owner setup

Do development first, all four steps, and production later. **Nothing opens by a deploy.** The button needs the app, and production stays closed until the app and the daily check of these Things are there.

1. **Make a Turnstile widget** in the dashboard of Cloudflare, mode Managed, with the one host name of this side. Each side has its own.

   | Side | Host name |
   | --- | --- |
   | Development | `place-dev.opensensor.space` |
   | Production | `place.opensensor.space` |

   Its site key is public and goes into `sitekey` of the same side in `places.json` with a pull request. Its secret key goes nowhere but into step 3.
   *Check.* `npm run check` in `desk/` ends well. *Way back.* Delete the widget.
2. **Deploy**, first the gateway and then the desk. Production needs `main` with that pull request merged.

   ```sh
   (cd gateway && npm ci --ignore-scripts && npm run deploy:dev)
   (cd desk && npm ci --ignore-scripts && npm run deploy:dev)
   ```

   For production it is `deploy` in both. *Check.* The page opens at the host name and says that no new Things can come in. *Way back.* `npm run delete:dev` in `desk/`. For production delete the Worker `opensensor-desk` in the dashboard. Keys that were given go on.
3. **Set the secret key**, in `desk/`. The command asks for it and does not show it.

   ```sh
   npm run secret:dev
   ```

   For production it is `npm run secret`. *Check.* It says that the secret was uploaded.
4. **Open or close**, in `gateway/`. It counts from the next request on, with no deploy.

   | | Open | Close |
   | --- | --- | --- |
   | Development | `npm run desk:open:dev` | `npm run desk:close:dev` |
   | Production | `npm run desk:open` | `npm run desk:close` |

   *Check.* It says `The desk of`, the host name of the gateway and `is open` or `is closed`. Closing stops new places only. Boards that have one go on.

The rate rule of the domain counts each address over all its hosts, [hosting.md](hosting.md#the-rules-of-the-domain). The page has few files, so it fits into that.

## What was tested

On 2027-01-01, on a computer.

- `npm test`, with the code of both Workers together and the real tables.
- `npm run test:local` in `desk/` for both sides. Both Workers ran in the local runtime of Cloudflare with the real D1 and the real binding between them. Turnstile and the lists outside were a stand in. The desk was closed, then open by its command, six requests at once got one key, and then it was closed again.
- The page in Chrome, in English and in Arabic, with no Turnstile on it.

**Not tested.** All of it at Cloudflare, a real Turnstile widget, a phone, the app, and a board with such a key. No native speaker has read the Arabic.
