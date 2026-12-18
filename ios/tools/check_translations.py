#!/usr/bin/env python3
"""Fails when an iOS string catalog lacks a translation (docs/I18N.md).

Checks every *.xcstrings under ios/ (app, widgets, share extension, App Intents, InfoPlist) against the UI languages of
shared/data/languages.json:

- every key to translate has every language, in state "translated" (no "new", "needs_review", "stale");
- no key is stale (`extractionState: "stale"`: no longer in the code);
- the format specifiers (%@, %lld, %1$@…) of each translation match the source (Spanish) text;
- plural variations have the categories the language uses for counts (CLDR rules from shared/data/lexicon).

Usage: python3 ios/tools/check_translations.py [catalog ...]    (exit 1 and one line per problem on failure)
       python3 ios/tools/check_translations.py --write-filelist  (after adding a catalog or a language)
Run by: the "Check translations" build phase of the Panko target, PankoKitTests (TranslationCatalogTests) and
scripts/check-translations.sh.
"""
import functools
import json
import re
import sys
from pathlib import Path

IOS = Path(__file__).resolve().parent.parent
ROOT = IOS.parent
SHARED = ROOT / "shared" / "data"

FORMAT_RE = re.compile(r"%(?:(\d+)\$)?[-+ 0#']*\d*(?:\.\d+)?(?:hh|h|ll|l|q|z|t|j|L)?([@dDiuUxXoOfFeEgGcCsSpaA])")


def languages():
    data = json.loads((SHARED / "languages.json").read_text("utf-8"))
    return [entry["code"] for entry in data["ui"]], data["default"]


# ── CLDR plural rules (the lexicons' `pluralRules`, as every platform evaluates them) ──

@functools.lru_cache(maxsize=None)
def plural_rules(code):
    lang = code.split("-")[0]
    path = SHARED / "lexicon" / f"{lang}.json"
    if not path.exists():
        return {"one": "i = 1 and v = 0"}
    lexicon = json.loads(path.read_text("utf-8"))
    return lexicon.get("regionalPluralRules", {}).get(code, lexicon["pluralRules"])


def rule_matches(rule, ops):
    def relation(text):
        m = re.fullmatch(r"\s*([niftvwec])\s*(?:%\s*(\d+))?\s*(=|!=)\s*(.+?)\s*", text)
        if not m:
            raise ValueError(f"bad plural rule: {rule!r}")
        value = ops[m.group(1)]
        if m.group(2):
            value = value % int(m.group(2))
        hit = False
        for part in m.group(4).split(","):
            if ".." in part:
                lo, hi = (float(x) for x in part.split(".."))
                hit = hit or (value == int(value) and lo <= value <= hi)
            else:
                hit = hit or value == float(part)
        return hit if m.group(3) == "=" else not hit

    return any(all(relation(r) for r in conj.split(" and ")) for conj in rule.split(" or "))


@functools.lru_cache(maxsize=None)
def required_categories(code):
    """Categories the language uses for the integers 0…1000, plus `other`."""
    rules = plural_rules(code)
    out = {"other"}
    for n in range(1001):
        ops = {"n": n, "i": n, "f": 0, "t": 0, "v": 0, "w": 0, "e": 0, "c": 0}
        for category in ("zero", "one", "two", "few", "many"):
            if category in rules and rule_matches(rules[category], ops):
                out.add(category)
                break
    return out


# ── catalogs ──

def formats(text):
    """Format specifiers of a text, in argument order: [('@', 1), ('d', 2)…] (positional ones by their index)."""
    found = []
    implicit = 0
    for m in FORMAT_RE.finditer(text.replace("%%", "")):
        if m.group(1):
            index = int(m.group(1))
        else:
            implicit += 1
            index = implicit
        kind = m.group(2)
        kind = "d" if kind in "dDiuUxXoO" else ("f" if kind in "fFeEgGaA" else kind)
        found.append((index, kind))
    return sorted(found)


def units(localization):
    """Every (path, stringUnit) of a localization: plain, plural/device variations and substitutions."""
    out = []

    def walk(node, path):
        if "stringUnit" in node:
            out.append((path, node["stringUnit"]))
        if "stringSet" in node:
            out.append((path, {"state": node["stringSet"].get("state"), "value": " | ".join(node["stringSet"].get("values", []))}))
        for kind, variants in node.get("variations", {}).items():
            for key, sub in variants.items():
                walk(sub, f"{path}{kind}.{key}/")
        for name, sub in node.get("substitutions", {}).items():
            walk(sub, f"{path}%#@{name}@/")

    walk(localization, "")
    return out


def plural_blocks(localization):
    blocks = []

    def walk(node, path):
        for kind, variants in node.get("variations", {}).items():
            if kind == "plural":
                blocks.append((path, set(variants)))
            for key, sub in variants.items():
                walk(sub, f"{path}{kind}.{key}/")
        for name, sub in node.get("substitutions", {}).items():
            walk(sub, f"{path}%#@{name}@/")

    walk(localization, "")
    return blocks


def check(catalog_path, langs):
    issues = []
    data = json.loads(Path(catalog_path).read_text("utf-8"))
    source = data.get("sourceLanguage", "es")
    name = Path(catalog_path).relative_to(ROOT) if Path(catalog_path).resolve().is_relative_to(ROOT) else catalog_path
    for key, entry in data.get("strings", {}).items():
        if entry.get("shouldTranslate") is False:
            continue
        where = f"{name}: {key!r}"
        if entry.get("extractionState") == "stale":
            issues.append(f"{where}: stale (no longer in the code; delete it)")
            continue
        locs = entry.get("localizations", {})
        source_units = units(locs[source]) if source in locs else [("", {"value": key})]
        source_by_path = {path: formats(unit.get("value") or "") for path, unit in source_units}
        source_any = set().union(*source_by_path.values()) if source_by_path else set()
        for lang in langs:
            if lang == source:
                continue
            loc = locs.get(lang)
            if loc is None:
                issues.append(f"{where}: missing {lang}")
                continue
            lang_units = units(loc)
            if not lang_units:
                issues.append(f"{where}: {lang} has no text")
            for path, unit in lang_units:
                value = unit.get("value") or ""
                if unit.get("state") != "translated":
                    issues.append(f"{where}: {lang} {path}is {unit.get('state')!r}, not 'translated'")
                if not value.strip():
                    source_text = dict(source_units).get(path, {}).get("value", key) if path in source_by_path else key
                    if (source_text or "").strip():
                        issues.append(f"{where}: {lang} {path}is empty")
                    continue
                got = formats(value)
                if path in source_by_path and not path:
                    if got != source_by_path[path]:
                        issues.append(f"{where}: {lang} format {got} ≠ source {source_by_path[path]}")
                elif not set(got) <= source_any:
                    # a plural/device form may leave out the count («one» → "a recipe") but adds nothing new
                    issues.append(f"{where}: {lang} {path}format {got} not in source {sorted(source_any)}")
            required = required_categories(lang)
            for path, cats in plural_blocks(loc):
                missing = required - cats
                if missing:
                    issues.append(f"{where}: {lang} {path}plural lacks {sorted(missing)}")
    return issues


def catalogs():
    return sorted(p for p in IOS.rglob("*.xcstrings") if "build" not in p.relative_to(IOS).parts[:1] and ".build" not in p.parts)


# The Xcode build phase runs with user-script sandboxing: it may only read the files it declares. FILELIST lists them
# (catalogs, languages.json, the lexicons, this script); `--write-filelist` regenerates it and a normal run checks it
# is up to date.
FILELIST = IOS / "tools" / "check_translations.xcfilelist"


def filelist_entries():
    langs, _ = languages()
    files = list(catalogs()) + [SHARED / "languages.json", Path(__file__).resolve()]
    files += sorted({SHARED / "lexicon" / f"{code.split('-')[0]}.json" for code in langs} & set((SHARED / "lexicon").glob("*.json")))
    return ["$(SRCROOT)/" + "/".join(Path(__import__("os").path.relpath(f, IOS)).parts) for f in files]


def project_languages(langs):
    """knownRegions of the Xcode project and CFBundleLocalizations of every Info.plist list exactly the UI languages."""
    import plistlib
    out = []
    pbx = (IOS / "Panko.xcodeproj" / "project.pbxproj").read_text("utf-8")
    m = re.search(r"knownRegions = \((.*?)\);", pbx, re.S)
    regions = [r.strip().strip('"') for r in (m.group(1) if m else "").split(",") if r.strip()]
    if sorted(r for r in regions if r != "Base") != sorted(langs):
        out.append(f"Panko.xcodeproj knownRegions {regions} ≠ UI languages {langs}")
    for plist in sorted(IOS.glob("*-Info.plist")):
        listed = plistlib.loads(plist.read_bytes()).get("CFBundleLocalizations", [])
        if sorted(listed) != sorted(langs):
            out.append(f"{plist.name}: CFBundleLocalizations {listed} ≠ UI languages {langs}")
    return out


def main(argv):
    langs, _ = languages()
    issues = []
    if argv[:1] == ["--write-filelist"]:
        FILELIST.write_text("\n".join(filelist_entries()) + "\n", "utf-8")
        print(f"wrote {FILELIST.relative_to(ROOT)}")
        return 0
    if argv[:1] == ["--xcode"]:
        # only the declared files (no directory listing inside the sandbox)
        paths = [IOS / line.replace("$(SRCROOT)/", "") for line in FILELIST.read_text("utf-8").split() if line.endswith(".xcstrings")]
    else:
        paths = [Path(a) for a in argv] or catalogs()
        if not argv:
            current = FILELIST.read_text("utf-8").split() if FILELIST.exists() else []
            if current != filelist_entries():
                issues.append(f"{FILELIST.relative_to(ROOT)} is out of date: run python3 ios/tools/check_translations.py --write-filelist")
            issues += project_languages(langs)
    for p in paths:
        issues += check(p, langs)
    for line in issues:
        print(f"error: {line}")
    if issues:
        print(f"{len(issues)} translation problem(s) in {len(paths)} catalog(s)", file=sys.stderr)
        return 1
    print(f"translations OK: {len(paths)} catalog(s), languages {', '.join(langs)}")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
