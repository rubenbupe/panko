#!/usr/bin/env python3
"""Exports the iOS string catalogs to a flat JSON for translators and imports a translated one back (docs/I18N.md).

    python3 ios/tools/xcstrings_io.py export > strings.json          # every catalog: source (es), en and comment
    python3 ios/tools/xcstrings_io.py import fr fr.json               # writes the fr translations into the catalogs

Export shape (one object per catalog, relative to ios/):
    {"Shared/Localizable.xcstrings": {"<key>": {"es": "...", "en": "...", "comment": "...", "kind": "text"}, ...}}
    kind "plural": es/en are {"one": "...", "other": "..."}; kind "stringSet": es/en are lists of phrases.

Import shape: the same keys with only the translation as value:
    {"Shared/Localizable.xcstrings": {"<key>": "texto" | {"one": "...", "other": "..."} | ["frase", ...]}}
Every value is stored with state "translated". Keys not in the catalog are reported and skipped; catalogs keep their
key order and Xcode's formatting (2-space JSON, " : " separators).
"""
import json
import sys
from pathlib import Path

IOS = Path(__file__).resolve().parent.parent


def catalogs():
    return sorted(p for p in IOS.rglob("*.xcstrings") if p.relative_to(IOS).parts[0] != "build" and ".build" not in p.parts)


def read(path):
    return json.loads(path.read_text("utf-8"))


def write(path, data, original):
    # keep the file's own style: Xcode writes `"key" : value`; some catalogs were written with `"key": value`
    sep = " : " if '" : ' in original else ": "
    text = json.dumps(data, ensure_ascii=False, indent=2, separators=(",", sep))
    path.write_text(text + ("\n" if original.endswith("\n") else ""), "utf-8")


def value_of(loc):
    if loc is None:
        return None
    if "stringUnit" in loc:
        return loc["stringUnit"].get("value", "")
    if "stringSet" in loc:
        return list(loc["stringSet"].get("values", []))
    plural = loc.get("variations", {}).get("plural")
    if plural:
        return {k: v.get("stringUnit", {}).get("value", "") for k, v in plural.items()}
    return None


def export():
    out = {}
    for path in catalogs():
        data = read(path)
        source = data.get("sourceLanguage", "es")
        entries = {}
        for key, entry in data["strings"].items():
            if entry.get("shouldTranslate") is False:
                continue
            locs = entry.get("localizations", {})
            src = value_of(locs.get(source))
            if src is None:
                src = key
            kind = "plural" if isinstance(src, dict) else "stringSet" if isinstance(src, list) else "text"
            item = {"kind": kind, source: src, "en": value_of(locs.get("en"))}
            if entry.get("comment"):
                item["comment"] = entry["comment"]
            entries[key] = item
        out[str(path.relative_to(IOS))] = entries
    json.dump(out, sys.stdout, ensure_ascii=False, indent=1)
    print()


def localization(value):
    if isinstance(value, str):
        return {"stringUnit": {"state": "translated", "value": value}}
    if isinstance(value, list):
        return {"stringSet": {"state": "translated", "values": value}}
    return {"variations": {"plural": {k: {"stringUnit": {"state": "translated", "value": v}} for k, v in value.items()}}}


def import_(lang, file):
    translations = json.loads(Path(file).read_text("utf-8"))
    problems = 0
    for rel, values in translations.items():
        path = IOS / rel
        if not path.exists():
            print(f"skip: no catalog {rel}", file=sys.stderr)
            problems += 1
            continue
        original = path.read_text("utf-8")
        data = json.loads(original)
        for key, value in values.items():
            entry = data["strings"].get(key)
            if entry is None:
                print(f"skip: {rel}: unknown key {key!r}", file=sys.stderr)
                problems += 1
                continue
            locs = entry.setdefault("localizations", {})
            locs[lang] = localization(value)
            entry["localizations"] = dict(sorted(locs.items()))
        write(path, data, original)
        print(f"{rel}: {len(values)} {lang} strings", file=sys.stderr)
    return 1 if problems else 0


def main(argv):
    if argv[:1] == ["export"]:
        export()
        return 0
    if len(argv) == 3 and argv[0] == "import":
        return import_(argv[1], argv[2])
    print(__doc__, file=sys.stderr)
    return 2


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
