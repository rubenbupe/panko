#!/usr/bin/env python3
"""Builds shared/data/aisles.json: the shopping-aisle dictionary used by web, iOS and Android.

Data comes from the Open Food Facts ingredients taxonomy (ODbL 1.0, see shared/data/AISLES-LICENSE.md).
Every taxonomy entry inherits the aisle of its nearest mapped ancestor (NODE_AISLES below); its names in each
language of LANGUAGES, normalized exactly like `words()` in core/src/domain/text.ts,
become that language's dictionary terms. Matching merges every language.
Noisy terms are dropped and the hand-curated overrides (vocabulary/<lang>.json) win over the taxonomy.

Usage (Python 3.9+, standard library only):
    python3 shared/aisles/build_aisles.py                 # downloads the pinned taxonomy revision
    python3 shared/aisles/build_aisles.py --ref main      # latest taxonomy (then update PINNED_REF)
    python3 shared/aisles/build_aisles.py --taxonomy /path/to/ingredients.txt
    python3 shared/aisles/build_aisles.py --explain "leche de coco"   # why a term got its aisle
    python3 shared/aisles/build_aisles.py --languages es,en          # only some languages

Outputs:
    shared/data/aisles.json                      canonical file (Android loads it from here at build time)
    core/src/domain/aisles.generated.ts          same data as a TS module for @panko/core (the web dev container
                                                 only mounts core/, and the tsconfigs don't enable JSON imports)
    ios/PankoKit/Sources/PankoKit/AisleData.generated.swift   same JSON as a Swift string (no SwiftPM resources)
Android packages shared/data/aisles.json directly as a Java resource (android/app/build.gradle.kts).
Each platform's tests check that its copy is identical to shared/data/aisles.json.
"""

from __future__ import annotations

import argparse
import collections
import json
import re
import subprocess
import sys
import unicodedata
import urllib.error
import urllib.request
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
OUT = REPO / "shared" / "data" / "aisles.json"
CORE_COPY = REPO / "core" / "src" / "domain" / "aisles.generated.ts"
SWIFT_COPY = REPO / "ios" / "PankoKit" / "Sources" / "PankoKit" / "AisleData.generated.swift"

# Taxonomy revision the committed data was built from (openfoodfacts/openfoodfacts-server).
PINNED_REF = "f9b25239d949a130b2dd6678c023251ea4fbed82"
SOURCE_PATH = "taxonomies/food/ingredients.txt"
RAW_URL = "https://raw.githubusercontent.com/openfoodfacts/openfoodfacts-server/{ref}/" + SOURCE_PATH

# Languages whose names become terms (--languages overrides it). Each one has a file in vocabulary/.
ALL_LANGUAGES = ("es", "en", "ca", "de", "eu", "fr", "gl", "it", "nl", "pt")
# Languages built together, sharing their filters and term votes: es and en were curated that way. Every other
# language is built on its own, so adding or tuning one never changes another language's terms.
JOINT_GROUPS = (("es", "en"),)
LANGUAGES: tuple[str, ...] = ALL_LANGUAGES  # the group being built (merged() reads it)
LEXICON_DIR = REPO / "shared" / "data" / "lexicon"
AISLES = ("produce", "meat", "dairy", "bakery", "pantry", "spices", "frozen", "drinks")
SKIP = None  # a subtree that yields no terms (additives, industrial by-products, ...)

# Taxonomy node → aisle. Each entry inherits the aisle of its NEAREST mapped ancestor (itself included);
# when two ancestors are equally near, the one listed first here wins. Specific nodes override their family
# (e.g. dried herbs → spices while fresh herbs stay in produce; pulses → pantry while green beans are produce).
NODE_AISLES: list[tuple[str, str | None]] = [
    # --- skipped families: ingredient-label noise, not things a person buys ---
    ("en:flavouring", SKIP),
    ("en:extract", SKIP),
    ("en:plant extracts", SKIP),
    ("en:protein", SKIP),
    ("en:ferment", SKIP),
    ("en:enzyme", SKIP),
    ("en:fiber", SKIP),
    ("en:preparation", SKIP),
    ("en:concentrate", SKIP),
    ("en:fruit concentrate", SKIP),
    ("en:vegetable concentrate", SKIP),
    ("en:fruit juice concentrate", SKIP),
    ("en:essential oil", SKIP),
    ("en:coating", SKIP),
    ("en:filling", SKIP),
    ("en:varietal", SKIP),
    ("en:maltodextrin", SKIP),
    ("en:oligofructose", SKIP),
    ("en:collagen", SKIP),
    ("en:wort", SKIP),
    ("en:fond", SKIP),
    ("en:animal derivatives", SKIP),
    ("en:fish derivatives", SKIP),
    ("en:egg derivatives", SKIP),
    ("en:milk solids", SKIP),
    ("en:milkfat", SKIP),
    ("en:caseinate", SKIP),
    ("en:whey", SKIP),
    ("en:blood", SKIP),
    ("en:fat", SKIP),
    ("en:poultry skin", SKIP),
    ("en:mechanically separated meat", SKIP),
    ("en:hydrolysed cereal", SKIP),
    ("en:cereal extrudate", SKIP),
    ("en:disaccharide", SKIP),
    ("en:monosaccharide", SKIP),
    ("en:modified starch", SKIP),
    ("en:sodium iodide", SKIP),
    ("en:potassium iodide", SKIP),
    ("en:microbial culture", SKIP),
    ("en:herbal tea", "pantry"),
    # --- produce ---
    ("en:vegetable", "produce"),
    ("en:fruit", "produce"),
    ("en:herb", "produce"),
    ("en:fresh herb", "produce"),
    ("en:mushroom", "produce"),
    ("en:plantain", "produce"),
    ("en:tofu", "produce"),
    # --- meat & fish ---
    ("en:meat", "meat"),
    ("en:poultry", "meat"),
    ("en:fish", "meat"),
    ("en:shellfish", "meat"),
    ("en:offal", "meat"),
    ("en:roe", "meat"),
    ("en:beef", "meat"),
    ("en:pork", "meat"),
    ("en:rabbit", "meat"),
    ("en:sheep", "meat"),
    ("en:goat", "meat"),
    ("en:game animal", "meat"),
    ("en:horse", "meat"),
    ("en:frog legs", "meat"),
    # --- dairy & eggs ---
    ("en:dairy", "dairy"),
    ("en:cheese", "dairy"),
    ("en:egg", "dairy"),
    ("en:margarine", "dairy"),
    # --- bakery ---
    ("en:bread", "bakery"),
    ("en:dough", "bakery"),
    ("en:pastry", "bakery"),
    ("en:puff pastry", "bakery"),
    # --- spices (nearer than their seed/herb/condiment families) ---
    ("en:spice", "spices"),
    ("en:salt", "spices"),
    ("en:pepper", "spices"),
    ("en:cumin", "spices"),
    ("en:black cumin", "spices"),
    ("en:aniseed", "spices"),
    ("en:coriander seed", "spices"),
    ("en:fennel seed", "spices"),
    ("en:celery seed", "spices"),
    ("en:dill seed", "spices"),
    ("en:fenugreek seed", "spices"),
    ("en:cardamom seed", "spices"),
    ("en:mustard seed", "spices"),
    ("en:oregano", "spices"),
    ("en:thyme", "spices"),
    ("en:rosemary", "spices"),
    ("en:marjoram", "spices"),
    ("en:summer savory", "spices"),
    ("en:aromatic leaf", "spices"),
    ("en:bay leaf", "spices"),
    ("en:vanilla", "spices"),
    ("en:herbs and spices", "spices"),
    ("en:sumac", "spices"),
    # --- pantry ---
    ("en:pasta", "pantry"),
    ("en:noodle", "pantry"),
    ("en:precooked pasta", "pantry"),
    ("en:cereal", "pantry"),
    ("en:flour", "pantry"),
    ("en:rice", "pantry"),
    ("en:starch", "pantry"),
    ("en:oil and fat", "pantry"),
    ("en:added sugar", "pantry"),
    ("en:sugar", "pantry"),
    ("en:honey", "pantry"),
    ("en:syrup", "pantry"),
    ("en:jam", "pantry"),
    ("en:chocolate", "pantry"),
    ("en:cocoa", "pantry"),
    ("en:coffee", "pantry"),
    ("en:tea", "pantry"),
    ("en:vinegar", "pantry"),
    ("en:condiment", "pantry"),
    ("en:sauce", "pantry"),
    ("en:mustard", "pantry"),
    ("en:broth", "pantry"),
    ("en:yeast", "pantry"),
    ("en:gelatin", "pantry"),
    ("en:biscuit", "pantry"),
    ("en:nut", "pantry"),
    ("en:seed", "pantry"),
    ("en:dried fruit", "pantry"),
    ("en:pulse", "pantry"),
    ("en:chickpea", "pantry"),
    ("en:lentils", "pantry"),
    ("en:soya", "pantry"),
    ("en:soya bean", "pantry"),
    ("en:algae", "pantry"),
    ("en:quinoa", "pantry"),
    ("en:capers", "pantry"),
    ("en:tamarind", "pantry"),
    ("en:konjac", "pantry"),
    ("en:olive", "pantry"),
    ("en:coconut milk", "pantry"),
    ("en:baking powder", "pantry"),
    ("en:purée", "pantry"),
    ("en:fruit purée", "pantry"),
    # --- drinks ---
    ("en:alcohol", "drinks"),
    ("en:juice", "drinks"),
    ("en:fruit juice", "drinks"),
    ("en:vegetable juice", "drinks"),
    ("en:water", "drinks"),
    ("en:cooking water", SKIP),
    ("en:ice water", SKIP),
]

# Per-language vocabulary: shared/aisles/vocabulary/<lang>.json (see README.md). Every word is already normalized like
# words() (lowercase, no accents). Keys:
#   overrides        aisle → hand-curated terms. They win over the taxonomy: everyday names the taxonomy lacks or
#                    files under an aisle that doesn't match how people shop.
#   forced           aisle → terms that decide the aisle whatever else the name says ("espinacas congeladas", "atún
#                    en lata"): when one matches, the longest forced term wins over every regular term.
#   stockWords       a taxonomy term containing these words is a stock or broth (some sit under poultry, fish...).
#   noiseWords       a term containing any of these words is dropped (label noise: industrial forms, origins...).
#   genericTerms     single-word terms too generic on their own (they would capture unrelated names).
#   dropTerms        taxonomy terms that are ordinary words in a recipe line ("must", "rose") or too odd to keep.
#   produceToSpices  produce terms with these words are spices (powder, ground...).
#   produceToPantry  produce terms with these words are no longer fresh produce (dried, canned, jam...).
#   edgeWords        {start, end}: a term can't start or end with these words ("de ...", "... of").
VOCABULARY_DIR = Path(__file__).resolve().parent / "vocabulary"
OVERRIDES: dict[str, dict[str, list[str]]] = {}
FORCED: dict[str, dict[str, list[str]]] = {}
STOCK_WORDS: dict[str, set[str]] = {}
NOISE_WORDS: dict[str, set[str]] = {}
GENERIC_TERMS: dict[str, set[str]] = {}
DROP_TERMS: dict[str, set[str]] = {}
PRODUCE_TO_SPICES: dict[str, set[str]] = {}
PRODUCE_TO_PANTRY: dict[str, set[str]] = {}
EDGE_WORDS: dict[str, dict[str, set[str]]] = {}


def load_vocabulary():
    for path in sorted(VOCABULARY_DIR.glob("*.json")):
        lang, v = path.stem, json.loads(path.read_text(encoding="utf-8"))
        OVERRIDES[lang], FORCED[lang] = v["overrides"], v.get("forced", {})
        STOCK_WORDS[lang], NOISE_WORDS[lang] = set(v["stockWords"]), set(v["noiseWords"])
        GENERIC_TERMS[lang], DROP_TERMS[lang] = set(v["genericTerms"]), set(v.get("dropTerms", []))
        PRODUCE_TO_SPICES[lang], PRODUCE_TO_PANTRY[lang] = set(v["produceToSpices"]), set(v["produceToPantry"])
        EDGE_WORDS[lang] = {"start": set(v["edgeWords"]["start"]), "end": set(v["edgeWords"]["end"])}


def merged(table: dict[str, set[str]]) -> set[str]:
    """Union of a per-language table over LANGUAGES (the filters apply to the names of every language)."""
    return set().union(*(table.get(lang, set()) for lang in LANGUAGES))


def fold_words(text: str) -> list[str]:
    """Same as words() in core/src/domain/text.ts: NFD, drop marks, lowercase, split on non letters/digits."""
    decomposed = unicodedata.normalize("NFD", text)
    stripped = "".join(ch for ch in decomposed if not unicodedata.category(ch).startswith("M")).lower()
    return [w for w in re.split(r"[^\w]|_", stripped) if w]


def norm_id(ref: str) -> str:
    lang, _, name = ref.strip().partition(":")
    return lang.strip().lower() + ":" + " ".join(name.strip().lower().split())


def parse_taxonomy(text: str):
    """Entries as dicts: id, parents (ids), names {lang: [synonyms]}."""
    entries, current, parents = [], None, []

    def flush():
        nonlocal current
        if current and current["names"]:
            entries.append(current)
        current = None

    for raw in text.splitlines():
        line = raw.strip()
        if not line:
            flush()
            parents = []
            continue
        if line.startswith("#"):
            continue
        if line.startswith("<"):
            parents.append(norm_id(line[1:]))
            continue
        m = re.match(r"^([a-z]{2,3}|xx):\s*(.*)$", line)
        if not m:
            continue  # properties (wikidata:en:, vegan:en: ...) and stopwords/synonyms headers
        lang, rest = m.groups()
        if current is None:
            current = {"id": None, "parents": list(parents), "names": {}}
        synonyms = [s.replace("\\,", ",").strip() for s in re.split(r"(?<!\\),", rest)]
        synonyms = [s for s in synonyms if s]
        if not synonyms:
            continue
        if current["id"] is None:
            current["id"] = norm_id(f"{lang}:{synonyms[0]}")
        current["names"].setdefault(lang, []).extend(synonyms)
    flush()
    return entries


def resolve_aisles(entries):
    """Entry id → (aisle or SKIP, mapped node id) via the nearest mapped ancestor; unmapped entries are absent."""
    alias = {}
    for e in entries:
        for lang, names in e["names"].items():
            for n in names:
                alias.setdefault(norm_id(f"{lang}:{n}"), e["id"])
    for e in entries:
        alias[e["id"]] = e["id"]
    by_id = {e["id"]: e for e in entries}
    priority = {node: i for i, (node, _) in enumerate(NODE_AISLES)}
    aisle_of = dict(NODE_AISLES)
    missing = [n for n in aisle_of if n not in alias]
    if missing:
        print("warning: mapped nodes not in the taxonomy: " + ", ".join(missing), file=sys.stderr)

    result = {}
    for e in entries:
        frontier, seen = [e["id"]], {e["id"]}
        while frontier:
            hits = [n for n in frontier if n in aisle_of]
            if hits:
                best = min(hits, key=lambda n: priority[n])
                result[e["id"]] = (aisle_of[best], best)
                break
            nxt = []
            for n in frontier:
                node = by_id.get(n)
                for p in node["parents"] if node else []:
                    p = alias.get(p, p)
                    if p not in seen:
                        seen.add(p)
                        nxt.append(p)
            frontier = nxt
    return result


def term_ok(words: list[str]) -> bool:
    if not words or len(words) > 4:
        return False
    if any(not w.isalnum() for w in words):  # Unicode letters/digits, like words()
        return False
    if any(w.isdigit() or re.fullmatch(r"e\d+[a-z]?", w) for w in words):
        return False
    if any(w in merged(NOISE_WORDS) for w in words):
        return False
    if " ".join(words) in merged(DROP_TERMS):
        return False
    if len(words) == 1 and (len(words[0]) < 3 or words[0] in merged(GENERIC_TERMS)):
        return False
    starts = merged({lang: edges["start"] for lang, edges in EDGE_WORDS.items()})
    ends = merged({lang: edges["end"] for lang, edges in EDGE_WORDS.items()})
    if words[0] in starts or words[-1] in ends:
        return False
    return True


def plural_suffixes() -> list[str]:
    """Plural suffixes of the lexicons (shared/data/lexicon/<lang>.json), the same ones aisle matching accepts."""
    out: list[str] = []
    for lang in LANGUAGES:
        path = LEXICON_DIR / f"{lang}.json"
        if path.exists():
            for suffix in json.loads(path.read_text(encoding="utf-8"))["pluralSuffixes"]:
                if suffix not in out:
                    out.append(suffix)
    return out


def groups(languages: tuple[str, ...]) -> list[tuple[str, ...]]:
    out = [tuple(l for l in g if l in languages) for g in JOINT_GROUPS]
    joint = {l for g in JOINT_GROUPS for l in g}
    return [g for g in out if g] + [(l,) for l in languages if l not in joint]


def build(taxonomy_text: str, ref: str, languages: tuple[str, ...]):
    global LANGUAGES
    entries = parse_taxonomy(taxonomy_text)
    resolved = resolve_aisles(entries)
    aisles, forced, conflicts = {}, {}, []
    for group in groups(languages):
        LANGUAGES = group
        a, f, c = build_group(entries, resolved)
        aisles.update(a)
        forced.update(f)
        conflicts += c
    LANGUAGES = languages
    data = {
        "source": RAW_URL.format(ref=ref),
        "license": "ODbL-1.0 (Open Food Facts); see AISLES-LICENSE.md",
        "languages": list(languages),
        "aisles": {lang: aisles[lang] for lang in languages},
        "forced": {lang: forced[lang] for lang in languages},
    }
    return data, resolved, entries, conflicts


def build_group(entries, resolved):
    """Terms of the languages in LANGUAGES, built together: (aisles, forced, conflicts) keyed by language."""
    candidates = collections.defaultdict(lambda: collections.defaultdict(set))  # term → aisle → node ids
    term_langs = collections.defaultdict(set)  # term → languages whose names produced it
    stock_words, to_spices, to_pantry = merged(STOCK_WORDS), merged(PRODUCE_TO_SPICES), merged(PRODUCE_TO_PANTRY)
    for e in entries:
        aisle, node = resolved.get(e["id"], (SKIP, None))
        if aisle is SKIP:
            continue
        # Markers count in the term itself or in the entry's main English name ("pickled gherkin" → "pepinillos").
        main = set(fold_words((e["names"].get("en") or [""])[0]))
        for lang in LANGUAGES:
            for name in e["names"].get(lang, []):
                ws = fold_words(name)
                if not term_ok(ws):
                    continue
                markers = set(ws) | main
                a = aisle
                if stock_words & set(ws):
                    a = "pantry"
                elif a == "produce" and to_spices & markers:
                    a = "spices"
                elif a == "produce" and to_pantry & markers:
                    a = "pantry"
                candidates[" ".join(ws)][a].add(e["id"])
                term_langs[" ".join(ws)].add(lang)

    terms, conflicts = {}, []
    for term, by_aisle in candidates.items():
        if len(by_aisle) == 1:
            terms[term] = next(iter(by_aisle))
        else:
            # Several aisles claim the term: the aisle backed by more entries wins; a tie drops the term
            # (unless an override decides it below).
            ranked = sorted(by_aisle.items(), key=lambda kv: (-len(kv[1]), AISLES.index(kv[0])))
            if len(ranked[0][1]) > len(ranked[1][1]):
                terms[term] = ranked[0][0]
            conflicts.append((term, {a: sorted(ids)[:3] for a, ids in by_aisle.items()}))
    suffixes = plural_suffixes()
    for lang in LANGUAGES:
        for aisle, words_list in OVERRIDES.get(lang, {}).items():
            for term in words_list:
                ws = fold_words(term)
                assert " ".join(ws) == term, f"override not normalized: {term!r}"
                terms[term] = aisle
                term_langs[term].add(lang)
                # plural spellings from the taxonomy follow the override ("pepinillo" → "pepinillos")
                for plural in (term + suffix for suffix in suffixes):
                    if plural in terms:
                        terms[plural] = aisle
    forced, forced_langs = {}, collections.defaultdict(set)
    for lang in LANGUAGES:
        for aisle, words_list in FORCED.get(lang, {}).items():
            for term in words_list:
                assert " ".join(fold_words(term)) == term, f"forced term not normalized: {term!r}"
                forced[term] = aisle
                forced_langs[term].add(lang)
                terms.pop(term, None)

    aisles = {
        lang: {a: sorted(t for t, ta in terms.items() if ta == a and lang in term_langs[t]) for a in AISLES}
        for lang in LANGUAGES
    }
    forced_out = {
        lang: {
            a: sorted(t for t, ta in forced.items() if ta == a and lang in forced_langs[t])
            for a in AISLES
            if any(ta == a and lang in forced_langs[t] for t, ta in forced.items())
        }
        for lang in LANGUAGES
    }
    return aisles, forced_out, conflicts


def dump(data) -> str:
    # One language + aisle per line keeps diffs readable while staying compact.
    lines = ["{"]
    lines.append(f'  "source": {json.dumps(data["source"])},')
    lines.append(f'  "license": {json.dumps(data["license"])},')
    lines.append(f'  "languages": {json.dumps(data["languages"])},')
    for key in ("aisles", "forced"):
        lines.append(f'  "{key}": {{')
        langs = list(data[key].items())
        for j, (lang, by_aisle) in enumerate(langs):
            lines.append(f"    {json.dumps(lang)}: {{")
            items = list(by_aisle.items())
            for i, (aisle, terms) in enumerate(items):
                comma = "," if i < len(items) - 1 else ""
                lines.append(f"      {json.dumps(aisle)}: {json.dumps(terms, ensure_ascii=False, separators=(',', ':'))}{comma}")
            lines.append("    }," if j < len(langs) - 1 else "    }")
        lines.append("  }," if key == "aisles" else "  }")
    lines.append("}")
    return "\n".join(lines) + "\n"


def main():
    global LANGUAGES
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--ref", default=PINNED_REF, help="openfoodfacts-server git ref (default: pinned commit)")
    ap.add_argument("--taxonomy", type=Path, help="local copy of taxonomies/food/ingredients.txt (skips the download)")
    ap.add_argument("--explain", nargs="*", default=[], help="show how these names were classified, without writing")
    ap.add_argument("--conflicts", action="store_true", help="list terms claimed by several aisles")
    ap.add_argument("--languages", default=",".join(ALL_LANGUAGES), help="comma-separated languages to extract (default: %(default)s)")
    args = ap.parse_args()
    load_vocabulary()
    LANGUAGES = tuple(lang.strip() for lang in args.languages.split(",") if lang.strip())
    for lang in LANGUAGES:
        if lang not in OVERRIDES or lang not in NOISE_WORDS:
            print(f"warning: no curated vocabulary for {lang!r} (OVERRIDES, NOISE_WORDS...): taxonomy names only", file=sys.stderr)

    if args.taxonomy:
        text = args.taxonomy.read_text(encoding="utf-8")
    else:
        url = RAW_URL.format(ref=args.ref)
        print(f"downloading {url}", file=sys.stderr)
        try:
            with urllib.request.urlopen(url, timeout=120) as r:
                text = r.read().decode("utf-8")
        except urllib.error.URLError as e:
            # python.org builds on macOS may lack CA certificates: fall back to curl.
            print(f"urllib failed ({e.reason}); retrying with curl", file=sys.stderr)
            text = subprocess.run(["curl", "-fsSL", url], check=True, capture_output=True).stdout.decode("utf-8")
    data, resolved, entries, conflicts = build(text, args.ref, LANGUAGES)

    if args.conflicts:
        for term, by_aisle in sorted(conflicts):
            print(term, by_aisle)
    if args.explain:
        lookup = {t: a for by_aisle in data["aisles"].values() for a, ts in by_aisle.items() for t in ts}
        for name in args.explain:
            term = " ".join(fold_words(name))
            owners = [e["id"] for e in entries if any(" ".join(fold_words(n)) == term for l in LANGUAGES for n in e["names"].get(l, []))]
            print(f"{name!r} → {lookup.get(term, '(not a term)')}; entries: " + ", ".join(f"{o} via {resolved.get(o)}" for o in owners))
        return

    out = dump(data)
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(out, encoding="utf-8")
    CORE_COPY.write_text(
        "// GENERATED by shared/aisles/build_aisles.py from shared/data/aisles.json. Do not edit.\n"
        "// Data derived from the Open Food Facts ingredients taxonomy (ODbL 1.0): see shared/data/AISLES-LICENSE.md.\n"
        "export interface AisleData {\n  source: string;\n  license: string;\n  languages: string[];\n"
        "  /** Language → aisle → terms. */\n  aisles: Record<string, Record<string, string[]>>;\n"
        "  /** Language → aisle → forced terms. */\n  forced: Record<string, Record<string, string[]>>;\n}\n\n"
        "export const AISLE_DATA: AisleData = " + out.rstrip("\n") + ";\n",
        encoding="utf-8",
    )
    assert '"#' not in out
    SWIFT_COPY.write_text(
        "// GENERATED by shared/aisles/build_aisles.py from shared/data/aisles.json. Do not edit.\n"
        "// Data derived from the Open Food Facts ingredients taxonomy (ODbL 1.0): see shared/data/AISLES-LICENSE.md.\n\n"
        "enum AisleData {\n    /// Contents of shared/data/aisles.json.\n    static let json = #\"\"\"\n" + out + "\"\"\"#\n}\n",
        encoding="utf-8",
    )
    counts = {lang: sum(len(t) for t in by_aisle.values()) for lang, by_aisle in data["aisles"].items()}
    unique = len({t for by_aisle in data["aisles"].values() for ts in by_aisle.values() for t in ts})
    print(f"wrote {OUT.relative_to(REPO)} ({len(out.encode())} bytes): {unique} distinct terms, per language {counts}", file=sys.stderr)


if __name__ == "__main__":
    main()
