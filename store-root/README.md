# OpenSensor.Space network

Open data from sensors that people run themselves, for air quality, weather and more. A Thing is one sensor device. Its owner
keeps the files in an object store, and this page lists the Things of all owners.

- [Explore the Things on a map](https://browser.portolan-sdi.org/#/external/data.source.coop/walkthru-earth/opensensor-space/catalog.json)
  in the Portolan browser.
- [See the state of each Thing](https://registry.opensensor.space) on the page of the registry, in English and Egyptian Arabic.
- [Add your own sensor](#add-your-sensor) through GitHub, or without an account.

## Contents

The Things in the network today.

{{things}}

What else is in this place.

| Path | What it is |
| --- | --- |
| [catalog.json](https://data.source.coop/walkthru-earth/opensensor-space/catalog.json) | The same list for programs, a STAC and Portolan Catalog |
| [AGENTS.md](https://data.source.coop/walkthru-earth/opensensor-space/AGENTS.md) | The guide for AI agents |
| `dev/` | A separate folder for development, with a Catalog of its own |
| `_archive/` | Old data that is not in use any more, kept for history. It is not part of the network, and it has other licenses |

## Use the data

Nothing to sign up for. This runs in [DuckDB](https://duckdb.org). It lists every Thing with its state and its place.

```sql
SELECT t.title, t.status, t.mobility, t.grid_code, t.collection
FROM (SELECT unnest(things) AS t FROM read_json('https://registry.opensensor.space/index.json'));
```

Each Thing has a README.md beside its `collection.json`. It explains the columns, the units and when a value counts, and
the AGENTS.md there has a query for its files. These are low-cost sensors, so read a number as a good hint and not as an
official measurement.

## Add your sensor

1. Get a [board that OpenSensor supports](https://github.com/walkthru-earth/opensensor-space-firmware) and let it upload to your store. With no store,
   [ask for a place here](https://github.com/walkthru-earth/opensensor-registry/blob/main/docs/hosting.md).
2. Fill in the [form](https://registry.opensensor.space/admin/) with your GitHub account or without one, or
   [add the file by hand](https://github.com/walkthru-earth/opensensor-registry#add-a-thing).
3. A person looks at the pull request. When it is merged, your Thing shows up here and on the page of the registry.

To change or remove a Thing, see [how it works](https://github.com/walkthru-earth/opensensor-registry/blob/main/CONTRIBUTING.md#a-thing).

## License

The list itself, which is this page, AGENTS.md and catalog.json, is licensed CC-BY-4.0,
<https://creativecommons.org/licenses/by/4.0/>. **That license does not cover everything in this place.** The
`collection.json` of each Thing names the license of its data. The data in `_archive/` has licenses of its own, and those of
OpenAQ data differ for each provider, so look there before you use it.

## Provenance

The boards of the owners write the data. Source Cooperative hosts the files in this place, and Walkthru.Earth runs it.
This list is a copy of <https://registry.opensensor.space/catalog.json>, which is built from
[the entries on GitHub](https://github.com/walkthru-earth/opensensor-registry/tree/main/things).
Both are written in the same run, once a day and when an entry is merged.
The daily build of the OpenSensor registry writes this file.
