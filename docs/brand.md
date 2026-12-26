# The look

The network page and the form in `admin/` are one site and share the files in `brand/`.
`scripts/build.mjs` copies that folder to the site, and `brand/favicon.ico` to
`/favicon.ico` too, since browsers ask for that address on their own. The build and the
tests fail when a file differs from `brand/SHA256SUMS`.

The form in `intake/` is on another host and loads nothing from the site. So
`intake/public/` has a copy of the files it needs, unchanged, with `favicon.ico` at the top.
`intake/ready.mjs` lists them. The tests and `npm run deploy` stop when one is missing or
differs from `brand/`, or when `intake/public/` has any other file. After a change in
`brand/`, copy the file there too.

| File in `brand/` | Where it shows |
| --- | --- |
| `logo.png` | 320 px. The form, on the sign in page, in its header and as its tab icon |
| `logo.webp` | 128 px. The header of the network page and of the intake form |
| `favicon.png` | 48 px. The tab icon of the network page and of the intake form, and of the form in `admin/` until it has read its config |
| `favicon.ico` | 16 and 32 px. For pages with no icon of their own, such as `index.json` |
| `apple-touch-icon.png` | 180 px with square corners, a phone rounds them |
| `walkthru-earth.svg` | The mark of the maker, small, in the footer of the network page and of the intake form |
| `quicksand.woff2` | The font, Latin only, with its licence beside it |
| `README.md` | Says that the open licence of this repository does not cover the names and logos |

## Rules

- The logo of OpenSensor.Space is the peacock. Do not recolor, redraw or crop it. It
  stands on a light panel, so it reads in light and in dark mode.
- The mark of walkthru.earth is black or white, never colored.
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
| Orchid | `#E79ADD` | A Thing that is invalid or unreachable, and errors on the intake form |

## The form in admin

Sveltia CMS has the options `app_title`, `logo` and `theme`, and `admin/config.yml` uses
only those. `admin/index.html` loads the font. The script is not changed.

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
- **Quicksand.** Version 3.006 of the font, Fontsource 6.0.0, unchanged, from
  `https://cdn.jsdelivr.net/fontsource/fonts/quicksand:vf@6.0.0/latin-wght-normal.woff2`.
  The licence is SIL OFL 1.1, from
  `https://cdn.jsdelivr.net/npm/@fontsource-variable/quicksand@6.0.0/LICENSE`.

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
