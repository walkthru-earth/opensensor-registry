# The add a Thing page

The page in `admin/` lets an owner add a Thing without git. It is
[Sveltia CMS](https://github.com/sveltia/sveltia-cms) 5.28.1, served from a copy
in `admin/`, so the page uses no CDN. It saves one file,
`things/<thing-uuid>.yaml`, in the contributor's fork and opens a pull request.

It works on the repository `walkthru-earth/opensensor-registry`, branch `main`.
Facts below were checked on
2026-12-25. Numbers like [3] point to the list under Sources.

Sign in needs the owner setup below. That is the Worker that `base_url` in
`admin/config.yml` names, the OAuth app and its two secrets in the Worker. The network page links
here only when `FORM_SIGN_IN` is `true`. Set it after the test by hand.

The page follows the language of the browser. It is in English, and in Arabic from right to
left for a browser set to Arabic, see [Languages](#languages).

## Add a Thing (for contributors)

You need your `collection.json` on a public `https://` address. This page also
needs a GitHub account for sign in. The contact may be an email address, which
lets a person without an account be named as the contact.

1. Open the admin page and choose **Sign In with GitHub**.
2. The first time, the CMS asks to make a copy (a fork) of the registry on your
   account. Accept it. If you decline, sign in stops [1].
3. Open **Things** and create a new one.
4. Fill the form.
   - **Collection URL.** Starts with `https://` and ends in
     `/thing=<uuid>/collection.json` with the UUID in lower case. The file gets its
     name from it, so you type the UUID nowhere else.
     No `?`, `#` or `@`, so a signed URL is not accepted.
   - **Public contact.** Your GitHub username is filled in and can stay. The pull
     request check compares it with the author. It is public in the repository and its
     git history. You can type an email address such as `owner@example.org` in its
     place. Then only a maintainer can change or remove the entry later.
   - **Notes.** Optional, at most 280 characters. Everyone can read it.
5. Save. A saved draft stays in your fork and nobody sees it [1].
6. Choose **Send for Review**. This opens the pull request [1]. If you chose
   **Later**, change the entry status to **In Review** when ready.
7. The checks and a maintainer look at the pull request. To fix something, open
   the same entry, change it and save.

The saved file looks like this. An empty notes field is left out.

```yaml
collection: https://data.example.org/net/thing=3f2b9c1e-6a7d-4e58-9b1c-2d4f6a8e0c13/collection.json
contact: example-owner
```

To remove a Thing that is already merged, open a normal pull request on GitHub
or ask a maintainer. Delete is off in this page.

## Add a Thing without an account

`admin/guest.html` is the same CMS with another config, for a person with no GitHub account.
It asks for the Collection address and notes, and for no contact.

1. The start page has **Sign In with GitHub** and under it **Continue without an account**.
2. The second one opens the form in the same tab. A line at the top says that nothing is sent yet.
3. The guest fills in the form and chooses **Save**.
4. The same tab opens the page of the Worker in `intake/`, see [guest.md](guest.md), with the bot check and the **Send** button. The
   Worker opens the pull request.

Back on that page shows the form again with the values in it. The arrow of the form leads to the start page.

**The switch.** The start page has the link only when the build runs with `FORM_GUEST=true`. The build then adds
two scripts to `admin/index.html`, and without it that file is the one of this repository. Set the
repository variable `FORM_GUEST` after a test of the Worker page by hand. `daily.yml` hands it to the build step
like `FORM_SIGN_IN`. The page itself is on the site also without the switch, and nothing links to it.
The home page leads to the start page only with `FORM_SIGN_IN`, so a guest who comes from there needs both switches on.

**The address.** The form sends nothing by script. It opens this address, and a browser never sends the part
after `#` to a server.

```text
https://opensensor-intake.walkthru-earth.workers.dev/guest#thing=<uuid>&collection=<encoded>&notes=<encoded, optional>&lang=<en or ar-EG, or left out>
```

Anyone can write such a link by hand, so the Worker page must check each value again.

**How it works with the unchanged CMS.**

| File in `admin/` | What it does |
| --- | --- |
| `guest.yml` | The config, with the `test-repo` backend of the CMS. The look and the shared fields are those of `config.yml`, a test compares them |
| `guest.js` | Runs before the CMS. Opens the Worker page from the `postSave` event of the CMS |
| `guest-entry.js` | Takes the place of Immutable.js, which the CMS wants from `unpkg.com` for each event. An import map in `guest.html` names it |
| `guest-texts.js` | Our texts, a block for each language |
| `guest-start.js` | The link on the start page |

- **The stored sign in is safe.** The CMS deletes a stored sign in that is not for its own backend, and all pages of
  this site share one browser storage. So `guest.js` gives the CMS of a guest a storage in the memory of
  the page. It never sees the real one, and nothing a guest types stays in the browser storage. The typed values are
  in the address of the page in the browser history after **Save**, for Back.
- **A sign out in another tab.** Since 5.28.0 the CMS ends its session in all tabs when a person signs out in one. That is
  right for the form with an account. A guest has no session, so `guest.js` stops that message of the browser, and the form keeps what is typed.
- **Which address it takes.** The form takes only an address that ends in `/thing=<uuid>/collection.json`, in lower case and with the
  UUID of the Thing, as the other form does. `guest.yml` has the rule. `guest.js` takes the UUID from the address and puts it in the link.
- **When the next page does not open.** The CMS closes the form after **Save** and calls it saved. When the event did not come by
  then, `guest.js` says that nothing was sent, and shows a link to the next page and one back to the form, both with the values.
- **Another language.** For a browser whose first language has no block in `guest-texts.js`, `guest.js` tells the CMS
  English, and leaves `lang` out of the address. British and other English get the US English of the CMS. The Worker page then chooses by itself.
- **Save as Template** stays in the menu of the form. It saves nothing for a guest. Hiding it with CSS stops the arrow keys in that menu.
- **The policy is stricter.** `guest.html` may talk to this site only, not to GitHub.
- The words Save and Creating are of the CMS and cannot be changed in the config.

## Review and merge (for maintainers)

A contribution is a normal pull request from a fork [2].

1. Open it on GitHub. You can also see it on the Editorial Workflow board in the
   CMS, marked **From a fork**. Merging is done on GitHub [2].
2. GitHub may hold the checks of a fork until a maintainer approves the run [18].
   Read the changed files before you approve.
   The CMS has a **bell** with the reviews that wait for you and the changes that a reviewer asked you for, and a **Review** panel
   beside an entry that has a pull request. **What you write there is public.** The CMS posts each comment and each review on the pull
   request on GitHub, under your name.
3. Check that the pull request changes only one file under `things/`.
4. Check that the checks pass.
5. The check compares a username contact with the author of the pull request. An
   email contact is for you to judge, also when someone changes an existing
   entry.
6. Merge. Closing without merging puts the entry back to Draft for the
   contributor [2].

A maintainer edits an entry with `guest: true` as a file on GitHub,
not in the form, because on the `test-repo` backend the form refused to save it
without a `contact`, and once one was typed it kept both fields, which the check
refuses.

Maintainers with write access do not get a fork. The CMS works on this
repository directly for them [3]. To see what contributors see, sign in with an
account without write access [3].

## Sign in, what to use

### Requirements

One OAuth Worker on the Cloudflare free plan and one GitHub **OAuth app**. Besides GitHub
the Worker is the only provider that sign in needs.

- The Worker hands a token only to the origin of the admin page, by exact comparison.
- The callback URL of the app is one exact address, with no wildcard.
- The app belongs to `walkthru-earth`. Apps owned by the organization get access to it
  without a separate approval [13].
- Decide on token expiry. Sveltia uses a refresh token only when the sign in returned
  one, and works with the access token alone without one [8]. Apps registered from
  2027-01-05 only give tokens that expire after 8 hours [6], and tokens that expire are
  the default for apps registered since August 2026 [7][9]. With such an app the Worker
  must renew tokens.

To renew, Sveltia sends `POST` to the
same address it opens for sign in, `<base_url>/auth`, with the JSON body
`grant_type` = `refresh_token`, `refresh_token` and an empty `client_id` [8].
The sign in message must then carry `refreshToken` next to `token` [8].

### A Worker that exists

[Sveltia CMS Authenticator](https://github.com/sveltia/sveltia-cms-auth)
(`sveltia-cms-auth`), deployed as our own Worker with a GitHub **OAuth app**.

- Open Authoring does not work with a GitHub App [4][5]. The current README
  describes a GitHub App, so do not follow that part. It says an OAuth app still
  works but is no longer documented there [5].
- It passes `public_repo` from `auth_scope` to GitHub and can renew tokens [10].
- Settings are `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` as a secret, and
  `ALLOWED_DOMAINS` with the host name of the admin page. Always set the last
  one [5]. The callback URL of the app is `https://<worker-host>/callback` [5].

### Other ways

- **PKCE.** Sveltia rejects `auth_type: pkce` for GitHub [8].
- **Access token.** Needs no Worker [4]. A contributor must make a token and
  paste it. GitHub fine grained tokens cannot contribute to a public repository
  you are not a member of, so it has to be a classic token [11]. To allow it,
  set `auth_methods` to `[oauth, token]`.
- **Sveltia CMS Additions.** It signs in through a GitHub App [12], so it does
  not fit Open Authoring [4].
- **Netlify.** The default when `base_url` is not set [4]. Not looked at
  further.

## Owner setup, once

1. Create the public repository.
2. The site is one GitHub Pages site on its own subdomain, and the form is
   under `/admin/` on it. It is not a separate host. Set the custom domain in the
   Pages settings. The CMS keeps the sign in data in browser storage [4][8], and
   every page on the same origin can read it. So keep that subdomain for this
   site only, and add no third party script to any of its pages.
3. Deploy the Worker and allow only the origin of the admin page in it.
4. Register the OAuth app and check it against the requirements above.
5. Put the Worker URL in `base_url` in `admin/config.yml`. After the test by hand below
   set the repository variable `FORM_SIGN_IN` to `true`.
6. Repository settings. Keep it public, a public repository already allows forks
   [14]. Protect `main` and require the checks and a review.
7. Publish the site so that `/admin/` is reachable over `https://`.
   `scripts/build.mjs` copies `admin/` into `_site/admin/`.

## Test by hand after setup

None of this has been run with a second account. The first test with a real sign in is under
[What was checked](#what-was-checked). Use a second GitHub account that has no access to the
repository [3]. Use a private browser window.

| Step | Expect |
| --- | --- |
| Open `https://<host>/admin/` | The title and **Sign In with GitHub** |
| Choose it | A popup to GitHub. It asks for public repositories and profile access, **not** private repositories |
| Approve | The popup closes and the CMS asks to fork |
| Accept | A fork appears on the second account and a banner names it |
| Create a Thing | **Public contact** holds the username of the second account |
| Type a test Collection URL, then save | A branch starting `cms/` in the fork, no pull request yet |
| Open the draft again, change the notes and save | The same branch and the same file name |
| Choose Send for Review | A pull request to `main` with one file `things/<uuid>.yaml`, and the checks start |
| Read the file | Only `collection` and `contact`, plus `notes` if typed |
| Sign in as maintainer and open the board | The entry, marked From a fork |
| Close the pull request without merging | The entry returns to Draft for the contributor |
| Come back after more than 8 hours and save again | Saving still works without a new sign in |

Then check that these do not save, an address with a character missing in the UUID, the address of
a Thing that is in the list, and a draft whose address is changed to another Thing. Last, revoke the
test sign in under GitHub Settings, Applications.

## The local copy of the CMS

| File in `admin/` | What it is | Licence |
| --- | --- | --- |
| `sveltia-cms.js` | Sveltia CMS 5.28.1, with four font addresses changed | MIT, `sveltia-cms.LICENSE.txt` |
| `chunks/` | Parts the CMS loads when needed, unchanged | Same package |
| `locales/` | Translations of the CMS, unchanged. Only Arabic now | Same package |
| `fonts/` | Source Sans 3, Noto Sans Mono, Material Symbols Outlined, Latin only | SIL OFL 1.1, and Apache 2.0 for Material Symbols, one file beside each |
| `SHA256SUMS` | SHA-256 of every file here except `index.html`, `config.yml`, `locales.js`, `form.js`, the `guest` files and itself | |

- Package `https://registry.npmjs.org/@sveltia/cms/-/cms-5.28.1.tgz`
  SHA-256 `8f9ccff596d8b5762f88a6ceac953e885aea0cfef8c50b7906fd32951ae05bea`
- Script as published `https://unpkg.com/@sveltia/cms@5.28.1/dist/sveltia-cms.js`
  SHA-256 `2703b8ba09a4402bf498856e87138f59f875c4776fea429d864b95a52a8d3b77`
- Script in this repository, SHA-256 `a183af15b614adc905d27fd612888b15afed1e72a39f77560e90cc46211a2400`
- Fonts, from `https://cdn.jsdelivr.net/fontsource/fonts/`
  - `source-sans-3:vf@6.0.1/latin-wght-normal.woff2` to `source-sans-3-normal.woff2`
  - `source-sans-3:vf@6.0.1/latin-wght-italic.woff2` to `source-sans-3-italic.woff2`
  - `noto-sans-mono@6.0.1/latin-400-normal.woff2` to `noto-sans-mono.woff2`
  - `material-symbols-outlined:vf@5.3.13/latin-wght-normal.woff2` to `material-symbols-outlined.woff2`

The published script loads its fonts from jsDelivr and has no setting for that
[8]. So those four full addresses were replaced with `fonts/<name>.woff2`.
Nothing else changed, and nothing is built. The script also holds other open
source libraries in minified form, see `THIRD_PARTY_NOTICES.md`. The package ships only
its own licence file.

The font licences.

- **Source Sans 3.** `LICENSE.md` of
  `https://github.com/adobe-fonts/source-sans` at tag `3.052R`, the release of
  the version named inside the font files.
  `https://raw.githubusercontent.com/adobe-fonts/source-sans/3.052R/LICENSE.md`
- **Noto Sans Mono.** The licence file of the Fontsource package.
- **Material Symbols Outlined.** Apache 2.0.
  Copyright 2026 Google LLC.  All Rights Reserved.
  That line is from the name table inside the font file. The licence file is
  `LICENSE` of `https://github.com/google/material-design-icons` at commit
  `10ecc14790612ca8fd164e3f4ffe9c16fc50d5b7`.
  `https://raw.githubusercontent.com/google/material-design-icons/10ecc14790612ca8fd164e3f4ffe9c16fc50d5b7/LICENSE`
  The Fontsource package 5.3.13 declares OFL-1.1 in its metadata. We follow
  Apache 2.0, because that is what Google, who makes the symbols, states in the
  README of its repository.

The name, logo and colors of the form are ours. Its fonts [Quicksand](../brand/quicksand.LICENSE.txt)
and [Cairo](../brand/cairo.LICENSE.txt) are the work of others under the SIL Open Font License 1.1. They are in
`config.yml`, `index.html` and the folder `brand/`, see [brand.md](brand.md). An update of
the CMS does not replace them, but look at the sign in page and the form in light and dark
mode after it.

To check the copy, run `shasum -a 256 -c SHA256SUMS` inside `admin/`.

### The file name and the contact

Each entry has an address that ends in `/thing=<uuid>/collection.json`, the check asks for it. So nobody types the UUID.
`admin/form.js` is our own small script. It uses the public interface of the CMS.

| Part | What it does | Without it |
| --- | --- | --- |
| `thing_uuid` in `form.js` | Gives `config.yml` the UUID at the end of the address as the file name | The CMS makes the file name from the whole address |
| `fillIn` in `form.js` | Puts `?contact=<username>` in the address of the form, and the CMS takes first values from there. It takes the place of a contact in a link. It reads only the username from the sign in that the CMS keeps in the browser storage | People type their username. The CMS has a tag for it, but only for hidden fields |
| `isListed` in `form.js` | Refuses a new entry for a Thing that is in `index.json` of this site, whatever its address. It reads that file once for each page. When it cannot, the save goes on. After an entry is removed, the same Thing can be added again when the site is published and the page is loaded again | The CMS adds `-1` to the file name |
| `validate` in `form.js` | Refuses an address of another Thing in a saved entry, since the CMS keeps the file name | It saves, and only the check of the pull request refuses it |
| `CMS_MANUAL_INIT` in `index.html` | The CMS waits for `form.js` to start it, so there is no form when that file did not load. A static text in two languages says so | A wrong file name, as in the first row |
| `unique` in `config.yml` | Refuses an address that is in the list of the CMS, for a draft or an entry that `index.json` does not have yet | The CMS adds `-1` to the file name |
| `allow_incomplete_drafts: false` | A draft must have a good address too | A draft with no address gets a random file name |

Two people can still send the same Thing at the same time. A draft that the CMS knows can come again with another address, and
the CMS then adds `-1` to its name. The check of the pull request refuses each file name that is not a UUID, and says so.

### Languages

The CMS has US English inside and takes every other language from
`https://unpkg.com/@sveltia/cms@5.28.1/locales/<name>.json`. It has no setting for that
address [8], and our policy blocks the host. `admin/locales.js` is our own small script. It
runs before the CMS and sends exactly those addresses of this version to `admin/locales/`.
Every other request passes unchanged. The CMS sets `lang` and `dir` of the page itself.

The buttons and messages of the CMS are formal Arabic, as its authors wrote them. Our own
texts in `config.yml` are Egyptian Arabic. The labels and hints of the fields have a text for
each language, in `label_localized` and `hint_localized`. The CMS has no such option for the
messages of the patterns, so these hold both languages, English
first. The messages of `form.js` are in that file, and the text for a form that did not load is in `index.html`. The name and the description of the collection are in English only. The CMS shows the
description on one line and cuts the rest.

Arabic letters are drawn in Cairo and all others in Quicksand. The CMS takes one font name, so
`admin/index.html` gives both files the name Quicksand, Cairo first and with the range of
[brand.md](brand.md). The browser loads Cairo only when a page shows an Arabic letter. In
English that is only for the messages that hold both languages.

To add a language, run this from the repository root with the name of its file in the package.
Then add the labels and hints of the fields to `config.yml` and `guest.yml`, add a block to `guest-texts.js` and to `form.js`, and run the
headless check below with it. The `lang` of that block is the tag of `intake/public/lang/<tag>.json`, and a test fails when that file
is not there, so add it first, see [languages.md](languages.md#add-a-language). `locales.js` needs no change.

```sh
V=5.28.1 L=fr bash -euo pipefail <<'LANGUAGE'
T=$(mktemp -d)
N=https://registry.npmjs.org/@sveltia/cms
curl -sSfL -o "$T/cms.tgz" "$N/-/cms-$V.tgz"
want=$(curl -sSf "$N/$V" | python3 -c 'import json,sys; print(json.load(sys.stdin)["dist"]["integrity"])')
got=sha512-$(openssl dgst -sha512 -binary "$T/cms.tgz" | openssl base64 -A)
[ "$want" = "$got" ] || { echo "integrity mismatch"; exit 1; }
tar -xzf "$T/cms.tgz" -C "$T"
cp "$T/package/locales/$L.json" admin/locales/
(cd admin && shasum -a 256 "locales/$L.json" >> SHA256SUMS && LC_ALL=C sort -k2 -o SHA256SUMS SHA256SUMS)
LANGUAGE
```

A language with no file here shows the English screen and an error message of the CMS. A text
that the CMS has not translated shows in English.

### Update the CMS

Run both blocks from the repository root with `bash`, `curl`, `python3`,
`openssl`, `shasum`, `uv` and Google Chrome. On Fedora `shasum` is in the package `perl-Digest-SHA`. Read the release notes first. Set `V` to the
new version.

**1. Fetch, verify, copy, change the fonts, write the hashes.**

```sh
V=5.28.1 bash -euo pipefail <<'UPDATE'
T=$(mktemp -d)
N=https://registry.npmjs.org/@sveltia/cms
curl -sSfL -o "$T/cms.tgz" "$N/-/cms-$V.tgz"
want=$(curl -sSf "$N/$V" | python3 -c 'import json,sys; print(json.load(sys.stdin)["dist"]["integrity"])')
got=sha512-$(openssl dgst -sha512 -binary "$T/cms.tgz" | openssl base64 -A)
[ "$want" = "$got" ] || { echo "integrity mismatch"; exit 1; }
tar -xzf "$T/cms.tgz" -C "$T"

rm -rf admin/chunks admin/fonts
mkdir -p admin/chunks/assets admin/fonts
cp "$T/package/dist/sveltia-cms.js" admin/
cp "$T/package/LICENSE.txt" admin/sveltia-cms.LICENSE.txt
cp "$T"/package/dist/chunks/*.js admin/chunks/
find "$T/package/dist/chunks/assets" -type f ! -name '*.map' -exec cp {} admin/chunks/assets/ \;
for file in admin/locales/*.json; do cp "$T/package/locales/${file##*/}" "$file"; done

python3 - <<'FONTS'
import re, urllib.request

def get(url):
    req = urllib.request.Request(url, headers={'User-Agent': 'curl/8'})
    return urllib.request.urlopen(req).read()

path = 'admin/sveltia-cms.js'
js = open(path, encoding='utf-8', newline='').read()
urls = sorted(set(re.findall(r'https://cdn\.jsdelivr\.net/fontsource/fonts/[^)"\'` ]+\.woff2', js)))
assert len(urls) == 4, urls  # a new or missing font needs a look by hand
for url in urls:
    family, variable, version, file = re.search(r'fonts/([a-z0-9-]+)(:vf)?@([0-9.]+)/(.+)$', url).groups()
    name = family
    if family == 'source-sans-3':
        name += '-italic' if 'italic' in file else '-normal'
    open(f'admin/fonts/{name}.woff2', 'wb').write(get(url))
    package = '@fontsource-variable' if variable else '@fontsource'
    # These two packages do not carry the licence text of the maker. See the font licences above.
    licence = get({
        'source-sans-3': 'https://raw.githubusercontent.com/adobe-fonts/source-sans/3.052R/LICENSE.md',
        'material-symbols-outlined': 'https://raw.githubusercontent.com/google/material-design-icons/10ecc14790612ca8fd164e3f4ffe9c16fc50d5b7/LICENSE',
    }.get(family, f'https://cdn.jsdelivr.net/npm/{package}/{family}@{version}/LICENSE'))
    open(f'admin/fonts/{family}.LICENSE.txt', 'wb').write(licence)
    js = js.replace(url, f'fonts/{name}.woff2')
    print(url, '->', name)
open(path, 'w', encoding='utf-8', newline='').write(js)
FONTS

(cd admin && find . -type f ! -name .DS_Store ! -path ./index.html ! -path ./config.yml ! -path ./locales.js ! -path ./form.js ! -name 'guest*' ! -path ./SHA256SUMS | sed 's|^\./||' | LC_ALL=C sort | xargs shasum -a 256 > SHA256SUMS)

sri=sha384-$(openssl dgst -sha384 -binary admin/sveltia-cms.js | openssl base64 -A)
V=$V SRI=$sri python3 - <<'PIN'
import base64, hashlib, os, re
# The version of Immutable.js that this CMS asks for. The policy of guest.html has the hash of the import map.
library, = re.findall(r'[,{]immutable:`\^([0-9.]+)`', open('admin/sveltia-cms.js', encoding='utf-8').read())
imports = '{"imports":{"https://unpkg.com/immutable@%s/dist/immutable.es.js":"./guest-entry.js"}}' % library
digest = base64.b64encode(hashlib.sha256(imports.encode()).digest()).decode()
for path, pattern, new in [
    *[(page, pattern, new) for page in ('admin/index.html', 'admin/guest.html') for pattern, new in [
        (r'integrity="[^"]*"', f'integrity="{os.environ["SRI"]}"'),
        (r'Sveltia CMS [0-9.]+,', f'Sveltia CMS {os.environ["V"]},'),
    ]],
    ('admin/guest.html', r'(?<=<script type="importmap">)[^<]*', imports),
    ('admin/guest.html', r"'sha256-[^']*'", f"'sha256-{digest}'"),
    ('admin/guest.yml', r'@sveltia/cms@[0-9.]+/schema', f'@sveltia/cms@{os.environ["V"]}/schema'),
    ('admin/locales.js', r'@sveltia/cms@[0-9.]+/locales', f'@sveltia/cms@{os.environ["V"]}/locales'),
    ('admin/config.yml', r'@sveltia/cms@[0-9.]+/schema', f'@sveltia/cms@{os.environ["V"]}/schema'),
]:
    text, count = re.subn(pattern, new, open(path).read())
    assert count == 1, (path, pattern)
    open(path, 'w').write(text)
PIN
echo "package integrity $got"
shasum -a 256 "$T/cms.tgz" "$T/package/dist/sveltia-cms.js" admin/sveltia-cms.js
UPDATE
```

**2. Headless check.** It opens the real page, then the form and the board on a
throwaway copy with the `test-repo` backend, in English, Arabic and German, at desktop
width and at 390 px.

```sh
bash -euo pipefail <<'CHECK'
T=$(mktemp -d)
cp -R admin brand "$T/"
python3 - "$T/admin/config.yml" <<'TESTCONFIG'
import sys
text = open(sys.argv[1]).read()
a, b = text.index('backend:'), text.index('# The look')
open(sys.argv[1], 'w').write(text[:a] + 'backend:\n  name: test-repo\n\n' + text[b:])
TESTCONFIG
python3 -m http.server 8801 --bind 127.0.0.1 --directory . >/dev/null 2>&1 & A=$!
python3 -m http.server 8802 --bind 127.0.0.1 --directory "$T" >/dev/null 2>&1 & B=$!
trap 'kill $A $B' EXIT
sleep 1
uvx --with playwright python - <<'BROWSER'
from playwright.sync_api import sync_playwright

with sync_playwright() as p:
    browser = p.chromium.launch(channel='chrome')
    # German stands for a language with no file in admin/locales/. The word is the In Review of the board.
    cases = [(locale, word, width) for width in (1280, 390)
             for locale, word in (('en-US', 'In Review'), ('ar-EG', 'قيد المراجعة'), ('de-DE', 'In Review'))]
    for locale, word, width in cases:
        page = browser.new_page(locale=locale, viewport={'width': width, 'height': 900})
        outside, blocked, errors = set(), set(), []
        page.on('request', lambda r: r.url.startswith('http') and '//127.0.0.1:' not in r.url and outside.add(r.url))
        page.on('console', lambda m: m.text.startswith('Connecting to') and blocked.add(m.text.split("'")[1]))
        page.on('pageerror', lambda e: errors.append(str(e)))

        page.goto('http://127.0.0.1:8801/admin/')
        page.get_by_role('button', name='GitHub').wait_for()
        page.wait_for_timeout(4000)

        page.goto('http://127.0.0.1:8802/admin/')
        page.get_by_role('button').first.click()
        page.wait_for_timeout(1500)
        page.goto('http://127.0.0.1:8802/admin/#/collections/things/new')
        page.locator('.field[data-key-path="collection"] input').fill('https://data.example.org/thing=123e4567-e89b-12d3-a456-426614174000/collection.json')
        page.wait_for_timeout(1500)
        fonts = page.evaluate("[...document.fonts].filter(f => f.status === 'error').map(f => f.family)")
        page.goto('http://127.0.0.1:8802/admin/#/workflow')
        page.get_by_text(word).first.wait_for()

        print(locale, width, 'lang and dir', page.evaluate('[document.documentElement.lang, document.documentElement.dir]'))
        print(locale, 'outside requests', sorted(outside))
        print(locale, 'blocked', sorted(blocked))
        print(locale, 'failed fonts', fonts, 'page errors', errors)
        page.close()
    browser.close()
BROWSER
CHECK
```

Pass means no outside request, no failed font, no page error and `rtl` for Arabic only. The
blocked list for 5.28.1 is the version check on `unpkg.com` and, on the real page,
`www.githubstatus.com`. German has no file here, so it shows English. A new entry there is
a new call to judge. The form fields and file format are not checked here, so
also follow the manual test above after a release.

**3. The form without an account.** Build with the switch, serve it, and go the way of a guest in English and in Arabic.
Save must open the Worker address in the same tab, and the line at the top must be visible.

```sh
FORM_GUEST=true node scripts/build.mjs --out /tmp/guest-site
python3 -m http.server 8803 --bind 127.0.0.1 --directory /tmp/guest-site
```

On `127.0.0.1` the CMS also shows a button for a local repository. It does not on the real host.

## Why a local copy

With the script from the CDN, a headless run of the form and board on the
`test-repo` backend contacted two extra providers.

| Host | What it served |
| --- | --- |
| `unpkg.com` | The script, its chunks, version checks, and the translation for a German browser |
| `cdn.jsdelivr.net` | Three fonts |

With the GitHub backend it also checks `www.githubstatus.com`. With jsDelivr
blocked the form still loads, but every icon shows as a word such as
`arrow_back` and parts of the screen are cut off. So the fonts are needed in
practice. The local copy removes both CDNs. What is left is the host of the
page, GitHub and the sign in Worker.

## Outside hosts

The `Content-Security-Policy` in `admin/index.html` is what enforces this list.
The browser blocks every other host, whatever the CMS tries.

Allowed, and needed.

| Host | When |
| --- | --- |
| Its own origin | The page, script, chunks, fonts and config |
| `api.github.com` | Reading and writing the repository and fork after sign in |
| `avatars.githubusercontent.com` | The picture of the signed in person |
| The sign in Worker, the origin of `base_url` | Renewing a sign in, a `POST` from the page to `<base_url>/auth` |
| The sign in Worker and `github.com` | The sign in popup, a separate window. It needs no entry in the policy |

The CMS tries these, or can, and they stay off.

| Host | What for | How it is off |
| --- | --- | --- |
| `unpkg.com` | Hourly check for a new version | Blocked. No setting found |
| `unpkg.com` | Translation of the screens for a browser not set to English | `locales.js` asks this site instead, see [Languages](#languages). Blocked too |
| `unpkg.com` | Emoji suggestions | `use_emoji_autocomplete: false` on the text fields |
| `unpkg.com` | Extra libraries for maps, PDF, images, code, dates and accents [17] | No field or option here uses them. Blocked |
| `unpkg.com` | Spare source if a local chunk fails to load [8] | Blocked |
| `www.githubstatus.com` | Banner during GitHub incidents | Blocked. No setting found |
| AI services | AI Assistant panel | `editor.assistant: false`. Blocked |
| Translation services | Translating entries | Only with several languages, not set up. Blocked |
| OpenStreetMap | Map field | No map field. Blocked |
| Stock photo and media services | Picking images | No image field and none configured. Blocked |

The console shows errors for the blocked calls. That is expected.

The origin of `base_url` in `admin/config.yml` must stand in `connect-src`. Change both together. A
test compares them.

## Limits and risks

- **What the token can reach.** `public_repo` can read and write the code of
  every public repository the person can write to, and also their commit
  statuses, projects, collaborators and deployments [16]. It is not limited to
  this registry. A maintainer's token can write to the organization's public
  repositories.
- **Profile access.** Sveltia also asks for `user`, which can read and change
  profile information and includes email and follow access [8][16].
- The token stays in the browser until sign out. Contributors can revoke it
  under GitHub Settings, Applications.
- The form checks only the shape of the values. It does not fetch the
  Collection. That is the job of the checks in the repository.
- The workflow scope is not asked for. If workflow files change here, an old
  fork may show merge conflicts until it is synced on GitHub [19].

## What was checked

| Check | Result |
| --- | --- |
| `admin/config.yml` and `admin/guest.yml` against the config schema in `@sveltia/cms` 5.28.1 | No errors |
| The URL, contact and notes patterns against good and bad samples | As expected |
| `admin/index.html` on a local server in a headless browser | Sign in screen shows. Every request went to the local server. The only console errors are the blocked calls |
| Same, with a German browser | English screen, no outside request |
| Same page and the form on the `test-repo` backend, 2026-12-27, in headless Chrome with an English and an `ar-EG` browser, at 1280 and 390 px | Arabic from right to left for `ar-EG`, with the file of this site. No outside request and no console error beside the blocked calls. Bad values show the messages. At 1280 px an entry saves in both |
| The Arabic texts of `config.yml` read by a native speaker, and the form in Safari, in Firefox and on a phone | **Not tested** |
| Form and Editorial Workflow board on a copy with the `test-repo` backend | Entry saves, board loads from the local chunks, no outside request |
| Form rules, same setup, before the move to a local copy | A bad URL and an email in notes are refused, an upper case UUID is saved lower case |
| Contact field on the local copy with the `test-repo` backend | A username with `@` in front is refused, `owner@example.org` is saved |
| The form without an account, 2026-12-27, headless Chrome at 1280 and 390 px in English and Arabic, and in German and dark mode at 1280 px, with a stand in for the Worker page | Bad values are refused. Save opens the address in the same tab with the values unchanged. Back shows them again. A made up sign in in the browser storage stays as it was. An address of another Thing is refused. With the event stopped by hand the message and its link work |
| The way of a guest in Firefox 162 at 1280 px, in English, Arabic and German | As in Chrome. Refused values and the message were not tried |
| A guest request with the real Worker page, 2026-12-27, from an Android phone in Chrome | It opened pull request 39 as the bot, and its checks started by themselves. `Entries` refused it, since the example has no data file. It was closed without merging |
| The merge of an entry of a guest, and the same way in Safari and with a screen reader | **Not tested** |
| `form.js` on the `test-repo` backend, 2026-12-27, headless Chrome at 1280 and 390 px in English and Arabic, with a made up username | The form shows the address, the contact and the notes. The file has only those. An address with no UUID, with upper case or with a character missing, and a Thing that is in the list do not save. Both entries of `things/` open and save, and so does a new one three times, with the same names. A changed UUID is refused |
| `form.js` with the GitHub backend and a stand in for the GitHub API in the same browser, in English at 1280 px, with write access and with a fork | The username is in the contact. Each save commits one file `things/<uuid>.yaml` to one branch. Send for Review gives one pull request |
| The same stand in, with write access, and a stand in for the sign in Worker | A sign in on the address of the form fills in the contact. A contact in a copied link, or of the person before, is replaced, and one typed by hand stays. In both languages and widths, a Thing in `index.json` with another address does not save, and the text for a form that did not load shows only without `form.js` |
| The form before `form.js`, 2026-12-27, the owner with a real GitHub sign in on the live page in a desktop browser | The draft was saved, and Send for Review opened pull request 42 from a branch `cms/things/<uuid>` of this repository, first as a draft and then ready for review. Its one file held only the collection, contact and notes. The checks started by themselves. `Entries` refused it, since the example has no data file. It was closed without merging |
| The form with `form.js` and a real sign in, the way through a fork, saving again after 8 hours, and the hosts used after sign in | **Not tested** |
| Sign in popup and renewal with a made up token, 2026-12-26, in Chrome, with the code of [10] on a local server in the place of the sign in Worker | The popup hands its message back. The `POST` to `/auth` passes the policy and shows the error of the stand in. Without the origin in `connect-src` the browser blocks it |
| Version 5.28.1 on Linux, 2026-12-31, headless Chrome, the `test-repo` backend with a made up username, in English at 1280 px and in Arabic and dark mode at 390 px, each beside 5.22.0 | The same results. The look is the same but for a button for a full screen preview. The bell and the Review panel need the GitHub backend, so they were not seen here. The form fills in the username, refuses a Thing that is in the list and saves a new one with its UUID as the name. The form without an account refuses a bad address, opens the Worker address with the values, and Back shows them again. The headless check above passes too |
| A sign out in one of two tabs of `admin/` with `guest.html` open in a third, version 5.28.1 on Linux, 2026-12-31, headless Chrome, the `test-repo` backend, in English and Arabic | Both tabs of `admin/` show the sign in. The form of the guest keeps the typed values, and Save opens the Worker address with them |
| Version 5.28.1 with a real GitHub sign in, in Safari, in Firefox and on macOS | **Not tested** |
| A renewal that GitHub accepts, and the sign in Worker with a real account | **Not tested** |

## Sources

1. https://sveltiacms.app/docs/workflows/open/contributing
2. https://sveltiacms.app/docs/workflows/open/reviewing
3. https://sveltiacms.app/docs/workflows/open
4. https://sveltiacms.app/docs/backends/github
5. https://github.com/sveltia/sveltia-cms-auth/blob/9b51c2d61a35fac2e432cda4414ea4d9159f06ea/README.md
6. https://github.blog/changelog/2026-12-04-require-expiring-user-tokens-for-new-github-apps-and-oauth-apps-ga-ga/
7. https://github.blog/changelog/2026-08-14-multiple-redirect-uris-and-token-refresh-for-oauth-apps/
8. Source inside the npm package `@sveltia/cms` 5.28.1 (`dist/sveltia-cms.js.map`), files `services/config/parser/backend.js`, `services/backends/git/github/index.js`, `services/backends/git/shared/auth.js`, `api.js`, `init.js` and `services/user/account.svelte.js`
9. https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/authorizing-oauth-apps
10. https://github.com/sveltia/sveltia-cms-auth/blob/9b51c2d61a35fac2e432cda4414ea4d9159f06ea/src/index.js
11. https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/managing-your-personal-access-tokens
12. https://sveltiacms.app/docs/additions
13. https://docs.github.com/en/organizations/managing-oauth-access-to-your-organizations-data/about-oauth-app-access-restrictions
14. https://sveltiacms.app/docs/workflows/open/setup
15. https://sveltiacms.app/docs/collections/entries/slugs
16. https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/scopes-for-oauth-apps
17. https://sveltiacms.app/docs/installation
18. https://docs.github.com/en/actions/how-tos/manage-workflow-runs/approve-runs-from-forks
19. https://sveltiacms.app/docs/workflows/open/syncing
