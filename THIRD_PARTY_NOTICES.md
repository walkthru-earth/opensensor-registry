# Third party notices

The files in `schema/vendor/` are unchanged copies, fetched on 2026-12-25 from the
address their path names. `spec.json` has the SHA-256 of each. They keep their own
license.

| Folder | Project | License |
| --- | --- | --- |
| `schemas.stacspec.org` | [STAC specification](https://github.com/radiantearth/stac-spec) | [Apache-2.0](LICENSES/Apache-2.0.txt) |
| `stac-extensions.github.io` | [STAC extensions](https://github.com/stac-extensions) table, cf, classification, file and storage | [Apache-2.0](LICENSES/Apache-2.0.txt) |
| `schemas.portolan-sdi.org` | [Portolan specification](https://github.com/portolan-sdi/portolan-spec) and its [partition extension](https://github.com/portolan-sdi/stac-partition-extension) | [Apache-2.0](LICENSES/Apache-2.0.txt) |
| `geojson.org` | [GeoJSON schema](https://github.com/geojson/schema), Copyright (c) 2018 Tim Schaub | [MIT](LICENSES/MIT-geojson-schema.txt) |

The files in `admin/` below are copies of others too. `admin/SHA256SUMS` has the
SHA-256 of the script, its chunks, its translations and the fonts, and the tests and the build fail
when one differs. [docs/cms.md](docs/cms.md) has the hash of the original package.

| Files | Project | Source | License |
| --- | --- | --- | --- |
| `sveltia-cms.js`, `chunks/`, `locales/` | [Sveltia CMS](https://github.com/sveltia/sveltia-cms) 5.28.1, Copyright (c) 2026 Kohei Yoshino | <https://registry.npmjs.org/@sveltia/cms/-/cms-5.28.1.tgz> | [MIT](admin/sveltia-cms.LICENSE.txt) |
| `fonts/source-sans-3-*.woff2` | Source Sans 3, Copyright 2010-2022 Adobe, with Reserved Font Name 'Source', Fontsource 6.0.1, Latin | <https://cdn.jsdelivr.net/fontsource/fonts/source-sans-3:vf@6.0.1/latin-wght-normal.woff2> and `latin-wght-italic.woff2` there | [OFL-1.1](admin/fonts/source-sans-3.LICENSE.txt) |
| `fonts/noto-sans-mono.woff2` | Noto Sans Mono, Copyright 2022 The Noto Project Authors, Fontsource 6.0.1, Latin | <https://cdn.jsdelivr.net/fontsource/fonts/noto-sans-mono@6.0.1/latin-400-normal.woff2> | [OFL-1.1](admin/fonts/noto-sans-mono.LICENSE.txt) |
| `fonts/material-symbols-outlined.woff2` | Material Symbols Outlined, Copyright 2026 Google LLC, Fontsource 5.3.13, Latin | <https://cdn.jsdelivr.net/fontsource/fonts/material-symbols-outlined:vf@5.3.13/latin-wght-normal.woff2> | [Apache-2.0](admin/fonts/material-symbols-outlined.LICENSE.txt) |

`sveltia-cms.js` was changed in four font addresses only, which now point at
`fonts/`. The chunks, the translations and the fonts are unchanged.

The script and the chunks of Sveltia CMS hold other projects in minified form. These were
found in the files by name or by their own notice, with the version from the
[lock file](https://github.com/sveltia/sveltia-cms/blob/v5.28.1/pnpm-lock.yaml) of that
release.

| In | Project | License |
| --- | --- | --- |
| `sveltia-cms.js` | [DOMPurify](https://github.com/cure53/DOMPurify) 3.5.2, (c) Cure53 and other contributors | Apache-2.0 or MPL-2.0, used here under [Apache-2.0](LICENSES/Apache-2.0.txt) |
| `sveltia-cms.js`, `chunks/react-dom.js` | [React](https://github.com/facebook/react) 19.3.1, Copyright (c) Meta Platforms, Inc. and affiliates | [MIT](LICENSES/MIT-React.txt) |
| `chunks/math.js`, `chunks/assets/Temml-*.woff2` | [Temml](https://github.com/ronkok/Temml) 0.14.1, Copyright (c) 2020 Ron Kok | [MIT](LICENSES/MIT-Temml.txt) |
| `chunks/webp.js`, `chunks/assets/webp_enc*` | [jSquash webp](https://github.com/jamsinclair/jSquash) 1.5.0 | [Apache-2.0](LICENSES/Apache-2.0.txt) |
| `chunks/assets/webp_enc*.wasm` | [libwebp](https://github.com/webmproject/libwebp) at `d2e245ea`, Copyright (c) 2010, Google Inc. | [BSD-3-Clause](LICENSES/BSD-3-Clause-libwebp.txt) |

This list is not complete. The
[package.json](https://github.com/sveltia/sveltia-cms/blob/v5.28.1/package.json) of that
release names every direct dependency, among them Svelte, Lexical, Leaflet, Immutable,
marked and yaml.

The fonts in `brand/` are copies too, and `brand/SHA256SUMS` has their SHA-256. The same files are
in `intake/public/brand/`, with their licences.

| Files | Project | Source | License |
| --- | --- | --- | --- |
| `brand/quicksand.woff2` | Quicksand, Copyright 2019 The Quicksand Project Authors, with Reserved Font Name "Quicksand", Fontsource 6.0.1, Latin | <https://cdn.jsdelivr.net/fontsource/fonts/quicksand:vf@6.0.1/latin-wght-normal.woff2> | [OFL-1.1](brand/quicksand.LICENSE.txt) |
| `brand/cairo.woff2` | [Cairo](https://github.com/Gue3bara/Cairo), Copyright 2009 The Cairo Project Authors, Fontsource 6.0.0, Arabic | `files/cairo-arabic-wght-normal.woff2` in <https://registry.npmjs.org/@fontsource-variable/cairo/-/cairo-6.0.0.tgz> | [OFL-1.1](brand/cairo.LICENSE.txt) |
