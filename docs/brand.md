# The look

The network page and the form in `admin/` are one site and share the files in `brand/`.
`scripts/build.mjs` copies that folder to the site, and `brand/favicon.ico` to
`/favicon.ico` too, since browsers ask for that address on their own. The build and the
tests fail when a file differs from `brand/SHA256SUMS`.

The page for guests in `intake/` is on another host and loads nothing from the site. So
`intake/public/` has a copy of the files it needs, unchanged, with `favicon.ico` at the top.
`intake/ready.mjs` lists them. The tests and `npm run deploy` stop when one is missing or
differs from `brand/`, or when `intake/public/` has any other file, except the
[language files](languages.md). After a change in
`brand/`, copy the file there too. The page of [the desk](desk.md) has no copy in git. `desk/desk.mjs` takes the files from `brand/` and the style from
`intake/public/form.css` at each start.

| File in `brand/` | Where it shows |
| --- | --- |
| `logo.png` | 320 px. The form, on the sign in page, in its header and as its tab icon |
| `logo.webp` | 128 px. The header of the network page and of the page for guests |
| `favicon.png` | 48 px. The tab icon of the network page and of the page for guests, and of the form in `admin/` until it has read its config |
| `favicon.ico` | 16 and 32 px. For pages with no icon of their own, such as `index.json` |
| `apple-touch-icon.png` | 180 px with square corners, a phone rounds them |
| `walkthru-earth.svg` | The mark of the maker, small, in the footer of the network page and of the page for guests |
| `source-cooperative-light.svg`, `source-cooperative-dark.svg` | [hosting.md](hosting.md), for a light and a dark page. No page of the site names the store, so none shows it |
| `quicksand.woff2` | The font of the brand, Latin only, with its licence beside it |
| `cairo.woff2` | The font for Arabic, weights 200 to 1000, with its licence beside it. The network pages, the page for guests and the form in `admin/` use it |
| `README.md` | Says that the open licence of this repository does not cover the names and logos |

## Rules

- The logo of OpenSensor.Space is the peacock. Do not recolor, redraw or crop it. It
  stands on a light panel, so it reads in light and in dark mode.
- The mark of walkthru.earth is black or white, never colored.
- The logo of Source Cooperative belongs to Source Cooperative and is not under our license. Do not change it, and use it only to say who hosts the files.
- Use one color family. Text on a color is Ink, and text has a contrast of 4.5 to 1 or more.
- A status is always written as a word. Its color only helps.
- Write the name as OpenSensor.Space.

| Name | Color | Used for |
| --- | --- | --- |
| Main | `#9ADDE7` | Main button, and links and lines on dark |
| Shade | `#69CCDB` | Lines on light |
| Tint | `#CBEEF3` | Head of the table on light |
| Ink | `#102F48` | Text on light and on every color, head of the table on dark |
| Paper | `#F4FAFF` | Cards on light, text on dark |
| Night | `#121212` | Page on dark |
| Lime | `#DDE79A` | A Thing that is valid |
| Orchid | `#E79ADD` | A Thing that is invalid or unreachable, and errors on the page for guests |

## The form in admin

Sveltia CMS has the options `app_title`, `logo` and `theme`, and `admin/config.yml` uses
only those. `admin/index.html` loads the fonts. The script is not changed.

- `theme.colors.background` is not set. With it the main button on the sign in page turns
  black or white.
- `border_radius` is 16, half the height of a button, which makes it a pill. The same
  number goes to fields and dialogs.
- The CMS picks the text color of a button itself, which is black here and not Ink.

## Where the files come from

- **Peacock.** `public/mascots/peacock.webp` of
  `https://github.com/walkthru-earth/walkthru-earth.github.io` at commit
  `0807b62f80c26ef37326e2319a7d87245ba3a36e`, SHA-256
  `710489e40a298feb49ab23a3c1db72daddb1ece0b88c2f0fd154761cb5dbafc7`.
  The panel behind it goes from `#F4FAFF` to `#DFEEF9`, as in the mobile app.
- **Mark of walkthru.earth.** The 28 paths of `public/logo.svg` in the same repository at
  commit `1be98dcfe6c56f30dd062950e0d4026c4f0d9dc1`, unchanged. The text and the editor
  data of that file were left out.
- **Source Cooperative.** `logotype-light.svg` and `logotype-dark.svg` of <https://docs.source.coop/img/>, unchanged, read on 2026-12-28.
- **Quicksand.** Version 3.006 of the font, Fontsource 6.0.1, unchanged, from
  `https://cdn.jsdelivr.net/fontsource/fonts/quicksand:vf@6.0.1/latin-wght-normal.woff2`.
  The licence is SIL OFL 1.1, from
  `https://cdn.jsdelivr.net/npm/@fontsource-variable/quicksand@6.0.1/LICENSE`.

- **Cairo.** Fontsource 6.0.0, unchanged, `files/cairo-arabic-wght-normal.woff2` and `LICENSE`
  of the npm package `@fontsource-variable/cairo`. The archive is
  `https://registry.npmjs.org/@fontsource-variable/cairo/-/cairo-6.0.0.tgz` with the integrity
  `sha512-djTU1bB8xemupVyVKRxrdzp0YGd4jeCdPOD5hs2Syy1FpFxv/E4ZfzvUERL0rU2uMl4RacORouzmZzafhsKY9g==`,
  checked on 2026-12-27. The licence is SIL OFL 1.1.

## The font for Arabic

Latin text stays in Quicksand, also inside an Arabic sentence. So a page names Quicksand first and
Cairo second, and gives Cairo this `unicode-range`, which is the one of the package. A page
with no Arabic text then does not load the file. The network page in English has the name of the
Arabic one in Arabic, so it loads the file too. `scripts/lib/network.mjs` repeats the range, and a
test compares it with this one. Arabic letters are taller, so the headings of a page from right to
left have a line height of 1.5.

The form in `admin/` is the exception. The CMS takes one font name, so both files have the name
Quicksand there and Cairo stands first, see [cms.md](cms.md#languages).

```text
U+20, U+A0, U+60C-60D, U+615, U+61B, U+61F, U+621-63A, U+640-656, U+658, U+660-671, U+679,
U+67E, U+686, U+688, U+691, U+698, U+6A1, U+6A4, U+6A9, U+6AF, U+6BA, U+6BE, U+6C1-6C3, U+6CC,
U+6D2-6D4, U+6F0-6F9, U+FB51, U+FB57-FB59, U+FB67-FB69, U+FB6B-FB6D, U+FB7B-FB7D, U+FB89,
U+FB8B, U+FB8D, U+FB8F-FB91, U+FB93-FB95, U+FB9F, U+FBA7-FBA9, U+FBAB-FBAD, U+FBAF, U+FBB1-FBB9,
U+FBBD-FBBE, U+FBE8-FBE9, U+FBFD-FBFF, U+FC43-FC44, U+FC64-FC65, U+FC67-FC6B, U+FC6D-FC71,
U+FC73-FC77, U+FC79-FC7B, U+FC86-FC87, U+FC8A-FC8B, U+FC8D-FC8F, U+FC91-FC92, U+FC94, U+FC96,
U+FCFB-FCFE, U+FD05-FD08, U+FD0D-FD10, U+FD17-FD1A, U+FD21-FD24, U+FD29-FD2C, U+FD3E-FD3F,
U+FDF2, U+FE82, U+FE84, U+FE86, U+FE88, U+FE8A-FE8C, U+FE8E, U+FE90-FE92, U+FE94, U+FE96-FE98,
U+FE9A-FE9C, U+FE9E-FEA0, U+FEA2-FEA4, U+FEA6-FEA8, U+FEAA, U+FEAC, U+FEAE, U+FEB0, U+FEB2-FEB4,
U+FEB6-FEB8, U+FEBA-FEBC, U+FEBE-FEC0, U+FEC2-FEC4, U+FEC6-FEC8, U+FECA-FECC, U+FECE-FED0,
U+FED2-FED4, U+FED6-FED8, U+FEDA-FEDC, U+FEDE-FEE0, U+FEE2-FEE4, U+FEE6-FEE8, U+FEEA-FEEC,
U+FEEE, U+FEF0, U+FEF2-FEFC
```

The range has the space, the Arabic comma and question mark and the Arabic letters. It has no digits 0 to 9.
Those come from Quicksand.

## Make the icons again

Save this as `icons.py` outside the repository and run it with
`uv run --no-project --with pillow==13.0.0 python icons.py peacock.webp brand`.

```python
import sys
from PIL import Image, ImageDraw
bird = Image.open(sys.argv[1]).convert('RGBA')
bird = bird.crop(bird.getchannel('A').point(lambda a: a if a > 24 else 0).getbbox())  # only the empty edge goes
out = sys.argv[2]

def icon(size, share, round_=True):
    big = size * 4
    top, bottom = (0xF4, 0xFA, 0xFF), (0xDF, 0xEE, 0xF9)
    column = Image.new('RGB', (1, big))
    for y in range(big):
        column.putpixel((0, y), tuple(round(a + (b - a) * y / (big - 1)) for a, b in zip(top, bottom)))
    ground = column.resize((big, big)).convert('RGBA')
    scale = big * share / max(bird.size)
    small = bird.resize([round(side * scale) for side in bird.size], Image.LANCZOS)
    ground.alpha_composite(small, ((big - small.width) // 2, (big - small.height) // 2))
    if round_:
        mask = Image.new('L', (big, big), 0)
        ImageDraw.Draw(mask).rounded_rectangle((0, 0, big - 1, big - 1), big * 0.22, fill=255)
        ground.putalpha(mask)
    return ground.resize((size, size), Image.LANCZOS)

def palette(image):
    # 232 colors for the picture, and the last 24 for the smooth round corners, which show the ground only.
    alpha = image.getchannel('A')
    small = image.convert('RGB').quantize(232, Image.MEDIANCUT, dither=Image.FLOYDSTEINBERG)
    colors = (small.getpalette() + [0] * 768)[:696]
    clear = [255] * 232
    for ground in ((0xF4, 0xFA, 0xFF), (0xDF, 0xEE, 0xF9)):
        for step in range(12):
            colors += ground
            clear.append(round(step * 255 / 12))
    pixels, opacity = small.load(), alpha.load()
    for y in range(image.height):
        for x in range(image.width):
            step = round(opacity[x, y] * 12 / 255)
            if step < 12:
                pixels[x, y] = 232 + (12 if y > image.height / 2 else 0) + step
    small.putpalette(colors)
    if alpha.getextrema()[0] < 255:
        small.info['transparency'] = bytes(clear)
    return small

palette(icon(320, .88)).save(f'{out}/logo.png', optimize=True)
icon(128, .88).save(f'{out}/logo.webp', quality=82, method=6)
icon(48, .94).save(f'{out}/favicon.png', optimize=True)
icon(48, .94).save(f'{out}/favicon.ico', sizes=[(16, 16), (32, 32)])
palette(icon(180, .78, False)).save(f'{out}/apple-touch-icon.png', optimize=True)
```

Then write the hashes.

```sh
(cd brand && find . -type f ! -name .DS_Store ! -name SHA256SUMS | sed 's|^\./||' | LC_ALL=C sort | xargs shasum -a 256 > SHA256SUMS)
```
