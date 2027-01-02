# Host a Thing that has no store

> **Places open after a first test with a board of our own.** You can ask for one now, and the request waits until then.

<a href="https://source.coop"><picture>
  <source media="(prefers-color-scheme: dark)" srcset="../brand/source-cooperative-dark.svg">
  <img src="../brand/source-cooperative-light.svg" alt="Source Cooperative" width="182">
</picture></a>

A board for tests goes to a gateway and a store of its own, see [environments.md](environments.md#the-gateway-of-development).

There are two ways. An owner who has an object store uses their own, and nothing here is needed. An owner without one can get a
place that is **hosted by [Source Cooperative](https://source.coop)**, with no account there. **The files in it are public under
[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).** Anyone may use them, also for business, when they name the owner.

Source Cooperative hosts the files. Walkthru.Earth runs the shared place there and the upload service, gives the keys, sets the rules
and does removals. So ask Walkthru.Earth for a key or a removal.

A hosted Thing is a normal entry in `things/`, with the same form, the same checks and the same review. The registry stays a list. One that got its place from [the desk](desk.md) comes into [the list](#the-public-list) without an entry.

## How it fits together

```mermaid
flowchart LR
  BOARD["board<br/>key of its own Thing"] -- "PUT" --> GATE["gateway/<br/>checks each file"]
  GATE -- "PUT with its own key" --> STORE[("source.coop<br/>one store, a folder for each Thing")]
  STORE --> DAILY["daily workflow<br/>Catalogs and the network page"]
  LIST["gateway/hosted.json"] --> GATE
  DATA[("database<br/>the same list, for a Thing that is not in the file")] --> GATE
  YES["gateway/moving.json"] --> GATE
```

- All hosted Things share the store that the daily workflow already reads, `https://data.source.coop/walkthru-earth/opensensor-space/dev/`.
  Each one has its folder `thing=<uuid>/`. So its Catalogs come from the same daily run.
- A file is public as soon as the Worker has written it. No person looks at it first.
- A key of source.coop reaches a whole product and has no smaller scope [1]. So no board gets one. The Worker in `gateway/`
  holds the only key, and each board has a key that opens only its own folder.
- The Worker takes only an upload. It cannot read, list or delete a file. People read the data at `data.source.coop`, not through it.
- The Worker is apart from the one in `intake/`, which holds a key of GitHub, and from [the desk](desk.md), which holds neither its secrets nor its database.

## Before you ask

Read this first. A copy that somebody made of public data cannot be called back.

- **A sensor that moves needs a yes of its own**, since its files show where a person was and when. Read [the part about it](#a-sensor-that-moves) first.
  Without that yes the Worker refuses each file from a time when the sensor moved.
- **Files from a time when the sensor moved must leave the card first**, for a sensor with no yes and for files that are older than the yes. A board sends its oldest
  file first. Firmware v0.1.0 stops at one that is refused, also after a restart, and sends no newer file and no Collection. Copy those files, then take them off the
  card before the first upload.
- **Files with a day in the future must leave the card too.** A board whose clock was wrong can have some. The Worker refuses a day more than one day ahead. Copy all files of
  those days, take them off the card and start the upload again. A file stays public under its name for good, so do not wait until its wrong day has come. A clock
  that is some minutes or hours off loses no file.
- **A firmware that knows the code `ObjectNotAccepted` goes on after both.** It passes over the refused file, keeps it on the card and does not offer it to this place again by itself,
  not even after a later yes. So the files that must leave the card do no harm there, and the order of [the steps](#a-sensor-that-moves) counts.
- **The place is public** as an H3 cell of about 0.74 km² [2]. Where few people live, a cell can point to one home.
- **Indoor readings can show when people are at home.** CO2, noise, light or heat follow the people in a room. Each reading has its time. Everyone who lives
  or works there should know that the readings are public, and agree. Then a sensor indoors can have a place too.
- **A test upload is public too.** The test in the app writes two small files with the UUID of the Thing and the time, before any
  sensor file. The board never deletes them.
- Your data, the UUID and the times are public, under CC BY 4.0. A Collection with another license is refused.
- **You can ask for a removal at any time**, as for [any Thing](../CONTRIBUTING.md#remove-a-thing). Walkthru.Earth does it within 30 days of the request. An
  old version of a deleted file can stay at source.coop for up to 90 more days [13], and copies that others made stay.
- Walkthru.Earth can stop the upload or take the data down. Keep your own copy. The files also stay on the card of the board.

## A sensor that moves

Everyone may ask for it, by their own choice. It is off until then. Read this together with everybody who carries the sensor or travels with it.

- **This makes trips public.** Anyone can see where the sensor was, every 10 seconds, as an area of about 0.74 km² [2], with the time and the readings. This can show
  where you live and work, when you leave and when nobody is home, also without your name. All files have the same UUID, so all days belong together.
- **It cannot be taken back.** Files are never changed, and anyone can copy them. Walkthru.Earth can remove the files here when you ask, but not the copies of others.
- **It is meant for research and education, but not limited to them.** The licence CC BY 4.0 lets anyone use the data for any purpose, also for business.
- **No part of a trip is left out**, and that includes the area around a home. Turn the board off where nobody should see it.
- A sensor that was Fixed at a home before may have published that area already.
- **The board needs a receiver for its position.** Of the boards of the firmware only the Waveshare SIM7670G has one. A trip with it was not tested yet. A row without a position has
  no place, and a file without any has no File Item.

**Ask, in this order.** The answer of the Worker is final for each file, so a sensor that is set to Moving too early loses files for this place.

1. Send the form [Host my moving Thing](https://github.com/walkthru-earth/opensensor-registry/issues/new?template=hosting-moving.yml). **It is public** and puts your GitHub name next
   to the UUID, and so next to the trips. If you do not want that, write to hi@walkthru.earth and send no form. The form and the mail ask for the key of the board too, so do not send the form
   "Host my Thing" as well. Read [which names become public](#which-names-become-public) before you ask.
2. Leave the upload off until a maintainer says that the place is open for its trips, and from what time on, which is about a day after the yes is written down. Do not carry a sensor that is set to Fixed, since all its rows would name the wrong place.
   A sensor that has no key yet gets one now. Do steps 2 and 3 [for an owner](#for-an-owner), and step 4 after its first upload.
3. Copy the files from before that time that it made as Moving, and take them off the card. They are in the folder `output/thing=<uuid>/` on it, by year, month and day. **The folders and the names have the time in UTC**, and
   so has the time that the maintainer names. So `data_2300` starts at 23:00 UTC. Turn the board off before you take the card out.
4. **Set the sensor to Moving only after that answer**, and then turn the upload on. The change starts a new file, and each file from then on goes in. The yes counts from the start of a quarter of an
   hour, the same as each file, so no file is partly before it.

### Which names become public

All files of a sensor have its UUID. So one public place with your name next to the UUID is enough to join your name and the trips.

| Where | What it shows | To keep your name out |
| --- | --- | --- |
| The request | The form shows your GitHub name | Ask by mail, and take a yes back or ask for a removal by mail too |
| The Collection and its `README.md` on the store, and the pages and Catalogs that are made from them | The site name, the organisation, the description and the link that you type into the app. The app needs an organisation, and it is the name that others have to give when they use the data | The pages and [the root Catalog of the store](store-catalogs.md#the-names-in-the-root) show a neutral name until [an entry](#the-public-list) is there. The Collection and the Catalogs in the folder of the Thing have yours from the start. Type a name that is not yours, before the first upload. It can be a made up one. For `up.source_url` take `https://registry.opensensor.space/#<uuid>` |
| Each data file | The **Deployment ID** and the serial number of a sensor, when you type them into the app. A finished file never changes, so they stay in it | Leave both empty before the first file is made. A change counts for new files only |
| The entry in the registry | The contact, which is a GitHub name or an email address, and who opened the pull request | Choose **Continue without an account** in [the form](https://registry.opensensor.space/admin/), or ask in the mail that a maintainer adds the entry. Both write `guest: true` and no contact |
| The list of those who said yes | The UUID and the time | Nothing to do. It has no name |

A trip can still show who you are by the places it goes to.

**A new name alone needs no reset.** Change the site name, the organisation, the description or the link in the app. The board writes its Collection and `README.md` again with the next upload. Copies that others made keep the old name.

**When your name stands next to the UUID already**, in an entry, an issue or a data file that is public, it stays there, since the past of this repository is public too. Then only a new UUID helps, and that needs a factory reset of the board.

- It keeps all files. They stay on the card under the old UUID, and the board does not upload them any more.
- It gives the board a new UUID. The old key does not fit it, so ask with the new one.
- It erases all settings, such as the Wi-Fi, the PIN, the place, the names and the upload target with its key. The board records nothing until you have set it up again.
- The app cannot do it. It needs a USB cable, a computer and the PIN of the board, with the command `parquet factory-reset <pin>`.
  [The firmware](https://github.com/walkthru-earth/opensensor-space-firmware/blob/main/docs/shared/security-hardening.md#factory-reset) has the details. Write to hi@walkthru.earth if you want help, and never send the PIN.

### Stop

You can do it at any time.

| What you do | What happens |
| --- | --- |
| Turn the upload off in the app | It stops at once. The files wait on the card |
| Set the sensor to Fixed | New rows have the cell that you picked on the map. Moving files that wait still go up |
| Take the yes back, in the issue or by mail | **Turn the upload off first.** Moving files go in until the next deploy, and the Worker refuses each one after it. Where [the files wait](#files-that-come-too-early), fixed ones wait no more from then on. Then do the steps below |
| Ask for [a removal](../CONTRIBUTING.md#remove-a-thing) | As for a fixed Thing. Copies that others made stay |

**Take the yes back in this order.**

1. Turn the upload off in the app. Then ask, in the issue or by mail.
2. Set the sensor to Fixed. If not, its Collection still says moving, the board stops and [the daily check](checks.md#a-hosted-thing-that-moves) marks the Thing. A sensor that still travels keeps its upload off.
3. Copy the moving files that wait on the card, then take them off, each data file together with its File Item. Firmware v0.1.0 stops at the first one that is refused, also when the sensor is set to Fixed. And when a data file
   went in and its File Item did not, each firmware stops at that Item with `MovingThing`.
4. Turn the upload on after a maintainer says that the deploy is done, and not before the sensor was Fixed for 15 minutes. Then a fixed file is finished, and the Collection can follow it.

**How a reader tells moving from fixed.** An owner can change a sensor from one to the other, and finished files never change.

| Where | Sign |
| --- | --- |
| A row | `location_source` is 1 for fixed, and 2 or 3 for moving |
| A Parquet file | `thing.mobility` in its footer |
| A File Item | `opensensor:mobility`. A fixed one has a `grid:code`, and a moving one has none |
| The Collection and `index.json` | What the Thing is now. Older files can differ |

Who wants only the data of fixed Things looks at each File Item and not at the Collection.

## For an owner

A sensor that moves starts with step 2, since [its own form or a mail](#a-sensor-that-moves) takes the place of step 1.

1. Open an issue with the form [Host my Thing](https://github.com/walkthru-earth/opensensor-registry/issues/new?template=hosting.yml).
   The issue is public. Never put a key, a password or an email address in it.
2. A maintainer makes the key and agrees with you on a private way to hand it over.
3. Type the settings the maintainer gives you into the app, under the upload target of the device. They are these.

   | Setting | Value |
   | --- | --- |
   | `up.kind`, `up.s3.flavor`, `up.s3.style` | `s3`, `generic`, `path` |
   | `up.endpoint` | The address the maintainer gives you |
   | `up.public_endpoint` | `https://data.source.coop` |
   | `up.s3.region` | `us-west-2` |
   | `up.s3.bucket`, `up.prefix` | `walkthru-earth`, `opensensor-space/dev` |
   | `up.s3.key_id` | The UUID of the Thing |
   | `up.s3.secret` | The key from the maintainer |
   | `up.host_name`, `up.host_url` | `Source Cooperative`, `https://source.coop/walkthru-earth/opensensor-space` |
   | `up.source_url` | Your page about the Thing, or `https://registry.opensensor.space/#<uuid>` |

   Leave `up.create_only` at `auto`. The board needs a firmware that knows `up.public_endpoint`. Without it the Collection
   names the Worker, where nobody can read, and the Worker refuses that Collection.
4. After the first upload [add the Thing](../README.md#add-a-thing) with the address
   `https://data.source.coop/walkthru-earth/opensensor-space/dev/thing=<uuid>/collection.json`. The entry names a contact, or none with **Continue without an account**.

**A card with many files takes time.** The place takes 20 files in 60 seconds from one Thing, which is 28,800 a day. A card with a full year has
about 70,000 files. With the pauses that a board makes after a 429 it needs three to five days, by a model and not measured with a real board. The board goes on by itself.

**When the app shows `ObjectNotAccepted`**, this place never takes that file. The code alone does not say why. It can be one of these.

- The file is from a time when the sensor moved, and there is no yes for that time.
- Its day is more than one day ahead, since the clock of the board was wrong.
- The file is damaged, too large or of another Thing.

A board that knows the code goes on by itself. Firmware v0.1.0 stops there, so copy the file, take it off the card and start the upload again. The file stays on the card or in your copy, and nothing else is lost.

A key for another Thing needs another request. If somebody else may have your key, say so in the issue and get a new one.

## What the Worker checks

In this order. Each answer has the form of an S3 store, and the app shows its code.

| Check | Answer |
| --- | --- |
| A setting of the Worker is missing or wrong, the master secret and the host name too | 503 `ServiceUnavailable` |
| A method other than PUT, a query | 405, 400 |
| Signed with a key of a Thing in `gateway/hosted.json`, or else in [the database](#the-list-in-the-database) | 403 `AccessDenied` or `InvalidAccessKeyId`, and 503 when the database does not say |
| The region, and a time at most 15 minutes away | 400 `AuthorizationHeaderMalformed`, 403 `RequestTimeTooSkewed` |
| The signature over the path as it was sent and the signed headers | 403 `SignatureDoesNotMatch`. For a Thing of the database this comes before the row above, and the answer is `InvalidAccessKeyId`, the same as for a Thing that is in no list |
| A Thing of the database that is [on hold](#the-four-states) | 503 `ServiceUnavailable` |
| At most 20 files in 60 seconds for each Thing [3] | 429 `SlowDown` |
| The path is one exact name that a board writes for its own Thing | 403 `AccessDenied` |
| `If-None-Match: *` on a Parquet file, a File Item and the first test file, and on no other | 400 `InvalidRequest` |
| The day in the name is at most one day ahead | 400 `ObjectNotAccepted`, and `DateInFuture` for a File Item |
| The day of a file of a Thing with a yes for moving, where [the wait](#files-that-come-too-early) is on | 429 `ObjectTooEarly` |
| The size, below | 411, 413 `EntityTooLarge`, and 400 `ObjectNotAccepted` for a data file or a File Item that is too large |
| The body is whole and has the signed SHA-256 | 408, 400 `XAmzContentSHA256Mismatch` |
| The content, below | 400 with a code of its own |
| [The allowance](#the-four-states) of a Thing of the database | 429 `SlowDown`, and 503 when the database does not say |

| Name | Most | Content |
| --- | --- | --- |
| `thing=<uuid>/year=/month=/day=/data_HHMM.parquet`, also with `_NN` | 256 KiB | `ObjectNotAccepted` when the footer says that the Thing moves and there is no yes for that time, and when it is damaged, is of another Thing or does not say if the Thing moves |
| The File Item beside it, `.json` | 40 KiB | `InvalidItem` for another Thing, `MovingThing` as for the Parquet file |
| `thing=<uuid>/collection.json` | 96 KiB | `InvalidCollection`, `LicenseNotAllowed`, `MovingThing` when it moves and has no yes, `DateInFuture` when `updated` is more than two days ahead, since it is the end of the last file, and `PublicEndpointWrong` when it does not name the store at `data.source.coop` |
| `thing=<uuid>/README.md` and `AGENTS.md` | 24 KiB | Not looked at |
| `_probe/thing=<uuid>/create/` and `overwrite/`, the test | 256 bytes | Not looked at |

The sizes are the largest that a board can write, read from the firmware at `b750dc4e`, with some room. A larger data file or File Item is refused for good and any other one stops the board,
so look at them again when a board gets more columns or writes more rows.

- **Parquet.** With 50 columns, the most of any board, one row each 10 seconds and nothing compressed, a file has at most about 95 kB. With one row each second, which the
  firmware allows and no board does, it has about 245 kB. The largest one in the public store on 2026-12-28 had 17.5 kB.
- **File Item.** A fixed Thing has one cell, so with the 128 columns that the firmware allows it has less than 38 kB. The largest one in the store had 3.8 kB. A moving Thing has at most
  90 cells in a file, one for each row, which add about 27 kB with the up to 17 digits of each number. With all other fields of the one board that has a receiver it is about 33 kB.
- **Collection.** The firmware gives it 16 KiB and 960 bytes for each column, which is about 70 kB for the board with the most columns. The larger one of the two in the store has 29 kB.
- **Guides.** 24 KiB is the limit of the firmware itself.

**A refused file is read first.** A board reads an answer only after it has sent the whole file, and a connection that ends before that is a fault of the network to it, so it would send the same file for ever. So the Worker
reads a file that it refuses for its date or size to the end, up to 1 MiB, and keeps nothing of it. No board can write a larger one. With all 128 columns and 720 rows, the most of the firmware, a data file has less than 600 kB,
and the largest File Item is 435,024 bytes. A file above 1 MiB, such as one that a person put on the card, gets the same answer at once, and the board may not see it and try again. Take that file off the card.

The root Catalog and the ones of a year and a month belong to the daily workflow, so their names are refused.

- **A finished file is never replaced.** The store answers 412 when the name is there, and the Worker passes that on with the ETag.
- **A fault that is not the board's own is always 503.** A board waits and tries again after a 503, and it stops until a person acts after a 401 or 403.
- A signed request counts for 15 minutes. A finished file stays as it is, and a board writes its Collection and guides again with its next upload.
- A `Content-MD5` of the board is not used and not handed on, since the SHA-256 is checked.
- No key, no token and no text from source.coop goes into an answer or the log. The log has fixed words only.
- It does not check a File Item or a Parquet file as a whole. The daily check of the registry does that.

**A file that is never taken.** `ObjectNotAccepted` with the status 400 is about one file only, by the part "Refused files" in `PROFILE.md` of
[stac-opensensor](https://github.com/walkthru-earth/stac-opensensor). It is for a data file that
is too large, damaged, of another Thing, a day too far ahead or from a trip with no yes, and for a File Item that is too large. The text beside the code says why. A board that knows the code goes on with its next file, and one that does not,
such as firmware v0.1.0, stops as at any other 400. The Worker never gives it for a Collection, a guide or a test file, so a wrong license or public address always stops the board. The Item of a refused
data file is not sent. So an Item that moves with no yes, or has another date, does not fit a file that was taken, and it stops the board too, for a person to look at. The
answer is final. So a clock that is off by minutes or hours must not lead to it, also around midnight in UTC, and a day counts as too far only when it starts more than 24 hours after now.

**A Thing that moves.** `gateway/moving.json` has one line for each hosted Thing whose owner said yes, with the time from which it counts. A moving file goes in only when the 15 minutes in its name
start at that time or later. The time is always the start of a quarter of an hour, so no file from before it goes in and each one from then on does. A line that the Worker cannot read is a 503 for the moving
files of that Thing, so they wait and none is lost. The Parquet file goes first, and the Worker reads `thing.mobility` in the JSON of its footer. So
without a yes it refuses the first data file. It compares `thing.id` there too, so a data file of another Thing is not public before its File Item is refused. Only the two files of a test upload can be public by then, and they hold no place. Each data file of a board says fixed or moving. One that says
neither, or whose footer cannot be read, could be from a trip, so it is refused too. So a firmware that writes the footer in another way needs a new Worker first. A board that is set to fixed and still
carried around is not noticed here.

## Files that come too early

**For a Thing with [its yes in the database](#the-yes-of-a-thing-in-the-database) this is always so, on both sides.** For one in `gateway/moving.json` the gateway of development does it and production does not yet, and no firmware knows the code yet. That is a setting, `MOVING_WAIT`, which development always has. Production gets it by the line `MOVING_WAIT = "on"` under `[vars]` in `gateway/wrangler.toml` and a deploy, and that waits for the word of the owner. Without the line a file of a Thing in `gateway/moving.json` goes in at once. `npm run deploy` says which of the two it is.

The files of a Thing with a yes for moving wait. **The files of a day in UTC may come 24 hours after that day has ended**, so each one is 24 to 48 hours old. That holds for all files of the Thing from the time of its yes on, also the fixed ones. The day is the one in the name of the file, and the clock is the one of the gateway.

- **The day in the name comes from the clock of the board.** When that was a day or more behind, the files of that time look older than they are. Then they wait less, or not at all. When it was ahead, they wait longer. So set the clock before the sensor starts to move, and promise nobody 24 hours without that.
- **The wait ends with the yes.** When its line in `gateway/moving.json` is gone and deployed, fixed files that still wait go in at once, and moving ones are refused for good.

A file that comes before that gets this answer, and nothing of it is kept.

```
HTTP/1.1 429
content-type: application/xml
cache-control: no-store

<?xml version="1.0" encoding="UTF-8"?>
<Error><Code>ObjectTooEarly</Code><NotBefore>2027-01-05T00:00:00Z</NotBefore><Message>This file may come later</Message></Error>
```

| Part | What it is |
| --- | --- |
| Status | 429, always |
| `Code` | `ObjectTooEarly`, once |
| `NotBefore` | The first moment at which this file may come. Always UTC, whole seconds and 20 characters, `YYYY-MM-DDTHH:MM:SSZ`, and there once. The example is for each file of 2027-01-03. No header repeats it |
| `Message` | For people. Its text can change |

**Only a Parquet file and its File Item get it.** A file from before the time of the yes never does. `README.md`, `AGENTS.md`, the Collection and the test files never do either. A board writes its guides and its Collection from the files that it has sent, so they name no place and no time that is not public yet. Firmware v0.1.0 writes the mode that is set now, so its Collection can say moving before the first trip is there. And a board that hears a 429 for the Collection alone tries again every 30 seconds, since its two guides went in just before.

**A board that does not know the code** waits as for any other 429, and tries again after 30 seconds and then after longer and longer times, up to one hour. It loses no file and marks none as refused. That is about 30 tries a day, worked out from the code of the firmware and not measured. But it sends its Collection only when no file waits, so the Collection falls behind.

**A board that knows it** does this.

1. It leaves out this file and each one whose 15 minutes start at the same time or later, until `NotBefore`. Older files still go. This is no error, so it starts no longer wait.
2. When nothing else is left, it sends its two guides and its Collection, if they are due.
3. After `NotBefore` it waits a random time of up to 30 minutes more, and then goes on. So not all boards come at the same moment.
4. It keeps this in memory only. After a restart, a new target or `up.retry` it tries once and hears it again.
5. When `NotBefore` is missing, cannot be read, is over already or is more than 3 days away, the answer is any other 429.

## For a maintainer

Look at the request first. Is it one real board, and does its owner ask. Does it stay in one place, or is it a request for [one that moves](#the-yes-of-a-thing-that-moves). For a sensor
indoors, do the people there know.

```sh
git switch main && git pull && git switch -c host-<uuid>
node scripts/host-thing.mjs <uuid> --master ~/opensensor-gateway-master.txt
```

The script adds the Thing to `gateway/hosted.json`, writes the key into a new file in your home folder that only you can read,
and prints the settings for the board. It never shows the key or the master secret. A UUID that has an entry or files already
is refused, since a key lets its holder replace that Collection. Add `--known` only when you are sure that its owner asks.

Then, in this order

1. Open a pull request with `gateway/hosted.json` and merge it.
2. Deploy the Worker, `git switch main && git pull && npm ci --ignore-scripts`, then `npm ci --ignore-scripts` and `npm run deploy` in `gateway/`. It needs the packages of both folders, and refuses anything that is not main as it is on GitHub.
   **Always deploy main, and never change a setting in the Cloudflare dashboard.** An older version of the Worker has an older
   list and older settings, so go back only by [the way back](#go-back-to-the-version-before) right after a deploy.
3. Hand the key over in private, never in the issue. Delete the file.

**The key.** Its id is the UUID. Its secret comes from the master secret, the UUID and the version in `gateway/hosted.json`, so
nothing is stored. The list and the versions are public and are of no use without the master secret. `SETTINGS_CHECK` in `gateway/wrangler.toml` holds
16 digits that fit the master secret and the settings of the place. The Worker and the script both compare it, so another file by mistake gives no key.

### The yes of a Thing that moves

The request comes by the form or by mail. Is it the owner who asks, and is each point of [the notice](#a-sensor-that-moves) clear to them. A request by mail needs the same answers as the form. Ask if the Thing needs a key, and
tell the person in the first answer [which names become public](#which-names-become-public), also the organisation that they type into the app. For a Thing that was asked for by mail add the entry
yourself with `guest: true`, or send the link of the form without an account. Never ask for a contact or for an issue.
The Thing needs a line in `gateway/hosted.json` first, and both can come in one pull request.

```sh
node scripts/host-thing.mjs <uuid> --moving
```

It writes a time into `gateway/moving.json` from which the yes counts, the first quarter of an hour that is at least 24 hours away. **Never write a name, an address or how the request came into the list, the commit or the pull request**, since the file and its past are public.

1. Open a pull request with the list, **merge it before that time** and deploy the Worker as above. A yes that comes to main later than its own time would reach back to trips that are on the card already. So CI and
   `npm run deploy` refuse it. Then take the line out, run the script again and merge that. **Look at the time in the list right before you merge.** The check of the pull request does not run again when that time passes, so it can
   be green from before.
2. Look at the output of the deploy. It says how many Things may send moving files.
3. Wait until the deploy is done and the time in the list is 15 minutes past, which leaves room for a clock of the board that is behind. **Only then tell the owner** to set the sensor to Moving, with that time.
   A moving file that comes earlier is refused for good.

**Take a yes back.** Tell the owner [the steps](#stop), with the upload off first. Take the line out in a pull request, merge it and deploy. Then say that it is done. Where [the files wait](#files-that-come-too-early), fixed files that still wait go in at once after that deploy. When the owner does not want that, the sensor is set to Fixed first and the line goes two days later. When the deploy names a late yes of another Thing, take that line out in the same pull request too, and give that Thing a new time after it. A line that comes back needs a later time, so files from the time between never go in. The script does that by itself, and CI and
`npm run deploy` compare the list with its past. The [end of a key](#end-the-key-of-one-thing) takes this line out too.

### A new key

`node scripts/host-thing.mjs <uuid> --master <file> --new-key` writes a new key and a higher version. The board stops until its owner types the new one, and then sends what waited. The script looks where the Thing has its place.

| The Thing has | What the script changes | When the new key works |
| --- | --- | --- |
| A line in `gateway/hosted.json` | That line | After the deploy, and the old key ends with it |
| A place in [the database](#the-list-in-the-database) | The version in its line there, with the sign in of a deploy. All else in the line stays, so its state, its yes for moving and its wait. One that had ended goes on with its wait and **without its yes**, since trips from the time between would go in at once. Who wants it again gets [a new one](#the-yes-of-a-thing-in-the-database) | At once, and the old key ends at once |

- **After a new key the phone that got a place by [the desk](desk.md) can no longer ask for trips.** A maintainer writes that yes down, by [the three steps](#the-yes-of-a-thing-in-the-database), also for a person who still has that phone. A yes that runs goes on. When the board has a new owner, end it first with `desk:moving-end`.
- **A Thing whose files wait by the database never gets a line in `gateway/hosted.json`**, since its wait would not count there. `npm run deploy` stops when it finds one and deploys nothing. Then take the line out in a pull request and deploy. Its place in the database goes on as before.
- For a place in the database that [stays ended](#what-stays-ended) the script says why. Without `--new-key` it adds the Thing to `gateway/hosted.json`, and never do that by hand for one whose files wait.
- **A Thing whose line in the database is gone or has lost its wait**, as after [the database went back in time](#when-the-database-goes-back-in-time), gets no line in `gateway/hosted.json` either, when its files had to wait before. Nothing here can tell that, so look at what you wrote down. That board needs a factory reset, which gives it a new UUID.
- For production the checkout has to be `main` as it is on GitHub, or the script changes nothing. With an old list the old key could go on. For development the script does not ask, so pull `main` first. A script from before `0009_trips.sql` does not say in the line that a maintainer made the key.
- When the answer of the database was lost, no key file stays. Run the same command again, which makes a newer key.

### End the key of one Thing

1. Take its line out of `gateway/hosted.json`, and out of `gateway/moving.json` when it has one, in a pull request and merge it. When the deploy names a late yes of another Thing, take that line out in the same pull request too, and give that Thing a new time after it.
2. Deploy the Worker as above. **The key works until the deploy**, not until the merge.
3. Each upload of the board now gets 403 `InvalidAccessKeyId`, and the board stops. An upload that had started can still end, so
   wait a minute before the next step.

When it cannot wait, stop all hosted uploads first with `source-coop service-account edit walkthru-earth--opensensor-gateway --disable`. The
boards get 503 and try again later, so nothing is lost. After the deploy turn it on with `--enable`. **This is also the way when the database is down**, since no deploy goes out then.
It stops the boards of `hosted.json` and those of the database.

A line that comes back needs a version above each one the Thing had before, so the old key never works again. The script does that by itself. CI and
`npm run deploy` compare the list with its past and refuse an old version, also after a pull request was taken back.

**A version with a wrong year**, from a time that is still to come, can only come from a change by hand. CI and `npm run deploy` refuse its line, and the Worker at Cloudflare goes on with the version of before. Do one of these in a pull request, merge it, pull `main` and deploy.

- Run the script with `--new-key` and give the owner the new key, as in [A new key](#a-new-key). The new version is one above the wrong one, which is right.
- Take the line out, when the key has to end or when the deploy has to end another key now. The script can add the Thing again later, with a new key.

Writing the old version back does not help, since it is below the wrong one.

### A Thing with too much data

The daily job adds up the files and the bytes in the folder of each Thing, as they are now. **One Thing may have 200,000 files and 4 GiB.** A board writes about 70,000 files a year
with less than 1 GiB, so that is nearly three years. Above it the Thing gets no new links, its published links stay, and the job `store` ends red. The step
**Plan the store Catalogs** of the job `build` names the Thing with both numbers.

1. Look at it on the same day. `aws s3 ls "$STORE/thing=<uuid>/" --recursive --summarize` shows each file with its size, after the sign in of
   [the next section](#take-the-files-of-one-thing-down).
2. **When a board does not explain it**, [end the key](#end-the-key-of-one-thing), which stops the uploads. Then ask the owner in the issue. Take the files down when they are not from the board.
3. **When it is a real board with years of data**, raise `MAX_FILES` or `MAX_STORED` in `scripts/lib/plan-guard.mjs` in a pull request, and look at [the time for the listings](#limits) too.

### Take the files of one Thing down

**Walkthru.Earth does a removal within 30 days of the request.** After that an old version of a deleted file can stay at source.coop for up to 90 days,
see step 7.

Check who asks, as for [any removal](../CONTRIBUTING.md#remove-a-thing). **End the key first**, or the board writes the files again.

- A Thing in `hosted.json` ends as in [End the key of one Thing](#end-the-key-of-one-thing).
- Any other one, also without an entry, ends with `npm run desk:end -- <uuid>` in `gateway/`. Wait a minute after it, since an upload that had started can still end.

You need a login at source.coop with write access to the product, the AWS CLI, and Node.js. **A deleted file is gone**, so read each list
before you go on, and keep the `/` at the end of each address.

1. **The entry.** When there is a `things/<uuid>.yaml`, delete it in a pull request and merge it. The Thing leaves the
   network pages, `index.json` and the Catalog of the registry with that build. When there is none, it leaves [the list](#the-public-list) by itself with the first run after step 4. To take it off before that, add the UUID to `gateway/unlisted.json`, merge that and start the daily workflow
   by hand. **Wait until the run of the daily workflow that this started has ended**, its job `store`
   too, and that no other one runs. `gh run list --workflow daily.yml --limit 5` shows them. A plan from before would write Catalogs of the Thing again.
   Then [deploy the Worker](#its-deploy-and-its-limits) from that `main`, so the Thing [stays ended](#what-stays-ended).
2. **Sign in.** This gives a session to this terminal only.

   ```sh
   source-coop auth login
   eval "$(source-coop creds --format env)"
   export AWS_REGION=us-west-2 AWS_ENDPOINT_URL=https://data.source.coop
   STORE=s3://walkthru-earth/opensensor-space/dev
   ```
3. **Look at what would go.** Each line must have the UUID of this Thing.

   ```sh
   aws s3 rm "$STORE/thing=<uuid>/" --recursive --dryrun
   aws s3 rm "$STORE/_probe/thing=<uuid>/" --recursive --dryrun
   ```
4. **Delete.** Run both lines again without `--dryrun`. The folder holds the data, the Collection, its guides, the map preview, and the year and month
   Catalogs of the Thing. The second folder holds the test uploads.
5. **The links.** The root `catalog.json` and `README.md` of the store still name the Thing. The daily job keeps a link whose target is gone, so this step is by
   hand. The first command only shows the plan, and the second one writes it.

   ```sh
   npm run store-catalog -- https://data.source.coop/walkthru-earth/opensensor-space/dev --drop <uuid>
   npm run store-catalog -- https://data.source.coop/walkthru-earth/opensensor-space/dev --drop <uuid> --upload
   ```
6. **Check.** Start the daily workflow by hand after step 5 and wait until it has ended, its job `store` too. It writes the three files at the root of the product again. Then both `aws s3 ls "$STORE/thing=<uuid>/"` and the same for `_probe` show nothing. The addresses of `collection.json` and of one data file
   answer 404. The root `catalog.json` does not have the UUID. The three files at the root of the product above it,
   `catalog.json`, `README.md` and `AGENTS.md`, do not have it either. When this was the last Thing they still do, see [network-copy.md](network-copy.md#when-it-is-written).
   **When only the files of one place go and not the whole folder**, delete `thumbnail.png` of the Thing too. The `bbox` of its Collection still has the old place, so no new picture is drawn and the old one would stay.
7. Say in the issue what is done and what stays. Copies of others, the git history with the entry and with the line in
   `gateway/hosted.json`, and the issue itself stay. Source.coop keeps old versions of files and
   deletes them after 90 days [13], so a deleted file can stay there as an old version for up to 90 days. Its page says nothing about backups.

## The list in the database

A second list of hosted Things is in a small database at Cloudflare, D1, for Things that get a place without a change of this repository. Only [the desk](desk.md) adds one, and it is closed. **No Thing has a place by it yet.**

- **`gateway/hosted.json` comes first.** A Thing with a line there is never looked up in the database, so it does not wait for it and no fault of it can hold it up.
- **For every other key the Worker asks once for each file**, by the UUID. So a change of the list counts from the next file on, with no deploy.
- **When the database gives no answer in 2 seconds, or a wrong one, the answer is 503.** The board waits and loses nothing. An empty list gives a key that is in no list the same 403 as before.
- One line has the UUID, the version of the key, [the state](#the-four-states) and rough counts. It has no key, no name and no address of a person. The key is made from the master secret, the UUID and the version, as for a line of the file.
- **A version only rises, and a line is never deleted or replaced**, so an old key never works again. A new key is a change of the line. The tables themselves refuse the rest.
- **Each side has its own database**, with the name of its Worker. Inside is the host name that it belongs to. A deploy stops at the database of the other side, and the Worker answers 503 and takes nothing from it.

### What stays ended

**A Thing that was ended or removed stays so.** Each deploy reads the past of this repository and writes a line with the state `ended` for

- each UUID that `hosted.json` has or ever had, also when it had a place from the desk, but for one [whose files wait by the database](#a-new-key), which never had a key that worked by the file,
- each UUID that has or ever had an entry and that has no line yet. So the desk gives it no place.

**A deploy never ends a place in use because of an entry.** It stops before it writes a line, and names each Thing with a place in use when

- its entry names another store than the shared one,
- its entry was ever taken out on `main`, also when it came back,
- its entry cannot be read, or its address is none. A deploy reads an entry with the same code as the check of a pull request.

Nothing is deployed then, and each board goes on. Do one of these for each Thing that it names, and deploy again.

| When | What to do |
| --- | --- |
| The entry is wrong | Correct it in a pull request and merge it. This does not help for one that was taken out once |
| The place has to end, for good | [`npm run desk:end -- <uuid>`](#hold-free-and-end-a-thing) |
| You are not sure, or the deploy has to end another key now | `npm run desk:hold -- <uuid>`. The board waits and loses nothing, and the deploy goes on and names it. Later free it or end it |
| The entry was taken out by mistake and is back | End the place, and give the Thing [a new key](#a-new-key). One whose files wait for a day gets none, and its board needs a reset, which gives it a new UUID |

- **The board of a Thing in `hosted.json` notices nothing**, since the file comes first and the line is never read.
- **A new key on purpose still works**, by [`host-thing.mjs`](#a-new-key). A place in the database that a maintainer ended goes on there with `--new-key`. A Thing that stays ended by the past of this repository gets a line in the file, and that one counts. **One whose files ever had to wait never gets that line**, also when the database does not know its wait any more. Its board needs a factory reset, which gives it a new UUID.
- When its line leaves the file again, each key it ever had gets a 403.
- All of this comes from the past of this repository and not from the database. So it is right again after a deploy when [the database went back in time](#when-the-database-goes-back-in-time).
- It needs the whole past, so a deploy from a checkout without it stops. Development also writes down what `hosted-dev.json` ever had.

### The four states

A Thing in the database has one of them. **A Thing in `hosted.json` has none of these limits and states**, and a state in the database does nothing for it. To stop that one, [end its key](#end-the-key-of-one-thing). A deploy sets `ended` for [what stays ended](#what-stays-ended), and a maintainer sets each one with [a command](#hold-free-and-end-a-thing). [The daily report](#the-daily-report) makes a new Thing full and does nothing else to a state.

| State | In the line | What it may send | Above that, or else |
| --- | --- | --- | --- |
| New | `valid` is 0 | 2,000 files or 64 MiB in all, until its first valid day, and 1,000 files in a day, in UTC, with each try | 429 `SlowDown`. The board waits and keeps its files. By the limit of a day it waits until midnight UTC |
| Full | `valid` is 1 | 512 MiB in a day, in UTC | The same, until the next day |
| Hold | `stopped` is `hold` | Nothing | 503. The board waits and goes on by itself when the hold ends, as new or full as before |
| Ended | `stopped` is `ended` | Nothing | 403 `InvalidAccessKeyId`. The board stops, and only a new key goes on |

- A change counts from the next file on.
- **Only a file that passed each other check counts.** Each try counts, also one that source.coop did not take or had already. A Collection, a guide and the second test file replace one that is there, so they count by their bytes only. **Each file counts as at least 4 KiB**, so very small ones are not free.
- **The first allowance never ends between a data file and its File Item.** The two files of the last name that counted always go in, also above the limit and again after an answer that was lost. Each is written once, so that is one file more at most. At twice the bytes this ends too. `pair` in the line has the part of the name that both share.
- **For a new Thing each file is counted before it is written**, so many at once cannot pass the limit together. When that fails the answer is 503.
- **1,000 files of a new Thing count in a day**, in UTC, with each try and each Collection. Above it the board waits until midnight UTC, and nothing is written. The last pair has 16 more, so its File Item still follows. After its first good check a Thing is full, and then this is over. The numbers are `NEW_DAY` and `NEW_PAIR` in `gateway/src/list.ts`.
- For a full Thing one file in 32 is counted, for 32 of them. So the sum of a day is rough, and the daily workflow has [the exact one](#a-thing-with-too-much-data). When that fails the file goes in all the same.
- 2,000 files are about 10 days of a board, with a Parquet file and a File Item for each 15 minutes. A card with so much needs more than one day for it, by the limit of a day. A board sends its Collection only when no other file waits. So a card with more than that has sent no Collection when it starts to wait, see
  [how a new Thing becomes full](#how-a-new-thing-becomes-full).
- The numbers are `NEW_FILES`, `NEW_MIB` and `DAY_MIB` in `gateway/wrangler.toml`, for both sides. A change needs a deploy. One that is missing or wrong is a 503 for the Things of the database alone.

### Hold, free and end a Thing

For a Thing of the database, with or without an entry. Run it in `gateway/`, after `npm ci --ignore-scripts` and with the sign in of a deploy. It counts from the next file on, with no deploy.

| | Production | Development |
| --- | --- | --- |
| Hold, the board waits | `npm run desk:hold -- <uuid>` | `npm run desk:hold:dev -- <uuid>` |
| Free, the board goes on | `npm run desk:free -- <uuid>` | `npm run desk:free:dev -- <uuid>` |
| End, for good | `npm run desk:end -- <uuid>` | `npm run desk:end:dev -- <uuid>` |
| Full, for a new one that [waits at its first allowance](#a-thing-that-waits-at-its-first-allowance) | `npm run desk:full -- <uuid>` | `npm run desk:full:dev -- <uuid>` |

- *Check.* It says the UUID, then `is on hold now and waits`, `may send files again`, `has ended and stays so` or `is full now`, and then the host name and the side. Look at all three.
- **`There is no such place on this side` means that no board was stopped.** Look at each digit, and at the side. Never delete files after this answer. A command makes no line for a UUID with no place, only [a deploy](#what-stays-ended) does.
- **When it is not known if the change was made**, the answer of the database got lost. Run the same command again, that is safe. It says `already` when the first one had worked.
- **A warning about the checkout** means that `hosted.json` here can be older than the one on `main`. The command still did what it says. Pull `main` and run it again, since a Thing with a line in the file there goes on.
- **Hold when you are not sure.** Nothing is lost, and it takes up to an hour until a board that waited goes on.
- **Hold and end stop the upload and nothing else.** The files stay, and the Thing stays in the [public list](#the-public-list) for as long as its data is there, since the list never asks the gateway. Both commands for production say so. It leaves by itself [when its data is deleted](#when-the-data-is-deleted). When it has to leave the list and its data stays, add it to `gateway/unlisted.json` as [the table there](#the-public-list) says. For a Thing with an entry delete the entry in a pull request.
- **Full changes nothing else.** A hold stays, and a warning says so. Nothing makes a full Thing new again.
- **An end cannot be taken back.** Only [a new key](#a-new-key) goes on.
- **A Thing that is also in the list of the other side** obeys as any other, and a warning says that nothing was done over there. So look at the side when a board goes on.
- **A state does nothing for a Thing in `hosted.json`**, and the commands of that side refuse one. [End its key](#end-the-key-of-one-thing), which needs a deploy. When its line is out of the file and the Worker is not deployed yet, its key still works, whatever a command says. To make it wait there is only the stop of all hosted uploads, in the same section.

### The yes of a Thing in the database

A Thing in the database has its yes for [moving](#a-sensor-that-moves) in its line there. One in `gateway/hosted.json` has it in `gateway/moving.json`, [as before](#the-yes-of-a-thing-that-moves), and never the other way round. **[The page for it](desk.md#a-sensor-that-moves) is for development only, and [some things come before production](desk.md#before-production).** There the phone that got the place can say yes by itself. In production only a maintainer writes one down. Run it in `gateway/`, with the sign in of a deploy. It needs no deploy.

| | Production | Development |
| --- | --- | --- |
| Write the yes down | `npm run desk:moving -- <uuid>` | `npm run desk:moving:dev -- <uuid>` |
| End it | `npm run desk:moving-end -- <uuid>` | `npm run desk:moving-end:dev -- <uuid>` |
| Stop all files for now, trips too | `npm run desk:hold -- <uuid>` | `npm run desk:hold:dev -- <uuid>` |

**Before a maintainer writes a yes down the person has to show that the board is theirs.** In production that holds until the page is open there, also for a person who still has the phone. After that it is for those who lost it.

1. Send the person [the notice](#a-sensor-that-moves) and ask if each point is clear.
2. Choose a random word, a new one for each request. Ask them to type it into the description of the sensor in the app, which needs the PIN of the board.
3. Wait until the word is in `description` of the Collection in the public store. Then run the command.

They can take the word out again after that. Without the word there is no yes, and a sensor with a new UUID is the other way.

- **It begins with the next quarter of an hour**, by the clock of the database, and the command says when. A moving file from before it is refused for good. **So the owner sets the sensor to Moving 15 minutes after that time, or later**, which leaves room for a clock of the board that is behind. The command names that time too. Running it again says the same time and changes nothing.
- **From then on [all files of the Thing wait](#files-that-come-too-early)**, whatever `MOVING_WAIT` says.
- **The end leaves the wait.** Its fixed files go on waiting for a day, so nobody sees at once that the sensor is back. Files of a trip that are not public yet are refused when their time comes. What is public stays. The owner sets the sensor to Fixed, as in [Stop](#stop).
- **The end never cuts a pair in two.** When a data file of a trip is in the store, its File Item goes in too, also after the end, by `moved` in the line. So the command can run at any time.
- After an end the Collection may still say moving, since the last file that is public can be from a trip.
- **A new yes after an end begins later again**, so nothing from the time between goes in.
- **The first file that waits counts as the use of the key**, by `tried` in the line. So the desk does not give the place to another phone while the first files wait. That counts for four days, by `tried_at`, since a file may come after two. A key that a maintainer made counts for good. When the place does go to another phone, with no file in a day, the yes ends and the wait stays.
- The checks of these commands are the ones of [hold, free and end](#hold-free-and-end-a-thing), with the same words when there is no such place or when an answer was lost.

#### Which Things have a yes

The job `hosted` of the daily workflow names each Thing that moves and has no line in `gateway/hosted.json`. It does not know if that one has a yes, since it never asks the gateway. This shows each Thing that has or had one, in `gateway/`.

```sh
npx wrangler d1 execute opensensor-gateway --remote --command "SELECT id, datetime(waits, 'unixepoch') AS waits, datetime(moves, 'unixepoch') AS moves FROM things WHERE waits IS NOT NULL"
```

A Thing that the run names and that is not in this answer should not be there. Put it [on hold](#hold-free-and-end-a-thing) and look at its files. One whose `moves` is empty had a yes that has ended, and its Collection says moving until a fixed file went in.

### The public list

A Thing that got its place from [the desk](desk.md) has no entry. The daily build finds it by its folder in the public store and puts it into the network page, `index.json`, the Catalog and its copy by itself.

- **It comes in with its first check that is good and complete.** That is the check of an entry, so it needs its Collection, and it also reads the rows of each file, as [the daily report](#the-daily-report) does. Before that it is in no file, also with a fault. Later it has the same [30 days](output.md#the-30-days) as the others while its board sends, and then it leaves and comes back when it is good again.
- **Its name is neutral**, `New sensor` and the first eight characters of its UUID. Nothing that its owner typed is in a file of the network. Of an error or a warning only the number of the rule is there, or `OST-...` when it has none. The log of the build is public and has no more, and it does not name a Thing that is not in the list yet. [This command](#what-is-wrong-with-a-thing-in-the-list) shows the rest. `entry` is `null` in `index.json`.
- **This hides nothing.** The Collection, its guides and the Catalogs in the folder of the Thing have the name from the start, and the list links to the Collection. [The root Catalog of the store](store-catalogs.md#the-names-in-the-root) has the same neutral name as the list.
- **One that moves is in it too**, like the others and with no cell, `grid_code` is `null`. The build does not ask for its yes, since the gateway lets no moving file in without one. One in `gateway/hosted.json` has its yes in a file, and [that is compared](checks.md#a-hosted-thing-that-moves).
- **These are never added**, a Thing that has or ever had an entry or a line in `gateway/hosted.json`. One with an entry is in the list by that. One whose entry was taken out stays out.
- They are checked after all entries, with the time that is left, and those in the list come before those that are not in it yet. Without time each one stays as the last index has it. No fault of this stops the build.
- When the store gives no usable listing, the Things of the last index are looked at and [none is taken off](#when-the-data-is-deleted). This is also so for a listing with none of our own Things in it, which are those in `gateway/hosted.json` and those with an entry in the shared store, and for one with no Thing at all while the last index has some of these. When the site has no last index, the links in the root `catalog.json` of the store are looked at too.

| A maintainer wants to | How |
| --- | --- |
| Show its own name | Look at the title and the organisation in its Collection. Then add the entry `things/<uuid>.yaml` with the address of the Collection and `guest: true` in a pull request. Only a maintainer does this, since nothing here proves whose sensor it is. The name is there when the build after the merge is done |
| Take it out of the list | Add the UUID to `gateway/unlisted.json` in a pull request, one in each line and in their order. It leaves with the next run of the daily workflow, and **Run workflow** starts one at once. The upload and the files go on. To end those see [Hold, free and end a Thing](#hold-free-and-end-a-thing) |

Write no name and no reason into `gateway/unlisted.json`, the commit or the pull request, since the past of this repository is public.

#### When the data is deleted

A Thing of the shared store stays in the list for as long as its data is there. An end of its upload changes nothing, and no new file is needed. When its last files have a fault it stays too, with that fault, see [the 30 days](output.md#the-30-days). Only one that fails and still sends leaves after them. **When its data is deleted it leaves with the next run, and nobody has to take it out.**

The run asks the store about the folder of each Thing in the list. It takes one off only when all of this is so.

- The listing of the whole store came in time and has one of our own Things.
- The listing of the folder came too, the store says that it is whole, and no Parquet file is in it. A second one of the data alone says the same.
- Both listings agree on whether the folder is there.
- That listing and a direct read agree on whether `collection.json` is there. Only a 404 says that it is not.

Every other answer keeps the Thing in the list, such as an error, a late answer or one that lacks a part. The log says how many Things got an error or no answer in time. A Thing whose Collection cannot be read at the same time fails from then on, and is still linked.

- **A file of the host does not count**, such as the map preview or a Catalog of a year.
- **For a Thing with an entry `collection.json` has to be gone too**, since it can have an entry before its first data. It is then in no file of the network, also not with an error. A warning of the run names its file in `things/`, which a maintainer can take out in a pull request. This is for an entry with this store only.
- **The link in the root `catalog.json` of the store stays** until step 5 of [the removal](#take-the-files-of-one-thing-down).
- When the data comes back, the Thing does too.

#### What is wrong with a Thing in the list

The log of a run is public. The job `hosted` names the rule, its title, how often and the first file, and leaves out the message, since that can repeat a text of the owner. To see all of it run this at the top of the repository. It only reads the public store, and needs no sign in.

```sh
npm run setup
node .cache/opensensor-validator/$(node -p "require('./spec.json').validator.commit")/bin/cli.mjs --mode deep --max-files 200 --max-months 3 https://data.source.coop/walkthru-earth/opensensor-space/dev/thing=<uuid>/collection.json
```

**The registry finds some causes by itself, and this command says nothing about them.** It can even say `PASS`. The log has them in full after `collection.json`, and with these there is no need for the command.

| The log says | What it is |
| --- | --- |
| The Thing moves, and the shared place has no yes | Only for one in `gateway/hosted.json`, [A sensor that moves](#a-sensor-that-moves) |
| More than so many items or values, larger than so many bytes, or the checks took longer than so many seconds | The Collection is over [a limit of the check](checks.md) |
| `HTTP` with a number, no answer or the answer stopped early | The store did not give the Collection. Look again after the next run |
| `with no more in this log` | A text of the document would be in the line. Run the command |

It looks at the newest 200 files, as the build does. Some of its errors are only a warning here, see [the table](../README.md#the-check-of-the-store). What it prints can have texts of the owner in it, so do not copy them into an issue or a pull request.

### The daily report

Each day the jobs `hosted` and `report` of the daily workflow look at the files of the Things in the shared store, also of those with no entry, and tell the gateway what they found. They are apart from the jobs for the page and the Catalogs, and none of those waits for them, also not in the next run.

1. **The list** is made of the folders in the public store and of `gateway/hosted.json`. The run never asks the gateway which Things it has. A Thing of the database that sent no file has no folder, and there is nothing to look at.
2. **The check** is the one of the daily build, and it also reads the rows of each file, which is the deep mode of opensensor-validator. It gives `good` for a Thing with at least one good data file and one good File Item, no file with a fault, a Collection that is right or not there yet, and no gap. A gap is a file or a listing that the check should have read in full and did not, and it is never counted as a fault. It gives `faults` for one with a file or a Collection that breaks a rule, and a Thing that was [just sending](checks.md#a-check-that-meets-an-upload) gets a second look first. Everything else is `not checked yet`, has its reason in the log and is not reported, such as a store that gave no answer or a run with a gap. **A Collection that is missing is not there yet and no fault.** opensensor-validator says what a folder without one has.
3. **The report** has the time of the check and the result of each Thing. It goes to `POST /v1/report` of the gateway. When [the database is paused](#when-the-database-goes-back-in-time), the answer says so and the run has a warning, each day until `desk:resume`.

| Result | What the gateway changes |
| --- | --- |
| `good` | The Thing is full from then on, and its days with faults are 0 again |
| `faults` | Counts one day with faults, also when there are more reports on that day. **It holds nothing.** The run has a warning with the UUID, and a person looks and uses [`desk:hold`](#hold-free-and-end-a-thing) |

- It changes only a line that is there and has no state. It never touches a hold, an end, a version or a key. A full Thing never becomes new again.
- **The answer is the same for each UUID**, also during a pause, so nobody learns from it which Things are in the database.
- A Thing in `hosted.json` has none of this, and one that has an entry too is left to the daily build.

**Who may report.** GitHub signs a token for each run, for the host name of this gateway alone. The gateway checks the signature with [the public keys of GitHub](https://docs.github.com/en/actions/reference/security/oidc), the number of this repository and of its owner, the workflow `daily.yml` on `main`, a start by the clock or by hand, and a runner of GitHub. So there is no secret for it on either side. The numbers and the workflow stand in `gateway/wrangler.toml`. Development takes `dev.yml` of any branch, for its own database only.

- **A token counts once and for 5 minutes.** A new try of the job gets a new one.
- **A report never comes after a newer one**, by the time when its checks began. One that is more than a day old is refused too.
- When the keys of GitHub cannot be read, the report is refused with a 503 and tried again. **Uploads go on as before.** They share no limit, no memory and no wait with the report.

**The limits of one run.** 150 Things, 10 minutes in all and 90 seconds for one Thing. **Those that waited longest come first**, and a new Thing waits since the run that saw it first. So it comes after all that had a turn before, and many new folders take no time from those. Each one still gets its turn. The file `hosted-check` of the run has the time since when each one waits for the next one and is kept for 14 days. When it is gone, all have waited as long.

*Check.* The job `report` says `The gateway took the report`. It says that the gateway takes no report yet when the Worker there is from before this part, and that is no fault. How many days with faults a Thing has is in the database.

```sh
npx wrangler d1 execute opensensor-gateway --remote --command "SELECT id, valid, faults, datetime(checked, 'unixepoch') FROM things WHERE faults > 0"
```

### How a new Thing becomes full

By [the daily report](#the-daily-report), also for a Thing with no Collection, since a card with more files than [the first allowance](#the-four-states) has sent none. `folderOf` in `scripts/lib/store.mjs` is the one place that reads what the validator says about a folder, and a test compares its words with the pinned one. These are the rules.

- **It never needs a Collection.** The daily check looks at the data files and their File Items in the folder of the Thing. With at least one good one of each, no fault and no file that was missed the Thing is full. It looks at the newest 200 files, and older ones are no gap.
- **A Collection that is missing is not there yet, and no fault.** It is no reason to wait, and it does not count for a hold after days with faults. When it is there, it must be valid.
- **Full is not the same as [listed](#the-public-list).** The pages and the Catalog need the place and the time, which only the Collection has. So a Thing can be full today and come into the list some days later, when its card is empty.
- What a good file is belongs to opensensor-validator and not here, since this repository has no second version of a check.

### A Thing that waits at its first allowance

A board sends its oldest files first. When the first 2,000 files hold nothing good, the newest ones in the store never change, so no later check finds them good and the Thing stays new. Its later files wait on the card, and nothing is lost. This is how it comes to that.

| The log says | What is on the card |
| --- | --- |
| `none` | The first files have no position, so they have no File Item |
| `fault`, and the first rule | The first files are of an older version of the specification, or are damaged |
| `gap` | The store is too slow to read so many files in the time of one Thing |

1. The job `hosted` names each one, with `may wait at its first allowance`, the number of its files and the word of the table, and the run has a warning. It means a Thing that was not good and has about as many files as a new one may send. The run does not ask the gateway which Things are new, so a full one can be named too.
2. Look at the lines above it and at the files. When they come from a real sensor, run [`npm run desk:full -- <uuid>`](#hold-free-and-end-a-thing) in `gateway/`. For a full one it says `was full already`.
3. *Check.* The board goes on by itself within an hour. Some days later the newest files are good, and the Thing is no longer named.

### Its deploy and its limits

`npm run deploy` makes the database when there is none, adds the tables that are missing from `gateway/migrations/`, writes down [what stays ended](#what-stays-ended), and then deploys. It reads the entries with the packages of the top folder, so run `npm ci --ignore-scripts` there too. `npm run deploy:dev` does the same for development. So there is no step of its own.
It needs the same sign in as a deploy. With more than one account at Cloudflare, set `CLOUDFLARE_ACCOUNT_ID` to the one that has the domain.

- **When it stops, nothing was deployed**, and the Worker at Cloudflare goes on as before. So **a key that this deploy should end goes on too**, also one of `hosted.json`. A deploy needs the service of the database, and when that one is away it stops. When the key cannot wait, stop
  all hosted uploads with the service account, as in [End the key of one Thing](#end-the-key-of-one-thing). The boards wait and lose nothing.
- **Never delete the database while the Worker uses it.** Each Thing that is only in the database waits with a 503, its version is gone, and each later deploy makes a new database and then stops. *Way out.* Go the way back below first, which is a deploy without the block. Then put the block in again and deploy. That one
  is empty, so each Thing that was only in the old one needs a new key, which comes with a line in `gateway/hosted.json`. **One whose files ever had to wait never gets that line.** Its board needs a factory reset, which gives it a new UUID, and so does one of which nobody knows if its files had to wait.

*Check.* The output of the deploy has the line `The database opensensor-gateway is ready for` with the host name.
*Way back.* Take the block `[[d1_databases]]` out of `gateway/wrangler.toml` in a pull request and deploy. Then `hosted.json` is the whole list, and each Thing that is only in the database gets a 403 and stops. The database stays as it is. Some tests want the block and fail without it. They are `each side has a database of its own` and `a deploy makes its database once` in `npm test`, and the one of production in `npm run test:local`. So the check of that pull request is red, and that is expected.
**What `0006_moving.sql` changes in the database.** It adds four empty fields to each line, `waits`, `moves`, `moves_notice` and `tried`, and two triggers. It changes no value that is there. A Thing in `hosted.json` is never looked up, so its board notices nothing. `npm run deploy` adds them before it deploys the Worker, and the Worker of before works with them, since it asks for its fields by name.
`0007_pause.sql` adds `moved` to each line and `is_paused` to the line of the gateway, which is 0, in the same way. `0008_newday.sql` adds `new_day` and `new_changes` to each line, which are 0. `0009_trips.sql` adds `tried_at` to each line, `is_trips_open` to the line of the gateway, which is 0, and a kind to each yes that waits. A place that goes to another phone can have a yes with another time from then on.
Deploy development first with `npm run deploy:dev`, write a yes down for a test there, and look for `ObjectTooEarly` from its board. Then deploy production.

- *Way back.* [Go back to the version before](#go-back-to-the-version-before). The new fields stay and do nothing there. They are not taken out again, and the next deploy finds them.
- Only while no Thing in the database has a yes, see the same section.

*Way back to the version without states.* Only while no Thing in the database has a state. That version reads none, so a Thing on hold or ended could upload again.

**Limits.** The free plan has 100,000 rows written a day [15]. A new Thing writes one for each file, [up to 1,000 in a day](#the-four-states) and 16 more for its last pair, and a full one for one file in 32. Each data file of a trip writes one more, and **one Thing may send 1,000 of them in a day** in UTC. That is what a board makes in ten days. Above it the board gets a 429 and waits until midnight, writes nothing more and loses nothing, and the others go on. The number is `TRIPS` in `gateway/src/list.ts`. It also has 5 million rows read a day [15]. By the numbers of the local D1 one file reads four at most, which was not measured at Cloudflare. **When one of the two is used up, no question gets an answer until midnight UTC** [15], so each Thing in the database waits with a 503, also a full one. One in `hosted.json` notices nothing. Both limits are for the whole account, so the database of development uses them too. The database can go back to any minute of the last 7 days [16]. That brings
an older version back too, so follow the steps below.

### Go back to the version before

For a deploy after which the boards get no file in. It needs no build and no change in git, and it puts the code, the lists and the settings of that version back.

1. **Before each deploy** write down the id of the version that runs. `npx wrangler deployments status` in `gateway/` shows it with `(100%)`.
2. After the deploy look if the next file of a board arrives. A board sends one each 15 minutes.
3. When none came 10 minutes after the quarter of an hour, go back with that id.

   ```sh
   npx wrangler rollback <version id> --name opensensor-gateway --message "the board does not upload" --yes
   ```

   *Check.* `npx wrangler deployments status` shows that id with `(100%)`, and `curl -s -w ' %{http_code}\n' https://<host name>/` with the host name of the gateway gives `MethodNotAllowed` and 405. *Way back.* `npm run deploy` from `main`.

- **Never go back over the end of a key.** A version from before it has the old line in its list, so the ended key works again. Then correct `main` and deploy. To hold the uploads until then, [stop all of them](#end-the-key-of-one-thing).
- **Never go back to a version without states** once a Thing in the database has one, since it reads none.
- **Never go back in production to a version without `for` in the answer of `/v1/key`**, of the gateway or the desk, once the page for trips is open there, since [the app goes by it](desk.md#what-the-app-does).
- **Put each Thing with a wait in the database on hold before you go back to a version from before `0006_moving.sql`**, also one whose yes has ended, since that version knows no yes and no wait. [This question](#which-things-have-a-yes) finds them. Free each one when the new version runs again. A version from before `0007_pause.sql` does not know the pause, so use the hold there.
- **Close the page for trips and wait an hour before you go back to a version from before `0009_trips.sql`**, with `npm run desk:trips-close:dev`. That version knows one kind of yes only, and after an hour no yes waits any more. When boards get no file in and an hour is too long, close the whole desk with `npm run desk:close:dev`, go back at once, and open the desk an hour later. After the next deploy wait an hour too before you open the page for trips again. A place whose first file has to wait while that version runs looks like one with a key from a maintainer after it, so its phone gets no yes for trips and a maintainer writes it down. Production has no such page and needs none of it.
- Do not delete the database and change no secret between the deploy and the way back.

**What the board does after it.**

| It got | What it does | What you do |
| --- | --- | --- |
| 503, another 5xx, 429 or no answer | Waits and tries again by itself, at first after 30 seconds and at most after an hour | Nothing. It can be up to an hour late, and no file is lost |
| 401 or 403 | Stops until a person acts, and going back does not wake it | Look at `err` and `http` of page 11 in the app first, since they say why. Then send `up.retry=1`, near the board. A saved change of the upload settings does the same |

### When the database goes back in time

Before it goes back, write down which Things are on hold or ended and which have a yes for moving or had one. This shows all of them, in `gateway/`.

```sh
npx wrangler d1 execute opensensor-gateway --remote --command "SELECT id, version, stopped, strftime('%Y-%m-%dT%H:%M:%SZ', waits, 'unixepoch') AS waits, strftime('%Y-%m-%dT%H:%M:%SZ', moves, 'unixepoch') AS moves FROM things WHERE stopped IS NOT NULL OR waits IS NOT NULL"
```

Write `npm run desk:pause` behind the command that takes it back, with `&&` between the two, so that it runs at once.

When the database goes back to before `0007_pause.sql`, it has no pause. Then first add the tables with `npx wrangler d1 migrations apply opensensor-gateway --remote`, and pause after that.

1. **`npm run desk:pause` in `gateway/`.** From then on each Thing of the database gets a 503, so its board waits and loses nothing. It needs no deploy. It closes [the desk](desk.md#owner-setup) too, since that switch goes back with the rest. The boards in `hosted.json` notice nothing.
2. **Bring each yes for moving back** to what you wrote down, one command for each Thing that had `waits`. It works only during the pause.

   | You wrote down | Command |
   | --- | --- |
   | `waits` and `moves` | `npm run desk:moving-back -- <uuid> <waits> <moves>` |
   | `waits` alone, so the yes had ended | `npm run desk:moving-back -- <uuid> <waits>` |

   *Check.* It names the two times. Use only times that you wrote down. For a yes that stands nowhere use [`desk:moving`](#the-yes-of-a-thing-in-the-database) with its three steps, and the files of trips from before its new time are refused for good, so tell the owner to copy them first.
3. Run `npm run deploy`. It writes the lines of [what stays ended](#what-stays-ended) again. It can stop and name places that had ended and are in use again. End each of them as it says, and run it again.
4. Look at the Things that changed since that minute. Set each hold and each end that you wrote down again, with [the commands](#hold-free-and-end-a-thing). A Thing whose key was changed needs another new one, and one that came after that minute is gone and stops with a 403 until a maintainer gives it a key. **One that you wrote down with `waits` and that is gone now, or that `desk:moving-back` refuses, never gets a line in `gateway/hosted.json`**, since its files would wait no more. Ask its owner for a factory reset, which gives the board a new UUID.
5. `npm run desk:resume`. The boards go on by themselves, within an hour. Until then each deploy, `desk:open`, a new key and the daily run say that all of them wait.
6. Set the places of a day again when you had changed them, and open the desk. The switch of its page for trips went back too, so in development set that one again.

For development each of these has `:dev` at its end, such as `npm run desk:pause:dev`, `npm run desk:resume:dev` and `npm run desk:moving-back:dev`.

## Owner setup

Do this once. Nothing of it is done by a workflow. You need an owner or maintainer of the account at source.coop and access to
Cloudflare on the free plan. Commands for the Worker run in `gateway/`.

- [ ] 1. **Move the DNS of the domain** to Cloudflare, see [below](#the-host-name). The host name stands in `gateway/wrangler.toml` and stays as it is.
- [ ] 2. **Compare the store.** `UPSTREAM`, `BUCKET` and `PREFIX` in `gateway/wrangler.toml`, put together with a `/`, must be the
  repository variable `CATALOG_STORE_URL`. `gh variable get CATALOG_STORE_URL` shows it.
- [ ] 3. **Make the service account** for the Worker alone. Its key goes into a new file.

  ```sh
  source-coop auth login
  source-coop service-account create walkthru-earth--opensensor-gateway --name "OpenSensor gateway" \
    --access walkthru-earth/opensensor-space=write --key "Cloudflare Worker" --expires never --out ~/opensensor-gateway-source.txt
  ```

  **This key never ends by itself**, so nothing has to be renewed. Say `never` in the command, since without it a key ends after 90 days, and then all hosted uploads get 503 and wait on the cards of the boards.
  In return only a person ends it. [Revoke it by hand](#a-key-of-sourcecoop-that-never-ends) when somebody else may have it, and when nothing uses it any more.
- [ ] 4. **Make the master secret** and its check value. Keep the file in a password manager. Without it no key of a board can be made again.

  ```sh
  (umask 077 && openssl rand -base64 32 > ~/opensensor-gateway-master.txt)
  node scripts/host-thing.mjs --check --master ~/opensensor-gateway-master.txt
  ```

  The second command runs in the folder of the repository. It prints the line `SETTINGS_CHECK` for `gateway/wrangler.toml`, which is public and goes to main with a pull
  request. Make a new one whenever the master secret, `HOSTNAME`, `UPSTREAM`, `BUCKET`, `PREFIX` or `REGION` changes.
- [ ] 5. **Deploy** from main. The Worker answers 503 until it has both secrets and they are the right ones.

  ```sh
  npm ci --ignore-scripts --prefix ..
  npm ci --ignore-scripts
  npx wrangler login
  npx wrangler whoami
  npm run deploy
  npx wrangler secret put MASTER_SECRET < ~/opensensor-gateway-master.txt
  npx wrangler secret put SOURCE_KEY < ~/opensensor-gateway-source.txt
  ```

  `whoami` must show the account that has the domain. Then delete `~/opensensor-gateway-source.txt`.
- [ ] 6. **Set the rules of the domain**, see [below](#the-rules-of-the-domain).
- [ ] 7. **Try it with one board of your own**, with the [checklist](#the-first-real-upload). It needs a key like any other board, see [For a maintainer](#for-a-maintainer).
  Nobody else gets a place before that list is done.

| Later | What to do |
| --- | --- |
| A new key of source.coop in place of the old one | `source-coop service-account sign-in add walkthru-earth--opensensor-gateway --key worker --expires never --out <file>`, then `secret put SOURCE_KEY`, and delete the file. When an upload went in, [revoke the old key](#a-key-of-sourcecoop-that-never-ends) |
| A key of source.coop that nothing uses any more | [Revoke it](#a-key-of-sourcecoop-that-never-ends) on the same day |
| Somebody else may have the key of source.coop | Disable the service account first, which ends the writes within about a minute. A session that is open lives on after its key is revoked [1]. So wait 12 hours, the longest a session can last, before you enable it with a new key. [Revoke the old key](#a-key-of-sourcecoop-that-never-ends) in between |
| Somebody else may have the master secret | Make a new one with a new `SETTINGS_CHECK`, merge that, deploy, and set the secret. **All keys of all boards end with that**, so each owner needs a new key |

### A key of source.coop that never ends

Nobody is reminded of such a key, so these three are for a person. The same holds for the key of [development](environments.md#the-gateway-of-development), with the name of its account.

```sh
source-coop auth login
source-coop service-account view walkthru-earth--opensensor-gateway
```

- **See which keys there are**, with the commands above, which change nothing. `view` lists each one with its label and its hint, the last six characters. Look at it after each change of a key. Only the one that the Worker has may be there.
- **Revoke one.** `source-coop service-account sign-in remove walkthru-earth--opensensor-gateway key:<hint>` ends it for good and asks first. Compare the hint, since without its own key the Worker answers 503 to all, at the latest when its session ends. The boards wait then and lose nothing.
- **A key with an end that is in use already** needs no new one. `source-coop service-account sign-in edit walkthru-earth--opensensor-gateway key:<hint> --expires never` changes it.

### The first real upload

The tests run against a stand in for source.coop. This list shows the rest, with one board of your own that stays in one place. Its readings are public from the
first upload on. `<host>` is `HOSTNAME`, and `<uuid>` the Thing. Stop at the first step that does not show what it should.

**Which Thing.** Step 11 deletes all files that the Thing has in the store. No other step deletes anything.

- **A Thing with no entry in `things/` and no files in the store** does the whole list.
- **A Thing of your own that has files already** can do steps 1 to 10. Its key needs `--known` in `host-thing.mjs`, and step 9 needs no new entry. The board sends the files on its card again
  and gets a 412 for each one that is there, so a new file can take a while. **Leave step 11 out.** Do it later with a Thing that may lose its files. The places do not open before that.

**Before the switch**, note the old upload target of the board, since the new one replaces it with its key.

The board needs a firmware that knows `up.public_endpoint`. Run the commands of steps 6 and 8 in one folder outside of this repository, since they write files and `npm run deploy` refuses a
checkout with new files in it. The sign in of step 8 stays in its terminal, so use a new one after that step.

- [ ] 1. **The name.** `curl -sS -o /dev/null -w '%{http_code}\n' https://<host>/` prints 405, with no warning about the certificate. 503 means that a secret or a setting does not fit.
- [ ] 2. **The other names of the domain** still open over https, and `dig +short` shows the same address or name for each as before.
- [ ] 3. **The rate rule.** Run this from another network than the one of the board. It prints 405 first and 429 later. The counting is not exact, and the first 429 can come after more than 20 lines. So run it again when none comes.
  With a `workers.dev` name there is no such rule, and all lines are 405.

  ```sh
  for n in $(seq 1 40); do curl -sS -o /dev/null -w '%{http_code}\n' https://<host>/any; done
  ```
- [ ] 4. **The test upload.** Give the board its key and settings and run the test in the app. It passes, so the browser check lets a board through.
- [ ] 5. **The first files.** Wait for a Parquet file, its File Item and the Collection. `https://data.source.coop/walkthru-earth/opensensor-space/dev/thing=<uuid>/collection.json` opens in a browser with no login. Its `updated`
  is the end of the last file, its license is `CC-BY-4.0` and it names `data.source.coop` and not `<host>`. The Parquet file there has the same SHA-256 as the one on the card.
  `curl -sS <address> | shasum -a 256` prints the one of the store, and `shasum -a 256 <file>` the one of the card.
- [ ] 6. **A wrong MD5.** The Worker does not use it, so it answers with an ETag, and the next file of the board goes in as before. `<key file>` is the
  file that `host-thing.mjs` wrote, so keep it until step 10. The setting in `aws.config` makes the AWS CLI sign the body. Without it the CLI sends no SHA-256 over https, and the Worker refuses that.

  ```sh
  echo '{}' > probe.json
  printf '[default]\ns3 =\n  payload_signing_enabled = true\n' > aws.config
  (export AWS_CONFIG_FILE=aws.config AWS_ACCESS_KEY_ID=<uuid> AWS_SECRET_ACCESS_KEY="$(cat <key file>)" AWS_REGION=us-west-2 AWS_REQUEST_CHECKSUM_CALCULATION=when_required
  aws s3api put-object --endpoint-url https://<host> --bucket walkthru-earth --body probe.json --content-md5 AAAAAAAAAAAAAAAAAAAAAA== \
    --key "opensensor-space/dev/_probe/thing=<uuid>/overwrite/0123456789abcdef0123456789abcdef-1.json")
  ```
- [ ] 7. **A session that ends.** A session at source.coop lasts an hour. Leave the board on for three hours. Each file of 15 minutes arrives, and the app shows no fault that stays. Then run
  `source-coop service-account edit walkthru-earth--opensensor-gateway --disable`, wait for the next file, and the app shows a 503 and no stop. After `--enable` all waiting files arrive.
  The pause of a board doubles with each 503, up to an hour. So wait that long, or use retry in the app.
- [ ] 8. **The answer to an ended session.** The Worker takes 401, 403 and a 400 with the code `ExpiredToken` as an ended session, and any other 400 as a fault of one file. Run `source-coop auth login`, then
  `source-coop creds | grep -o '"Expiration[^,}]*'`, which shows when your own session ends, and `eval "$(source-coop creds --format env)"` in the same terminal. After that time run this there. It prints 401, 403, or 400 with `<Code>ExpiredToken`,
  and writes nothing. When it prints another code with a 400, do not go on. `gateway/src/source.ts` needs that case first.

  ```sh
  aws s3api put-object --endpoint-url https://data.source.coop --region us-west-2 --bucket walkthru-earth --body probe.json --debug \
    --key "opensensor-space/dev/_probe/thing=<uuid>/overwrite/0123456789abcdef0123456789abcdef-1.json" 2>&1 | grep -oE '"PUT [^"]+" [0-9]{3}|<Code>[A-Za-z]+'
  ```
- [ ] 9. **The daily run.** Add the Thing to `things/` as [any other](../README.md#add-a-thing). The merge starts the daily workflow. With an entry that is there already, wait for the next daily run. It ends green, the Thing is on the network page with its last reading, and
  the root `catalog.json` of the store links it. The year and month Catalogs open. Look once more after the scheduled run of the next day.
- [ ] 10. **The end of a key.** Follow [End the key of one Thing](#end-the-key-of-one-thing). The key still works after the merge and no more after the deploy. The board gets a 403 and stops. Then
  make a new key, merge and deploy. The Thing has files now, so the script wants `--known`, and it never writes over a key file, so give it another name.

  ```sh
  node scripts/host-thing.mjs <uuid> --master ~/opensensor-gateway-master.txt --known --key-file ~/opensensor-<uuid>-new.key
  ```

  The command of step 6 with the old key file now prints `SignatureDoesNotMatch`. The board sends what waited once it has the new key. Then delete both key files.
- [ ] 11. **The removal**, only with a Thing that may lose all its files. End the key again and follow [Take the files of one Thing down](#take-the-files-of-one-thing-down) to its end. The next daily run ends green and does not bring the Thing back.
- [ ] 12. **Look at the Worker** in the dashboard of Cloudflare, tab **Metrics** [14]. The CPU time stays below 10 ms, and the number of requests fits the files that were sent.
- [ ] 13. **Write down** what you saw in [What was tested](#what-was-tested), also what was different, and take it out of the list of what was not.
- [ ] 14. **Open the places**, once step 11 was done too. Take out the note at the top of this page and the first block of `hosting.yml` and `hosting-moving.yml` in `.github/ISSUE_TEMPLATE/`, all in one pull request. A test
  checks that they go together. Then answer the requests that waited.

### The host name

A board remembers its uploads by the address of the Worker. With another name each board sends all its files again and gets a 412 for each. So the
name stays the same for good once the first board has it. It is a name on the domain of the network, and it stands in `gateway/wrangler.toml` only, in the
route and in `HOSTNAME`. It can move to another service later, and the boards notice nothing. The DNS of the whole domain has to be at Cloudflare before the first
deploy, since the free plan has no way to give it one name only [6] [7].

**For a network of your own, without a domain at Cloudflare.** A `workers.dev` name needs no DNS. Set `workers_dev = true` in `gateway/wrangler.toml`, take the
`[[routes]]` out and write the name into `HOSTNAME`. The name belongs to Cloudflare, so another service means a new name. Cloudflare says that it is for projects that
are not critical [10]. It has no rate rule in front of the Worker, and Browser Integrity Check is always on [8]. Whether each board passes that was not tested.

The scripts refuse a file where the route, `workers_dev` and `HOSTNAME` do not fit together. With the `[[routes]]`, `wrangler dev` gives the Worker the name of the
route as its host and not `localhost`, so for a try on your computer take it out of a copy.

**Move the DNS of the domain.** The domain stays at its registrar, and only its name servers change. Nothing that works today should notice it. Take the time for all steps on one day.

1. **Copy each record** from the panel of the present DNS host, with name, type, value and TTL. That list counts, since a lookup from outside
   finds only names you ask for. Look for the website and its subdomains (A, AAAA, CNAME), mail (MX, and TXT for SPF, DKIM and DMARC), proofs of ownership (TXT, also
   names that start with `_`) and CAA. Copy redirects and mail forwarding of the panel too, since they are no records and end with the move.
2. **DNSSEC.** When it is on, turn it off at the registrar first and wait until `dig +short DS <domain>` shows nothing and a day has passed. With
   DNSSEC on, a change of the name servers can make the domain unreachable [6].
3. **Add the domain at Cloudflare** on the free plan, in the account of the Worker. Cloudflare looks for the records and may miss some [6]. Compare each one with your list and add what is missing.
4. **Set each record to DNS only**, the gray cloud, above all the name of the registry and the other sites on GitHub Pages. They then answer as before, and GitHub goes on
   to renew their certificates. Make no record for the name of the Worker. The deploy makes it, and an existing CNAME would stop that [11].
5. **Compare before the change.** Cloudflare names two name servers. Ask one of them and the present one for each name and type of your list. The answers must be the same.

   ```sh
   dig +short @<new name server> registry.<domain> CNAME
   dig +short @<present name server> registry.<domain> CNAME
   ```
6. **Change the name servers** at the registrar. It can take up to 24 hours [6]. Leave the records at the old host as they are until step 7 is done. The way back is to put
   the old name servers in again. It works only while they still answer for the domain, so ask one right after the change with
   `dig +short @<old name server> registry.<domain> CNAME`. When it has no answer, the way back is the list of step 1.
7. **Check after the change** and once more on the next day. Each site opens over https, the registry with its form, the app and the main page too. GitHub shows no warning in the
   Pages settings of each repository. Send and receive a mail when the domain has mail. Run the daily workflow once by hand.
8. **DNSSEC** can go on again now, with the values that Cloudflare gives for the registrar [6].

### The rules of the domain

Only for a name on your own domain, after the deploy. Boards answer no question that is made for people, so nothing may ask one.

1. **Browser check off for the name.** Under **Rules**, **Configuration Rules**, make a rule for the host name in `HOSTNAME` with **Browser Integrity Check** off. The free plan has 10 such rules [8].
2. **Bot Fight Mode off** for the domain. It cannot leave out one name [12].
3. **The rate rule.** The free plan has one rule. It can look at the path and not at the host name, it counts each IP address over 10 seconds, and it blocks for 10
   seconds [9]. Under **Security**, make a rate limiting rule for a path that starts with `/`, which is each path, 10 requests in 10 seconds, action **Block**. Blocked requests get a 429 [9], and a board waits
   and tries again. Boards behind one address share this limit. The rule meets
   only the Worker **as long as every other name of the domain is DNS only**. With another name behind Cloudflare its visitors would count too, so look at this rule first.
4. Send the test upload of step 7 of the setup again after each change here.

## Limits

- **Every request counts to the day**, also one that is refused. The rate rule in front lowers what one address can use, since only requests that reach a Worker count [5]. It
  counts in each data center on its own [9] and sets no limit for the whole account. The paid plan has no limit for a day [4].
- **Requests.** The free plan has 100,000 requests a day for the whole Cloudflare account, and the Worker in `intake/` counts to it [4] [5]. A board makes
  about 480 a day, a Parquet file, a File Item and three documents for each 15 minutes. That is **about 200 Things**, less when boards catch up after a time without
  network. When the day is used up, Cloudflare answers for the Worker with its error 1027 until midnight UTC [4]. What a board does
  with that answer was not tested. A board that sends a full card uses up to 28,800 requests a day, so let two of them start one after the other.
- **Storage.** A key can fill at most 28,800 files with 256 KiB in a day, which is **about 7 GiB**. The limit for each Thing counts in each Cloudflare location on
  its own [3], and with all of them together the 100,000 requests of the account end at about 24 GiB. The next daily job then
  [names the Thing](#a-thing-with-too-much-data). GitHub can start that job some hours late.
- **CPU.** The free plan gives 10 ms for each request [4]. On a laptop with Node.js a normal file took less than 1 ms, and the largest
  allowed ones about 3 ms.
- **The daily listing is the first limit to come.** The daily job lists every file of the store. A Thing writes about 70,000 files a year, and source.coop
  was measured at about 1 second for 1000 names. The listings have 30 minutes together, which is about 25 years of data of all Things
  together, so 25 Things with one year each or 50 with half a year. A listing by month would lift this, and it is not built.

**One Thing cannot stop the Catalogs of the others.** The daily job looks at each Collection alone first, in a thread with a time limit. One that would
break a Catalog, has a date in the future, or makes too many or too large documents, is left out, and so is a folder that takes more than about 4 minutes to list
or [holds too much](#a-thing-with-too-much-data).
Its published links stay, the others go on, and the job ends red so that somebody looks. See [store-catalogs.md](store-catalogs.md#one-thing-and-the-others).

## What was tested

On 2026-12-28, on a computer with a stand in for source.coop.

- The tests in `gateway/test/` and `test/hosting.test.mjs`. The signer of the tests makes the signatures that the host tests of the firmware pin at `dc4aa399`.
- The Worker in the local runtime of Cloudflare, `wrangler dev`, with a whole round of uploads, paths with dots and double slashes sent as they are, and the rate limit.
- The checks of the content accept the Collection, a File Item and a Parquet file of a real board, read from the public store.

On the same day, from outside against a deployed Worker with a name on its own domain.

- A GET and a DELETE, a PUT with no signature and one with an unknown key. The answers were those of [the table](#what-the-worker-checks).
- The rate rule with 40 requests one after the other. The first 429 came after 26.
- The commands of steps 6 and 8 of the list with a made up key. The AWS CLI 2.44.8 put the bucket into the path and signed the body, and the answer was `InvalidAccessKeyId`.
- The two `shasum` lines of step 5, with a Parquet file of the public store and the hash in its File Item.

On 2027-01-01, on a computer, the list in the database. The steps of a deploy and the Worker ran with the local D1 of wrangler 4.177.0 for both sides, `npm run test:local` in `gateway/`, and the Worker in the local runtime of Cloudflare too. The daily report was tested there with a key made for the tests, and the check with the public store. The Worker was also tested with a database that is missing, slow, broken, empty or of the other side.

**Not tested.** The daily report with a real token of GitHub and as jobs of a real run, the database at Cloudflare and how long an answer of it takes, a trip of a board that moves, a real board that gets `ObjectNotAccepted`, the browser check with a board, how source.coop answers many sign ins and a session that has ended, a real board, the app, a write to source.coop with a service account key, an answer after the free
plan is used up, and the commands that delete files. [The first real upload](#the-first-real-upload) has a list for that.

The upload with a wrong MD5 in that list went in with the AWS CLI 2.44.8 against the Worker in the local runtime.

## Other catalogs

Only Things are hosted. For another dataset use your own repository with the
[Portolan template](https://github.com/portolan-sdi/portolan-catalog-template) and your own store, or propose it to the
[Portolan community](https://github.com/portolan-sdi/portolan-data).

## Sources

Read on 2026-12-28.

1. <https://docs.source.coop/automated-access>
2. <https://h3geo.org/docs/core-library/restable>, resolution 8, the average
3. <https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/>, counted in each location on its own
4. <https://developers.cloudflare.com/workers/platform/limits/>
5. <https://developers.cloudflare.com/workers/platform/pricing/>
6. <https://developers.cloudflare.com/dns/zone-setups/full-setup/setup/>
7. <https://developers.cloudflare.com/dns/zone-setups/partial-setup/> and <https://developers.cloudflare.com/dns/zone-setups/subdomain-setup/>
8. <https://developers.cloudflare.com/waf/tools/browser-integrity-check/> and <https://developers.cloudflare.com/rules/configuration-rules/>
9. <https://developers.cloudflare.com/waf/rate-limiting-rules/> and <https://developers.cloudflare.com/waf/rate-limiting-rules/parameters/>
10. <https://developers.cloudflare.com/workers/configuration/routing/workers-dev/>
11. <https://developers.cloudflare.com/workers/configuration/routing/custom-domains/>
12. <https://developers.cloudflare.com/bots/get-started/bot-fight-mode/>
13. <https://docs.source.coop/infrastructure>
14. <https://developers.cloudflare.com/workers/observability/metrics-and-analytics/>
15. <https://developers.cloudflare.com/d1/platform/pricing/>, read on 2027-01-01
16. <https://developers.cloudflare.com/d1/reference/time-travel/>, read on 2027-01-01
