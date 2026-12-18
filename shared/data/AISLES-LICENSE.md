# aisles.json — license and attribution

`aisles.json` (and its generated copies `core/src/domain/aisles.generated.ts` and
`ios/PankoKit/Sources/PankoKit/AisleData.generated.swift`) is a database derived from the
**Open Food Facts ingredients taxonomy**
(<https://github.com/openfoodfacts/openfoodfacts-server/blob/main/taxonomies/food/ingredients.txt>; the exact
revision is the `source` field of `aisles.json`).

Open Food Facts data is © Open Food Facts contributors and is made available under the
**Open Database License (ODbL) v1.0**: <https://opendatacommons.org/licenses/odbl/1-0/>.
Individual contents of the database are available under the Database Contents License:
<https://opendatacommons.org/licenses/dbcl/1-0/>. More information: <https://world.openfoodfacts.org/data>.

`aisles.json` is likewise made available under the ODbL v1.0. It was produced by
`shared/aisles/build_aisles.py`, which maps taxonomy nodes to shopping aisles, keeps the Spanish and English names,
filters out label noise and adds a small hand-curated list of overrides; see `shared/aisles/README.md`.
