# Languages

The texts of the network page, of the intake form and of the page for guests are in `intake/public/lang/`, one file for
each language. A new language is one new file and no code. The network page comes in
each of them. The form shows each language whose consent text is approved, see
[how the form chooses](#how-the-form-chooses).

| File | What |
| --- | --- |
| `en.json` | The English texts. All other languages follow it |
| `ar-EG.json` | Egyptian Arabic |
| `intake/src/consent.ts` | The approved consent texts, version and SHA-256. Only a maintainer changes it |
| `index.json` | The languages the form may use. `npm run deploy` writes it, and git ignores it |

## Add a language

1. Find the tag of the language, such as `fr`, `sw` or `pt-BR`. The file name is the tag,
   so `intake/public/lang/fr.json`.
2. Copy this start and change the tag, the name and the direction. The name is what its
   speakers call it. `dir` is `ltr` for left to right and `rtl` for right to left.

   ```json
   {
     "tag": "fr",
     "name": "Français",
     "dir": "ltr",
     "form": {
       "send": { "en": "Send", "text": "Envoyer" }
     }
   }
   ```
3. Add more texts from `en.json`, in the groups `shared`, `network`, `form` and `guest`. Copy the
   English into `en` with no change and write yours in `text`.
4. Leave out what you do not know. That text is then in English. Half a language is fine.
5. Leave out the group `consent`, or read [The consent text](#the-consent-text) first.

Then open an issue or a pull request, see [Who does what](#who-does-what).

## Write a text

- Write how people speak, short and plain. Address one person.
- **Keep each `{name}` as it is.** The page puts something in its place, and you may move
  it to where your language needs it. The table below says what each one is.
- Keep the numbers, with the digits 0 to 9.
- Keep technical names in Latin letters, such as STAC, GitHub, Cloudflare and `collection.json`.
- Write no HTML and no address. The characters `<`, `>`, `&`, `@` and `\` are not allowed, and no
  colon with a letter on both sides.
- Put a space after a dot. A name with a dot, such as `collection.json`, may stand only where the English has it.
- A Thing is the device, a sensor is a part of it. Use one word for each and keep to it.
- Egyptian Arabic uses the words of the e-paper screens, الجهاز for a Thing, الحساس for a
  sensor, السجل for the registry and الشبكة for the network.

| Placeholder | What the page puts there |
| --- | --- |
| `{maker}`, `{publisher}` | The name of who made the page, or who is responsible for the data |
| `{email}` | The address for a removal |
| `{licence}` | A link with the text CC BY 4.0 |
| `{registry_link}` | A link with the text `registry_link` of the same group |
| `{status}` | The word for the status, such as `status_invalid`. In `status_carried` it can be the whole text `status_stale` |
| `{date}`, `{time}` | A day like 2026-12-27, or a time like 2026-12-27 14:05 UTC |
| `{days}` | A number of days, now 30. Write the word for days as it is after 30 |
| `{id}`, `{example}` | The word `id` as code, and an example of a Thing id |
| `{path}` | The end of a Collection address, as code |
| `{at}` | The at sign |
| `{host}`, `{start}` | A host name, and the first characters of a receipt |

## What is checked

`npm test` and `npm run deploy` read all files. A message names the file and the key.

| Fault | English | Arabic | Other languages |
| --- | --- | --- | --- |
| A text is missing | Error, the pages have it | Error | Warning, that text is in English |
| `en` is not the English text of today | | Error | Warning, that text is in English |
| The same in the consent text | | Error | Missing is a warning, old is an error |
| Unknown key, or a key that stands twice | Error | Error | Error |
| A placeholder or a number was changed | | Error | Error |
| HTML, an address, a host name, a hidden character, or a text nobody can see | Error | Error | Error |
| More than twice the length of the English and 40 characters | | Error | Error |
| Wrong tag or direction, or no name | Error | Error | Error |

The joiners ZWJ and ZWNJ and the marks LRM and RLM are allowed, since some languages need them, but not
many in a row. The tests print how complete each language is, and a deploy prints the texts that are missing.

The search for an address finds `//`, a scheme such as `mailto:`, `www.`, each form of `@`, and a
name with a dot that the English does not have. It cannot find all, such as an address in words, a word with
a letter that looks like another one, or an insult. So **a person still reads each file**.

## The consent text

The group `consent` says what happens to the data of a person, and the person agrees to it.
So it is all or nothing.

- It must say exactly what the English says, with nothing softened, added or left out.
- `version` is the English version, a dash and the tag, such as `2026-12-25-fr`.
- **The file cannot approve itself.** The list in `intake/src/consent.ts` names each approved version
  with the SHA-256 of the whole block, the version and all its texts. The owner of the registry approves a
  text, or the manager agent the owner gave this to, an AI. A maintainer then adds that line. `npm test` prints the SHA-256.
- A version that is not in the list is not approved. Until it is there, the whole form is in English for that
  language, never a mix. The network page does not need it and uses the language.
- A version that is in the list with another text is an error. So each change after an approval needs a new
  version, `-2` at the end and then `-3`, and a new approval.
- When the English changes, it gets a new date, and each translation must follow in the same
  pull request. Take the whole group out of a language nobody can update.

**The Egyptian Arabic.** An AI wrote it. The owner gave the approval of its texts, with the consent text, to the
manager agent of this repository, which is an AI too. That agent read them beside the English and approved them, and
the version `2026-12-25-ar-EG` is in the list. No native speaker and no lawyer read them. Corrections are welcome, in
an issue or a pull request.

## Who does what

- **You are not a maintainer.** Open an issue with your texts, or a pull request from your fork.
  The check `Entries` fails on that pull request, because it allows only files in `things/` from
  people who are not maintainers. The tests do not run for a fork. Both are on purpose and not your fault.
- **A maintainer** reads the file, puts it on a branch of this repository and opens the pull
  request from there, with you as the author of the commit. The tests run then.
- **A native speaker other than the author** reads the texts before the merge. Name that
  person in the pull request. A text from a machine needs this even more. When nobody has done it, the pull
  request and this guide must say so.

## How the form chooses

1. `lang` in the link of an app, see [intake.md](intake.md#first-release-and-later). It counts alone, so a language
   that is not in the list gives English.
2. The languages of the browser, in their order.
3. English.

The whole tag counts first and then the language alone. So `ar` and `ar-SA` find `ar-EG`, and `pt-BR` finds `pt`.
`ar_EG` is read like `ar-EG`, since some phones write tags so.
The person can change it in the menu at the top. Nothing is stored, so the next visit starts the same way
again. A change keeps what was typed and the receipt. It clears the tick of the consent, since the person has not
read that text in the new language. When a file does not load, the language on screen stays.

## For developers

- The page for guests, `guest.html` with `guest.js`, works like the form. It has no consent text, and its texts are in the group
  `guest`. It offers the languages of the same `index.json`, and a text that is missing is in English.
- `readLanguages()` in `scripts/lib/languages.mjs` reads and checks all files. It gives a list with
  English first, and each language has its texts with English where one is missing. `missing` names
  those, so that a page can mark them as English. It throws when a file is wrong.
- `formReady` says if the form may use a language, and `formList()` gives the list for `index.json`.
- `CONSENTS` in `intake/src/consent.ts` is the list. The Worker accepts each version in it, also an older one, until a
  maintainer takes it out. `consentHash` of a language is what goes in it. Put the version in
  `intake/registration.schema.json` too, a test compares them.
- `partsOf(text)` splits a text at its placeholders, so that a page can put an element between two
  pieces of text. Never put a text in HTML without `escapeHtml`.
- **One folder for both pages.** The Worker serves only `intake/public/`, and the build of the
  network page can read any folder. So the files are there, and nobody copies anything.
- `intake/ready.mjs` runs in `npm run deploy`. It checks the files and writes `index.json`.
- A browser gets a file as it is in git. So the form takes `text` only when `en` is the English text it has itself,
  and shows the English for all others, marked with `lang` and `dir`. It does not load `en.json`. Its English is
  in `index.html` and `form.js`, and the tests compare both with `en.json`.
- In `index.html` an element with `data-text` shows one text, and an element with `data-slot` inside of it stands at a
  placeholder.
- Show an address, an id, a path and a receipt from left to right and apart from the text around it, with
  `dir="ltr"` on a `bdi` or `code` element. The font for Arabic is in [brand.md](brand.md#the-font-for-arabic).
