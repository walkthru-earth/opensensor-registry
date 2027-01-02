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
  A->>P: open the page with one SHA-256 of the UUID and the receipt
  P->>D: the yes, with the answer of Turnstile
  D->>G: keep the yes for one hour
  A->>D: UUID and receipt
  D->>G: one key, when all is right
  G-->>A: the key, through the desk
```

| Part | File |
| --- | --- |
| The Worker and its five paths | `desk/src/index.ts` |
| Whether a UUID is public already | `desk/src/known.ts` |
| The two pages in each language, one for a fixed sensor and one [for trips](#a-sensor-that-moves) | `desk/page.mjs` and `desk/public/desk.js`, texts in the groups `desk` and `moving` of [the language files](languages.md) |
| The settings of both sides | `desk` in `places.json`, read by `scripts/lib/desk.mjs`. `desk/desk.mjs` makes the files for wrangler from it at each start |
| The inner side | `gateway/src/desk.ts`, the export `Desk` of the gateway. It has no public address |
| The tables | `gateway/migrations/0003_desk.sql` and `0009_trips.sql` |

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
https://place.opensensor.space/#proof=<64 hex digits>&end=<4 characters>&lang=<en or ar-EG>
```

- `proof` is the SHA-256 of the UUID, a dot and [the receipt](#what-the-app-does), as text. **The link has no UUID**, so a browser keeps none.
- `end` has the last four characters of the UUID. The page shows them, so a person can compare them with the app. A UUID is public after the first upload, and then four characters can be enough to find it in the public list. So the history of that browser can tell which sensor was set up there.
- `lang` opens the page in that language. Without it the languages of the browser count, and the whole tag counts before the language alone.

What stands behind `#` goes to no server. The page takes it out of the address before Turnstile starts.

The page uses `GET /v1/state` and `POST /v1/pass`, and the app `POST /v1/key` and, [when it wants](#what-the-app-does), `GET /v1/state`. Each answer has `cache-control: no-store`. For a yes the desk keeps one value, **the SHA-256 of `proof`, a dot and `end`**. The app sends the UUID and the receipt, and the desk makes the same value from them. So a yes fits only the Thing whose four characters were on the page, and only who has the receipt can use it.

## What the app does

Not built yet. This is the contract for `opensensor-space-mobile`. Names such as `up.on` and the pages are those of the [protocol of the board](https://github.com/walkthru-earth/opensensor-space-firmware/blob/main/docs/shared/ble-sync-protocol.md#upload-target).

**The places.** Each build of the app, a release too, knows both sides, and the person picks one from a list. **Production is the public network and is picked at the start in each build.** Development is for tests, its data can go at any time and it comes into no public list, so the list says that. All of it is in the code and comes from no server.

The choice comes before step 1 and decides every address and setting below, which are all from one column and never mixed. The app keeps the side together with the receipt, and the steps go on with that side also when the choice changes in between. `https://place.opensensor.space` below stands for the desk of the chosen side.

| | Production | Development |
| --- | --- | --- |
| The desk | `https://place.opensensor.space` | `https://place-dev.opensensor.space` |
| `up.kind` | `s3` | `s3` |
| `up.s3.flavor` | `generic` | `generic` |
| `up.endpoint` | `https://upload.opensensor.space` | `https://upload-dev.opensensor.space` |
| `up.s3.style` | `path` | `path` |
| `up.s3.region` | `us-west-2` | `us-west-2` |
| `up.s3.bucket` | `walkthru-earth` | `walkthru-earth` |
| `up.prefix` | `opensensor-space/dev` | `opensensor-space-dev/dev` |
| `up.public_endpoint` | `https://data.source.coop` | `https://data.source.coop` |
| `up.s3.key_id` | The UUID | The UUID |
| `up.host_name` | `Source Cooperative` | `Source Cooperative` |
| `up.host_url` | `https://source.coop/walkthru-earth/opensensor-space` | `https://source.coop/walkthru-earth/opensensor-space-dev` |
| `up.source_url` | `https://registry.opensensor.space/#<uuid>` | `https://github.com/walkthru-earth/opensensor-registry/blob/main/docs/environments.md` |

`up.create_only` stays `auto`. A test compares this table with the settings of both gateways.

**When the button is there.** Page 1 of the board says `thing.mobility` `fixed` and has a `location.cell`, and page 9 has `public_endpoint`, which an old firmware does not. A sensor that moves needs [a yes of another kind](#a-sensor-that-moves).

**Is there a place now.** When a person opens the upload card, the app may ask `GET https://place.opensensor.space/v1/state`, with nothing in the request, so no UUID, no receipt and nothing else that tells one phone from another. When `state` is `open` it shows the button. The answer also has `moving`, which is [for trips](#a-sensor-that-moves) alone. For `full` it says that all places of today are given and that new ones come after midnight in UTC. For a sensor that has not started yet it shows nothing new for `closed`, for any other answer and for none, and the card stays as it is without the desk. It asks once each time the card opens. **While the card stays open it asks once more when [the next visit](#when-the-app-offers-the-page-again) is due**, by itself and with nothing in that request either. That is once for each visit that comes due, whatever the answer is, and never again and again, also not after a lost answer or a lost Bluetooth link. The limit of 20 requests in 10 seconds from one address counts here too. A person who said yes already goes on with step 3, whatever this answer is.

1. **Make a receipt.** 32 bytes from the secure random source of the phone, as base64url with no `=`, which are 43 characters. **One for each UUID and side, kept as step 5 says and used again for each new try.** With another one the desk gives no key until a day has passed, and none at all once a board used the key. Keep it with the UUID and the side in the encrypted store of the phone, marked as never in a backup and never on another phone.
2. **Open the link in the browser of the phone**, and never in a web view, since the app must not see that page. Write the UUID in small letters. Open `/ar-EG/` for Arabic and `/` for English, both with `lang`, so the page does not load twice. Show the same four characters in the app.

   | | For a test |
   | --- | --- |
   | UUID | `123e4567-e89b-12d3-a456-426614174000` |
   | Receipt | `AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8` |
   | Link | `https://place.opensensor.space/ar-EG/#proof=bb8df6b0d537e83c96c590e49413eb1399215ddb9cf6f2ac17e43e4bf9217ab3&end=4000&lang=ar-EG` |

3. **Ask for the key when the person comes back.** The page does not open the app, so the app asks when it is in front again, and also by a button. It is a request of the app itself and not of a web page, so there are no CORS headers. Wait up to 60 seconds for the answer, and never send two at the same time.

   ```
   POST https://place.opensensor.space/v1/key
   content-type: application/json

   { "thing": "<uuid>", "receipt": "<the receipt>" }
   ```

   An error is an object with one word, such as `{ "error": "refused" }`. An answer that is not in this table, or that is no JSON, is the same as a 503.

   | Answer | What it means | What the app does |
   | --- | --- | --- |
   | 200 `{ "secret": "...", "for": "fixed" }` | The key, this once. `for` says for which place it is, `fixed` or `trips` | Go on with step 4, which begins with `for` |
   | 403 `refused` | There is no key for this request now. It never says why | Do what [the one rule](#when-the-app-offers-the-page-again) says |
   | 400 `input` | The request is not right | A fault of the app |
   | 429 `slow` | More than 20 requests in 10 seconds from one address | Wait a minute |
   | 503 `again`, or no answer | The gateway, the database or a public list did not answer in time. A key can have been made, and its answer got lost | Ask again within the hour of the yes, with longer and longer waits. When that ends with `refused`, do what [the one rule](#when-the-app-offers-the-page-again) says |

4. **Look first for which place the key is.** The desk of development has [a page for trips](#a-sensor-that-moves) too, and the last yes counts, whichever page it was on. So the app looks at `for` after each key and before the board gets it.

   | `for` | On the way to a fixed place | On the way to trips |
   | --- | --- | --- |
   | `fixed` | It gives the key to the board | It gives the key to the board too, with the upload off. No yes for trips runs, so it offers the page for trips again, by [the one rule](#when-the-app-offers-the-page-again). A yes there brings the time and needs no other key |
   | `trips` | It gives this key to no board and forgets it. It sends nothing to the board and turns no upload on. Then it offers the page for a fixed sensor again, by [the one rule](#when-the-app-offers-the-page-again). A yes there brings the next key and ends the yes for trips | It goes on with [the steps for trips](#a-sensor-that-moves) |
   | Not there, or another word | On development it asks as below. Production has no page for trips, so there it goes on at once | It goes on with the steps for trips, which ask for the time |

   **With `for` in the answer the app asks nothing more.** A desk or a gateway from before does not send it. Then, **on development and on the way to a fixed place**, the app sends `POST /v1/moving` with the same UUID and receipt, whatever `GET /v1/state` says. On `refused` it goes on as with `fixed`, and with a time as with `trips`. With any other answer or none it holds the key in memory, sends nothing to the board, and asks again with longer and longer waits.

   **Then give the key to the board.** Read `last_ok` on page 11 and keep it for step 5. Send `up.on=0`, then the settings of the table with the key as `up.s3.secret` and `up.commit=1`, and then `up.on=1`. The key and its id go over authenticated BLE only. The board has the key when page 8 says `complete` 1 and `secret_set` 1 and its `gen` went up. Hold the key in memory until then, and forget it. When the board did not take it, do what [the one rule](#when-the-app-offers-the-page-again) says.
5. **Keep the receipt, also after the board has sent its first file.** It is the only thing that shows later that this phone got the place, and [a sensor that starts to move](#a-sensor-that-moves) needs it. Delete the receipt when the person takes the sensor out of the app, or when the board has a new UUID. A phone that lost it goes on as before, and a maintainer helps with the rest.

   The app still has to know when the first file is sent. That is when `last_ok` on page 11 is later than the one of step 4, or is there when that one was null. A test with `up.test` counts as a file too, so `test.result` `ok` after step 4 says the same. Before that the same receipt can get a new key, and the old key ends. After it no receipt gets one. Then a [new key](hosting.md#a-new-key) comes from a maintainer. **Write down with the receipt that a file was sent, as soon as the app sees it**, since `last_ok` and `test` are null again after a restart of the board.

| Page 11 after that | What it means here |
| --- | --- |
| `throttled` with `SlowDown` | The board sends faster than the place takes, or [the allowance](hosting.md#the-four-states) is used up. It goes on by itself |
| `server` | The place is not ready, or the Thing is on hold. It goes on by itself |
| `auth` with `InvalidAccessKeyId` | [The key has ended](#when-the-key-has-ended). Do what [the one rule](#when-the-app-offers-the-page-again) says |
| `collection` is `no_provider` | `owner.provider` is empty. Files go up, but the sensor comes into no list until it has one |

**What may be kept.**

| | Where it may be | Never |
| --- | --- | --- |
| The key | In memory, and on the board | On the phone after step 4, on the screen, in the clipboard |
| The receipt | In the encrypted store of the phone for as long as the sensor is in the app, and in the request of step 3 | In the link, on the screen, in the clipboard, in a backup |
| The UUID together with the yes | In the encrypted store, and in the request of step 3 | In the link |

**None of the three, and no link and no text of an answer, goes into a log, a crash report, a count of use or a notification.** An error may have the number of the answer and its one word.

#### When the app offers the page again

**This is the one rule for both pages**, and each other place in this contract points here. The app offers a page only when the board needs a key or the sensor needs a time, since each new key ends the one before.

1. **A visit begins when the app was able to open the page in the browser.** For one hour the app may open the same link again, and that is the same visit.
2. **The next visit is offered 24 hours after the last one began**, always with the same receipt, and this goes on for as long as it is needed. Each of the two pages has its own 24 hours. When the last visit is later than the clock of the phone, the clock was set back, and the page is offered at once.
3. **From the third visit on that brought no first file** the card also says that something may be wrong and names hi@walkthru.earth, beside the button and not in place of it. One count for both pages, and each visit counts. It is empty again after the first file. It decides only about this sentence.

Keep the times and the count with the receipt, also over a restart of the app. A new receipt starts with none. The first line that fits counts.

| What happened | What the app shows | When it offers the page |
| --- | --- | --- |
| The key has ended, and a file was sent before, by step 5 | This phone cannot do it. Please write to hi@walkthru.earth with the id of the sensor | Never |
| Page 11 says `server` | The sensor waits and goes on by itself | Not now, the key is still good |
| A 503 or no answer | The service does not answer. The app asks again by itself, with no page and with longer and longer waits | The same link, in the hour of the visit |
| `refused`, or the board did not take the key, or on the way to a fixed place the key came by a yes for trips, or on the way to trips the key was for a fixed place, in the hour of the visit | Please say yes on the page. If you did, it does not work right now | The same link, in that hour |
| The hour is over and the key or the time is still missing, or the key ended before the first file | Please try again, with the day and the time from when on | 24 hours after the visit began |
| A visit is due, and `GET /v1/state` does not say `open` for this page | For `full`, new places come after midnight in UTC. Else, this does not work right now, and before the first visit nothing | When it says `open`. The app asks [once when the visit comes due](#what-the-app-does), and then only when the card opens again |

`refused` never says why, and no answer says that it is for good. The app never opens a page by itself, and it may ask for the key or the time at any moment.

#### When the key has ended

Page 11 says `auth` with `InvalidAccessKeyId`, and the board stops until it gets another key. **The app does what [the one rule](#when-the-app-offers-the-page-again) says**, with the page for trips for a sensor with a yes for trips and the other one for a fixed sensor. It need not know how the key ended. This is what is behind it, before the first file.

| How the key ended | What `/v1/key` says to this phone after a new yes |
| --- | --- |
| This phone took a newer key, which never came to the board | 200 |
| The place is not in the database any more, as after [the database went back in time](hosting.md#when-the-database-goes-back-in-time) | 200, when no list and no store has the sensor |
| All keys ended by [a new master secret](hosting.md#owner-setup) | 200 |
| Another phone got the place, since this one did not use it | `refused` while that phone uses it, and 200 when it did not for a day, or for four days after a first file that had to wait |
| A maintainer [ended the place](hosting.md#hold-free-and-end-a-thing) or made [a new key](hosting.md#a-new-key) | `refused` for good, so only a maintainer helps |

After a first file that had to wait a 200 takes up to four days, also for the same phone.

**After the first file in its folder no phone gets another key here.** A test with `up.test` lies in no folder, so after a test alone the desk would give one when the place is gone from the database. The app counts a test as a file all the same, and a maintainer helps.

### A sensor that moves

**The page for trips is for development only.** The desk of production has no such page, it says `closed` for `moving`, it takes no yes for trips, and no command opens it there. See [what comes before production](#before-production).

This is the whole contract for the app. It is a button, a page and a yes of their own, and [a notice of its own](hosting.md#a-sensor-that-moves). The page gives a yes, and the app then hears from when on trips count.

**What is the same as for the fixed button**, so build it once. The settings in the column for development, the receipt, `proof`, `end`, `lang`, the browser of the phone, one request at a time with up to 60 seconds, an error as an object with one word, and [what may be kept](#what-the-app-does). An answer that is in no table here is the same as a 503.

**The two cases.** A file was sent when the app wrote it down with the receipt, as in step 5 of the fixed button.

| | A. A sensor with no place yet | B. A sensor that has its place from this phone |
| --- | --- | --- |
| How the app knows it | The board has no upload target, and the phone has no receipt for this UUID and this side, or one that no file was sent with | The target of the board is the one of the table, and the phone has the receipt for this UUID and this side |
| What the app says before the page opens | Nothing more, the page says it all | The old place is public and stays so, the trips have the same UUID, and they can start and end there. A new UUID avoids that and needs [a factory reset](hosting.md#which-names-become-public) |
| The key | Comes by this yes too, with `POST /v1/key` | None. The board keeps the one it has |
| From when on trips count | `POST /v1/moving` after the board has the key | `POST /v1/moving` |

A board with that target and a phone with no receipt for it get no yes here. Say that this phone did not set the sensor up, and that hi@walkthru.earth helps. A maintainer then asks for [the random word](hosting.md#the-yes-of-a-thing-in-the-database).

**A board with no target, and a receipt that a file was sent with, is in neither case.** Somebody took the target out of the board. Show no button for trips and none for a fixed place, since this place gets its next key from a maintainer only. Say so, with hi@walkthru.earth.

**After a [new key](hosting.md#a-new-key) from a maintainer** no phone gets a yes or a time here, also not the one that got the place. A maintainer writes the yes down then, and says the time.

**When the button is there.** All of this has to be so, and otherwise the app shows no button for trips.

- The person chose development in the list of places.
- `GET /v1/state` says `open` for `moving`. That is the same request as for the fixed button, made [at the same moments](#what-the-app-does) and never more often. For `full` say that new ones come after midnight in UTC, also in case B. For `closed`, no answer or a field that is not there show nothing.
- The firmware knows [files that come too early](hosting.md#files-that-come-too-early). **No release does yet.** Take the first number from the notes of the release that has it, and compare it with `fw` of the board. An older one loses no file, but its Collection falls behind, so ask for an update first.
- Page 1 of the board has the key `location.gnss_cell`, so it has a receiver for its position. An empty value is fine. Without a receiver a trip has no place.
- Page 9 has `public_endpoint`, and the link to the board is paired.

**The link.** It is the one of the fixed button with `moving/` before the `#`. So it is `/moving/#...` for English and `/ar-EG/moving/#...` for Arabic. With the UUID and the receipt of [the example above](#what-the-app-does) it is this one.

| | For a test |
| --- | --- |
| Link for trips | `https://place-dev.opensensor.space/ar-EG/moving/#proof=bb8df6b0d537e83c96c590e49413eb1399215ddb9cf6f2ac17e43e4bf9217ab3&end=4000&lang=ar-EG` |

**The steps.**

1. **Take the receipt.** In case A make one as for a fixed sensor, or use the one that is there for this UUID and side. In case B it has to be the one that is there, and a new one is always refused.
2. **Open the link** and show the same four characters in the app. A yes waits for one hour. One phone has one yes at a time for a sensor, and the last page counts.
3. **Only in case A, get the key and give it to the board**, by steps 3 and 4 of the fixed button, where `for` has a column for trips, but **leave out `up.on=1`**, so the upload stays off until step 7. **Write down with the receipt that the app left it off.** In case B never ask for a key, but for one that [has ended](#when-the-key-has-ended).

   **When the key is refused, ask step 4 first.** With a time there, and when the board has the target of the table and page 11 does not say `InvalidAccessKeyId`, this is case B, so go on with step 5. In each other case do what [the one rule](#when-the-app-offers-the-page-again) says. A yes for trips that runs keeps its time with the next key.
4. **Ask from when on trips count**, when the app is in front again and also by a button.

   ```
   POST https://place-dev.opensensor.space/v1/moving
   content-type: application/json

   { "thing": "<uuid>", "receipt": "<the receipt>" }
   ```

   | Answer | What it means | What the app does |
   | --- | --- | --- |
   | 200 `{ "from": "2027-01-02T10:15:00Z" }` | Trips from this time on may go in. Always UTC, whole seconds and 20 characters, the start of a quarter of an hour. In case A it is the next one after the key was made, and in case B the next one after the first such answer. So it can be over already | Go on with step 5 |
   | 403 `refused` | There is no yes for this request now. It never says why | Do what [the one rule](#when-the-app-offers-the-page-again) says |
   | 400 `input` | The request is not right | A fault of the app |
   | 429 `slow` | More than 20 requests in 10 seconds from one address | Wait a minute |
   | 503 `again`, or no answer | The gateway or the database did not answer in time | Try again, with longer and longer waits, within the hour of the yes |

   **Ask as often as you need.** While the yes runs, the same phone hears the same time again, also days later, with no new visit to the page and when the page is closed. So an answer that got lost costs nothing, and there is never a key in it.

   **On `refused`** the yes can be missing or over, and it can also still be there while a maintainer holds the sensor. Do what [the one rule](#when-the-app-offers-the-page-again) says.
5. **Look at the clocks.** Compare the phone with the header `date` of that answer. When they differ by more than 2 minutes, set nothing, say that the clock of the phone is wrong, and ask again later. Then set the clock of the board with `SET_TIME`, also when it has one. The wait of each file counts from the day in its name, which is [the clock of the board](hosting.md#files-that-come-too-early).
6. **Wait until 15 minutes after `from`**, or go on at once when that is over, and show that time in the zone of the phone. Say that nobody should carry the sensor until then, since a Fixed one writes the place where it stood. It can close, and step 4 gives the time again.
7. **Set the sensor to Moving**, by `thing.mobility` `moving`, when the person presses the button for it, and never before that time and never by itself. Page 1 has to say `moving` after it. Then send `up.on=1` when the app left the upload off in step 3, **also when the app was closed in between and this is case B by now**, and take that note away. Else send it only when the person turned the upload off before and wants it on. A sensor that is on Moving already stays so, and then this step is only the upload.
8. **Say what happens to the files from before.** Files that the sensor made as Moving before `from` never go up here. They stay on the card, and the phone can copy them. Say this sentence with the time of `from` and with no number. `refused` on page 11 counts them together with each other file that is not taken and does not say why, so show it as no count of them and as no fault.
9. **Say what comes next.** Each file comes 24 to 48 hours after it was made, or later, also one made as Fixed after `from`. So the first trip is public on the day after the next one.

**What page 11 says after that.** The lines of the fixed button count too.

| Page 11 | What it means here |
| --- | --- |
| `wait_until` is there, `err` is null and `queued` is above 0 | All is right. The files wait until that time. Say until when, and never show it as a fault |
| `refused` went up | Files that were made as Moving before `from` or after the end of the yes, or [other files that are never taken](hosting.md#what-the-worker-checks). They stay on the card. Ask `POST /v1/moving` again. When it gives the same time, all is right. On `refused` do what [the one rule](#when-the-app-offers-the-page-again) says |
| `throttled` with `ObjectTooEarly` | The same wait, on a firmware that does not know it, or for a time that it cannot use. It goes on by itself |
| `throttled` with `SlowDown` | The allowance or [the limit of a day](hosting.md#its-deploy-and-its-limits) is used up. It goes on by itself, after midnight in UTC at the latest for a limit of a day |
| `auth` with `InvalidAccessKeyId` | [The key has ended](#when-the-key-has-ended). Do what [the one rule](#when-the-app-offers-the-page-again) says, and after a new key ask step 4 again. The time is the same when the place was still there. **When it is another one, steps 5, 6 and 8 count again**, and what the sensor made as Moving before the new time never goes up |

**What may be kept besides.** `from` is no secret and may lie with the receipt, to show it. **The answer of step 4 always counts more**, since a maintainer can end a yes. No count of use and no log has it, nor the fact that a sensor moves.

**To stop**, a person turns the upload off in the app, `up.on=0`. That works at once and needs nobody. Setting the sensor to Fixed alone is not enough, since trips that wait on the card still go up, so the app says that when somebody sets it to Fixed. **The app cannot end a yes.** A maintainer does it [by a command](hosting.md#the-yes-of-a-thing-in-the-database) when the person writes, and the wait stays. After that the app hears `refused`, until somebody says yes on the page again, and then `from` is a later time.

**A yes on the page for a fixed sensor ends one for trips** when it gives a new key, which is possible until the first file. Then step 4 says `refused`, and the wait stays. So open that page for such a sensor only when the person wants it Fixed from now on. **To open the page alone ends nothing.** With no yes there, a key can still come by the yes for trips, and `for` says so, by [step 4 of the fixed button](#what-the-app-does).

**What the app shows, in short.** Before the page, that trips become public for everyone and that everyone who carries the sensor has to agree. The app writes no second notice, since the one on the page is the one with a number. After the page, `from`, the time of step 6, the wait of one day and how to stop.

#### Before production

Each of these is open.

- **A lawyer reads the notice**, in English and in Arabic. Nobody did yet.
- **A native reader of Arabic reads the Arabic** of the notice beside the English. An AI wrote it, and nobody did yet.
- A release of the firmware knows `ObjectTooEarly`, and a real board made a trip with it in development.
- The app has this button, and the one that people use reads `for` on production too.
- **The gateway and the desk of production both have the version with `for` in the answer of `/v1/key`**. One key there shows the field, before the page opens.
- No place looks by mistake like one with a key from a maintainer. This question in `gateway/` gives 0, or a maintainer knows each of them, `npx wrangler d1 execute opensensor-gateway --remote --command "SELECT count(*) FROM things WHERE yes IS NOT NULL AND tried = 1 AND tried_at IS NULL"`.
- The owner says so. Then a pull request adds production to `WITH_TRIPS` in `desk/desk.mjs` and to the commands in `gateway/`. A text that changes by the reading gets [a new number](#what-holds).

## What holds

- **One key for one yes.** The conditions and the change are one question to the database, and the same change takes the yes away. So of many requests at the same moment one gets the key.
- **A Thing that has a place gets no second key here.** That counts for a line in `hosted.json`, a line in the database that a board used, an entry in the registry and a file in the shared store.
- **A Thing that was ended or removed stays so.** Each deploy of the gateway [writes it down](hosting.md#what-stays-ended), and the desk gives it no key. A maintainer still can.
- **When the answer with the key got lost**, the same phone can go to the page again. It gets a new key and the old one ends. This works until the board has sent its first file. After a day without one, another phone can have the place too. A first file that [has to wait](hosting.md#files-that-come-too-early) keeps the place as well, for four days. When nothing went in until then, the place counts as not used.
- **A yes for a fixed sensor is never one for trips.** Each page has its own path, its own number and its own kind of yes. A phone has one yes at a time that waits, and the last page counts. So a key that comes by a yes for a fixed sensor also ends a yes for trips that runs, and leaves the wait. Each page has its own action for Turnstile too.
- **A yes for trips needs the receipt of the phone that got the place.** It gives no key, and it reads and moves nothing. Who has the receipt alone still has to go through the page, and the sensor is set to Moving with its PIN.
- **After a new key from a maintainer the place is no longer the one of that phone.** It gets no yes for trips, it hears no time, and only a maintainer writes a yes down. The line keeps what was agreed to before. It shows such a key by `tried` with no `tried_at`.
- **The end of a yes takes each yes away that still waits**, so the app cannot start it again by itself.
- **The version of a new key is the time**, so it is above each one that it gave before. A Thing that is or ever was in `hosted.json` gets no key here, whatever its version was.
- **The page does not know for which Thing it is**, and the app hears one refusal for all reasons. The gateway also says the same about a Thing of the database as about one it does not know, until the signature is right. Only a person who said yes on the page, and then asks with the receipt, hears whether there is a key.
- **The key is in no log, no address, no error text and no count.** Both Workers log fixed words only, the request log of Cloudflare is off, and the page never sees the key.
- **25 places a day**, in UTC, and 500 people who said yes and did not get their key yet. [The first number](#when-the-day-is-full) is in the database, and the second one in `gateway/src/desk.ts`.
- **What is public already is asked outside**, and only after a yes. These are `index.json` of the registry, `gateway/hosted.json`, `gateway/hosted-dev.json` and `things/<uuid>.yaml` on `main` at GitHub, and the public lists of the stores, of both sides. When one of them gives no answer, nobody gets a key. An open pull request is not looked at, only `main`. GitHub keeps an answer for up to 5 minutes, so a merge counts after that. The gateway still never reads the store.
- **No desk gives a place to a Thing that the other side has.** That counts from the first file in its folder there, or a line in a list or an entry, and also for another phone. Each desk looks at the lists and the stores of both, and only when it gives a key. When one of these does not answer, nobody gets a key and the yes stays. So both products have to [answer a public listing](environments.md#the-two-sides), also when nobody uses one of them.
- **Before its first file a Thing can still change the side**, since only files and lists count. **Two keys that were taken on both sides before that both go on working**, each at its own gateway, so the app gives the board one of them and keeps no other. A test with `up.test` is no file in its folder, so the other side does not see it. The place that it never used is free again after a day. After the first file the way to the other side is a new UUID. Only from development to production a maintainer can also take the files of the test and its line in `gateway/hosted-dev.json` away.

**What is kept.** One line for each Thing. No name, no address of a person or a network, and no key.

| In the line | Fields | From when on |
| --- | --- | --- |
| The UUID and the version of its key | `id`, `version` | When it gets its place |
| The SHA-256 of its yes, the number of the notice that was on the page, and the time | `yes`, `notice`, `made` | When it gets its place |
| Whether the place is on hold or has ended | `stopped` | When [a maintainer](hosting.md#hold-free-and-end-a-thing) or a deploy does that |
| How many files and bytes it sent until its first valid day, and the name of its last new data file of that time, which has a day and a time. The last day on which one of them counted, and how many did on it | `files`, `bytes`, `pair`, `new_day`, `new_changes` | With its first file |
| The last day on which its files were counted, and about how many bytes it sent on it | `day`, `day_bytes` | After its first valid day |
| The results of [the daily check](hosting.md#the-daily-report), which are whether it ever had a valid day, the time of the last check, and on how many days in a row its files had a fault | `valid`, `checked`, `faults` | With its first files |
| [Its yes for moving](hosting.md#the-yes-of-a-thing-in-the-database), which is from when on its files wait, from when on its trips may go in, the number of that notice, whether a file had to wait before the first one went in and when, or whether a maintainer made the key, the name of the last data file of a trip that is public, and the last day with such a file and how many came on it | `waits`, `moves`, `moves_notice`, `tried`, `tried_at`, `moved`, `moved_day`, `moved_files` | With that yes, or with that key |

A line is [never deleted](hosting.md#the-list-in-the-database). A yes that was not used has its SHA-256, the number, the time and its kind, and no UUID. It goes with the next yes after its hour. So the record says what was agreed
to and when, and it cannot say by whom. The app shows the page in the browser of the phone, so Cloudflare sees the address of the network there, as with each page.

**A new text of a notice** needs a new number in `desk/src/notice.ts`, where each page has its own. That counts for each text from the title down to the button, in each language, so also for a better word in the Arabic. A test holds these texts of each page and its number together, and keeps the line of each number before.

**To hold, free or end a place** there is [one command each](hosting.md#hold-free-and-end-a-thing).

**An entry with a store of its own and a place here do not go together.** When such an entry is merged, end the place with that command. The next deploy of the gateway [stops and names it](hosting.md#what-stays-ended) when somebody forgot.

## When it says 503 or is full

| Who sees it | Answer | Reason | What to do |
| --- | --- | --- | --- |
| Page and app | 503 `again` | The gateway is not deployed, or its settings or its database have a fault | Deploy the gateway again. Its command names what is wrong |
| Page and app | 503 `again` | The database gave no answer in 2 seconds, or [its free plan](hosting.md#its-deploy-and-its-limits) is used up | Wait. The plan starts again at midnight UTC |
| Page and app | 503 `again` | The desk is bound to the gateway of the other side | Look at `desk` in `places.json`, then deploy the desk |
| Page | 503 `again` | Turnstile did not answer | Wait, or look at the widget |
| App | 503 `again` | GitHub, the registry or a store of either side did not answer, or not with a whole list | Wait. The yes stays for its hour. When it lasts, look if [both products](environments.md#the-two-sides) still answer |
| Page | 503 `closed` | The desk is closed, or its page for trips is | [Step 4](#owner-setup) |
| Page | 503 `full` | The places of the day are given, or 500 people wait for their key | See below |

**Boards that have a place notice none of this**, but for a database with no answer, where they wait.

### When the day is full

The number of places in one day is in the database and counts from the next request on, with no deploy. Each command is for `gateway/`.

| | Development | Production |
| --- | --- | --- |
| 40 places a day, or any number from 0 to 1000 | `npm run desk:places:dev -- 40` | `npm run desk:places -- 40` |
| No new places for now | `npm run desk:close:dev` | `npm run desk:close` |

- **Real people wait.** Raise the number. It goes back by the same command.
- **They do not look like real people.** Close the desk. Boards with a place go on, and the next day starts at 0 again.
- **One Thing cannot wait.** A maintainer adds it with [`host-thing.mjs`](hosting.md#for-a-maintainer). That needs no desk and does not count.

## Owner setup

**The gateway of the same side comes first.** For development that is [its own setup](environments.md#set-it-up-once), steps 1 to 3, with both secrets. Without its `settings_check` nothing is deployed, and without its secrets the desk answers 503.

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
   npm ci --ignore-scripts
   (cd gateway && npm ci --ignore-scripts && npm run deploy:dev)
   (cd desk && npm ci --ignore-scripts && npm run deploy:dev)
   ```

   For production it is `deploy` in both. *Check.* This prints `{"state":"closed","moving":"closed"}`. A new host name can need some minutes until it answers.

   ```sh
   curl -sS https://place-dev.opensensor.space/v1/state
   ```

   The page alone says only that it has to be opened from the app. This makes a link that shows all of it, and no key can ever come of it, since nobody has a receipt for it. While the desk is closed it says that new sensors cannot come in right now.

   ```sh
   echo "https://place-dev.opensensor.space/#proof=$(openssl rand -hex 32)&end=0000&lang=en"
   ```

   *Way back.* `npm run delete:dev` in `desk/`. For production delete the Worker `opensensor-desk` in the dashboard. Keys that were given go on.
3. **Set the secret key**, in `desk/`. The command asks for it and does not show it.

   ```sh
   npm run secret:dev
   ```

   For production it is `npm run secret`. *Check.* It says that the secret was uploaded. That it is the right one shows after step 4, when the link of step 2 takes a yes. That yes goes away by itself and uses no place.
4. **Open or close**, in `gateway/`. It counts from the next request on, with no deploy.

   **Before production opens the first time**, take the field for the UUID out of the two forms `hosting.yml` and `hosting-moving.yml` in `.github/ISSUE_TEMPLATE/`, or take the forms away, in a pull request. An issue is public, and with the desk nobody needs to write a UUID there. Whoever still asks by a form gives the UUID to the maintainer in private. The command looks at both forms and does not open while one has a field with the id `thing` or `uuid`, or with `UUID` in its label. A point to agree to may name the UUID.

   The command also wants the checkout to be `main` as it is on GitHub, and [what stays ended](hosting.md#what-stays-ended) to be in the database, with no place in use whose entry speaks against it. So deploy the gateway from the same `main` first. Development does not ask for `main`.

   | | Open | Close |
   | --- | --- | --- |
   | Development | `npm run desk:open:dev` | `npm run desk:close:dev` |
   | Production | `npm run desk:open` | `npm run desk:close` |

   *Check.* It says `The desk of`, the host name of the gateway and `is open` or `is closed`. Closing stops new places only. Boards that have one go on.

   **The page for trips is in development only, with a switch of its own.** It counts while the desk is open too, and no deploy moves it. For production both commands refuse, and a deploy there writes no such page.

   | | Open | Close |
   | --- | --- | --- |
   | Development | `npm run desk:trips-open:dev` | `npm run desk:trips-close:dev` |

   *Check.* `/v1/state` has `"moving":"open"`. This makes a link that shows the page.

   ```sh
   echo "https://place-dev.opensensor.space/moving/#proof=$(openssl rand -hex 32)&end=0000&lang=en"
   ```

   *Way back.* Close it. A yes that was given goes on.

**After the database went back in time**, close the desk at once and follow [its steps](hosting.md#when-the-database-goes-back-in-time) before you open it again.

The rate rule of the domain counts each address over all its hosts, [hosting.md](hosting.md#the-rules-of-the-domain). The page has few files, so it fits into that. The app asks the desk by itself and is no browser, so take the host name of the desk into the rule with [Browser Integrity Check off](hosting.md#the-rules-of-the-domain) before the app uses it. To open the page that is not needed.

## What was tested

On 2027-01-01, on a computer.

- `npm test`, with the code of both Workers together and the real tables.
- `npm run test:local` in `desk/` for both sides. Both Workers ran in the local runtime of Cloudflare with the real D1 and the real binding between them. Turnstile and the lists outside were a stand in. The desk was closed, then open by its command, six requests at once got one key, and then it was closed again. In development the page for trips was opened too. A Thing with a place and a new one got their time, and four requests at once heard the same one.
- Both pages in Chrome, in English and in Arabic, with no Turnstile on them.
- The addresses at GitHub, read from a computer. An entry that is there gave 200 and one that is not gave 404.

**Not tested.** All of it at Cloudflare, and so also whether GitHub answers a Worker as often as it is asked, a real Turnstile widget, a phone, the app, and a board with such a key. No native speaker has read the Arabic, and no lawyer the notice for trips, see [what comes before production](#before-production).
