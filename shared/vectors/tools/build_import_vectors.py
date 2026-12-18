#!/usr/bin/env python3
"""Generates the fixtures and vectors for the importers of other apps (docs/IMPORTERS.md §4–§9).

Python 3 standard library only (no pip). Usage, from the repo root:

    python3 shared/vectors/tools/build_import_vectors.py

Writes:
  shared/vectors/import-fixtures/**     SYNTHETIC input files (zip, gzip, json, html)
  shared/vectors/import-common.json     helper functions (durations, servings, dates, lines, ids, duplicates)
  shared/vectors/import-detect.json     detectFormat(fileName, bytes)
  shared/vectors/{paprika,mela,recipekeeper,schemaorg-archive,mealie}.json   normalized output per file

All content is made up: no data comes from real user exports. The expected outputs are
hand-written (this script does not compute them) except the fallback UUIDv5s, computed with `uuid.uuid5`.
The output is deterministic (fixed dates in the zips, `mtime=0` in gzip).
"""
from __future__ import annotations

import base64
import gzip
import io
import json
import os
import unicodedata
import uuid
import zipfile
from datetime import datetime, timezone

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))  # shared/vectors
FIX = os.path.join(ROOT, "import-fixtures")

NS_IMPORT = uuid.UUID("b3a0ab17-c776-49fb-8bb2-d7cb8ce56d52")

# ── 1×1 px images (valid; generated for this file, no personal metadata) ──
PNG_B64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGN4UCUHAAO2AXn8Xqz4AAAAAElFTkSuQmCC"
WEBP_B64 = "UklGRhoAAABXRUJQVlA4TA0AAAAvAAAAEAcQERGIiP4HAA=="
JPEG_B64 = (
    "/9j/4AAQSkZJRgABAQAASABIAAD/4QBMRXhpZgAATU0AKgAAAAgAAYdpAAQAAAABAAAAGgAAAAAAA6ABAAMAAAABAAEAAKACAAQAAAABAAAAAaADAAQA"
    "AAABAAAAAQAAAAD/7QA4UGhvdG9zaG9wIDMuMAA4QklNBAQAAAAAAAA4QklNBCUAAAAAABDUHYzZjwCyBOmACZjs+EJ+/8AAEQgAAQABAwEiAAIRAQMR"
    "Af/EAB8AAAEFAQEBAQEBAAAAAAAAAAABAgMEBQYHCAkKC//EALUQAAIBAwMCBAMFBQQEAAABfQECAwAEEQUSITFBBhNRYQcicRQygZGhCCNCscEVUtHw"
    "JDNicoIJChYXGBkaJSYnKCkqNDU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6g4SFhoeIiYqSk5SVlpeYmZqio6Slpqeoqaqys7S1"
    "tre4ubrCw8TFxsfIycrS09TV1tfY2drh4uPk5ebn6Onq8fLz9PX29/j5+v/EAB8BAAMBAQEBAQEBAQEAAAAAAAABAgMEBQYHCAkKC//EALURAAIBAgQE"
    "AwQHBQQEAAECdwABAgMRBAUhMQYSQVEHYXETIjKBCBRCkaGxwQkjM1LwFWJy0QoWJDThJfEXGBkaJicoKSo1Njc4OTpDREVGR0hJSlNUVVZXWFlaY2Rl"
    "ZmdoaWpzdHV2d3h5eoKDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uLj5OXm5+jp6vLz9PX29/j5+v/b"
    "AEMABAQEBAQEBgQEBgkGBgYJDAkJCQkMDwwMDAwMDxIPDw8PDw8SEhISEhISEhUVFRUVFRkZGRkZHBwcHBwcHBwcHP/bAEMBBAUFBwcHDAcHDB0UEBQd"
    "HR0dHR0dHR0dHR0dHR0dHR0dHR0dHR0dHR0dHR0dHR0dHR0dHR0dHR0dHR0dHR0dHf/dAAQAAf/aAAwDAQACEQMRAD8A3KKKK/AT90P/2Q=="
)
NOT_IMAGE_B64 = base64.b64encode(b"esto no es una imagen").decode()
PNG = base64.b64decode(PNG_B64)
WEBP = base64.b64decode(WEBP_B64)
JPEG = base64.b64decode(JPEG_B64)

ZIP_DATE = (2026, 1, 1, 0, 0, 0)


# ── utilities ──

def norm_title(s: str) -> str:
    """Same as normalizeTitle (core/src/domain/text.ts): NFD, letters/digits/spaces only, collapsed whitespace, lowercase."""
    kept = "".join(c for c in unicodedata.normalize("NFD", s) if unicodedata.category(c)[0] in "LN" or c.isspace())
    return " ".join(kept.split()).lower()


def fallback_id(fmt: str, title: str, url: str | None, occurrence: int = 0) -> str:
    name = f"{fmt}\n{norm_title(title)}\n{url or ''}"
    if occurrence > 0:
        name += f"\n{occurrence}"
    return str(uuid.uuid5(NS_IMPORT, name))


def native_id(fmt: str, native: str) -> str:
    return str(uuid.uuid5(NS_IMPORT, f"{fmt}\n{native}"))


def ms(iso: str) -> int:
    return int(datetime.fromisoformat(iso.replace("Z", "+00:00")).astimezone(timezone.utc).timestamp() * 1000)


def jbytes(obj) -> bytes:
    return json.dumps(obj, ensure_ascii=False, indent=1).encode("utf-8")


def write(rel: str, data: bytes) -> str:
    path = os.path.join(FIX, rel)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "wb") as f:
        f.write(data)
    return "import-fixtures/" + rel


def make_zip(entries: list[tuple[str, bytes]]) -> bytes:
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as z:
        for name, data in entries:
            info = zipfile.ZipInfo(name, date_time=ZIP_DATE)
            info.compress_type = zipfile.ZIP_STORED if name.endswith("/") else zipfile.ZIP_DEFLATED
            info.external_attr = (0o40755 << 16) | 0x10 if name.endswith("/") else 0o644 << 16
            z.writestr(info, data)
    return buf.getvalue()


def gz(data: bytes) -> bytes:
    return gzip.compress(data, mtime=0)


BLUE = "blue"


def tags(*names: str) -> list[dict]:
    return [{"name": n, "color": BLUE} for n in names]


def rec(**kw) -> dict:
    base = {
        "id": None, "title": "", "summary": "", "servings": 0, "prepMinutes": 0, "cookMinutes": 0,
        "sourceURL": None, "sourceName": None, "notes": "", "nutrition": "", "rating": 0, "isFavorite": False,
        "tags": [], "folders": [], "ingredientsText": "", "stepsText": "", "createdAt": None, "photoCount": 0,
    }
    for k in kw:
        assert k in base, k
    base.update(kw)
    assert base["id"], "id obligatorio"
    return base


def dump(name: str, obj) -> None:
    with open(os.path.join(ROOT, name), "w", encoding="utf-8") as f:
        json.dump(obj, f, ensure_ascii=False, indent=2)
        f.write("\n")


COMPARE = (
    "Cada caso: `file` (relativo a este fichero) → `expected` = { format, container, recipes: [ImportedRecipe], errors: "
    "[nombre de entrada] }. Los `recipes` se casan por `id` (el orden no se comprueba; el número sí) y cada receta se compara "
    "COMPLETA (todas las claves). `photoCount` = fotos con bytes de imagen válidos (firma JPEG/PNG/WebP/HEIC/GIF) que se "
    "guardarían, antes de recodificar. `createdAt` en ms epoch o null (= momento de la importación). `errors` lista las "
    "entradas que fallaron (orden no comprobado). docs/IMPORTERS.md §4."
)

# ════════════════════════════════════════ Paprika ════════════════════════════════════════

def build_paprika() -> dict:
    cases = []
    tortilla = {
        "uid": "5F0E8D7A-1B2C-4D3E-8F90-A1B2C3D4E5F6",
        "name": "Tortilla  de patatas",
        "description": "La clásica, jugosa.",
        "ingredients": "Para la tortilla:\n6 huevos\n1 kg patatas\n\n- 1/2 cebolla\nSal",
        "directions": "1. Pela y corta las patatas.\n\n2) Fríe a fuego lento.\nCuaja la tortilla.",
        "notes": "Mejor al día siguiente.\r\nCon pimientos también.\n",
        "nutritional_info": "Calorías: 250 kcal",
        "servings": "4 raciones",
        "prep_time": "15 mins",
        "cook_time": "1 hr 15 mins",
        "total_time": "1 hr 30 mins",
        "difficulty": "Fácil",
        "rating": 4,
        "categories": ["Cenas", "Huevos", "cenas"],
        "source": "Cocina Test",
        "source_url": "https://www.cocinatest.example/tortilla",
        "image_url": "https://www.cocinatest.example/t.jpg",
        "photo": "tortilla.jpg",
        "photo_hash": "0000",
        "photo_large": None,
        "photo_data": JPEG_B64,
        "photos": [
            {"name": "1", "filename": "p1.png", "hash": "1111", "data": PNG_B64},
            {"name": "2", "filename": "p2.jpg", "hash": "2222", "data": NOT_IMAGE_B64},
        ],
        "created": "2023-04-05 18:30:00",
        "on_favorites": True,
        "hash": "abcd",
    }
    gazpacho = {
        "name": "Gazpacho",
        "ingredients": "1 kg tomates\n1 pepino",
        "directions": "Tritura todo.\nEnfría 2 horas.",
        "servings": "Serves 4-6",
        "prep_time": "PT20M",
        "cook_time": "",
        "total_time": "2 h",
        "categories": [],
        "source": "gazpacho.example.org",
        "source_url": "",
        "rating": 0,
        "photo_data": None,
        "photos": [],
        "created": "2022-07-01 09:00:00",
    }
    f = write("paprika/export.paprikarecipes", make_zip([
        ("Tortilla de patatas.paprikarecipe", gz(jbytes(tortilla))),
        ("Gazpacho.paprikarecipe", gz(jbytes(gazpacho))),
        ("Roto.paprikarecipe", b"esto no es gzip"),
        ("__MACOSX/._Tortilla de patatas.paprikarecipe", b"\x00\x05\x16\x07"),
    ]))
    cases.append({
        "name": "zip_con_tres_recetas_y_basura",
        "file": f,
        "contents": {"Tortilla de patatas.paprikarecipe": tortilla, "Gazpacho.paprikarecipe": gazpacho,
                     "Roto.paprikarecipe": "(bytes que no son gzip)", "__MACOSX/._…": "(se ignora)"},
        "expected": {
            "format": "paprika", "container": "zip",
            "recipes": [
                rec(id="5f0e8d7a-1b2c-4d3e-8f90-a1b2c3d4e5f6", title="Tortilla de patatas", summary="La clásica, jugosa.",
                    servings=4, prepMinutes=15, cookMinutes=75,
                    sourceURL="https://www.cocinatest.example/tortilla", sourceName="Cocina Test",
                    notes="Mejor al día siguiente.\nCon pimientos también.", nutrition="Calorías: 250 kcal",
                    rating=4, isFavorite=True, tags=tags("Cenas", "Huevos"),
                    ingredientsText="Para la tortilla:\n6 huevos\n1 kg patatas\n1/2 cebolla\nSal",
                    stepsText="Pela y corta las patatas.\nFríe a fuego lento.\nCuaja la tortilla.",
                    createdAt=ms("2023-04-05T18:30:00Z"), photoCount=2),
                rec(id=fallback_id("paprika", "Gazpacho", None), title="Gazpacho", servings=4, prepMinutes=20,
                    cookMinutes=100, sourceName="gazpacho.example.org",
                    ingredientsText="1 kg tomates\n1 pepino", stepsText="Tritura todo.\nEnfría 2 horas.",
                    createdAt=ms("2022-07-01T09:00:00Z")),
            ],
            "errors": ["Roto.paprikarecipe"],
        },
    })
    banana = {
        "uid": "ABC123-paprika-legacy",
        "name": "Pan de plátano",
        "ingredients": "3 plátanos maduros\n250 g harina",
        "directions": "Mezcla.\nHornea 50 min a 180 °C.",
        "servings": "1 molde",
        "prep_time": "10 min",
        "cook_time": "50 min",
        "total_time": "",
        "categories": ["Postres"],
        "source": "",
        "source_url": "http://banana.example.com/pan",
        "rating": 5,
        "on_favorites": 1,
        "photo_data": WEBP_B64,
        "photos": [],
        "created": "2020-01-02 03:04:05",
    }
    f = write("paprika/single.paprikarecipe", gz(jbytes(banana)))
    cases.append({
        "name": "receta_suelta_uid_no_uuid",
        "file": f,
        "contents": banana,
        "expected": {
            "format": "paprika", "container": "file",
            "recipes": [
                rec(id=native_id("paprika", "ABC123-paprika-legacy"), title="Pan de plátano", servings=1,
                    prepMinutes=10, cookMinutes=50, sourceURL="http://banana.example.com/pan",
                    sourceName="banana.example.com", rating=5, isFavorite=True, tags=tags("Postres"),
                    ingredientsText="3 plátanos maduros\n250 g harina", stepsText="Mezcla.\nHornea 50 min a 180 °C.",
                    createdAt=ms("2020-01-02T03:04:05Z"), photoCount=1),
            ],
            "errors": [],
        },
    })
    return {"$comment": "Paprika 3 (.paprikarecipes / .paprikarecipe). " + COMPARE, "cases": cases}


# ════════════════════════════════════════ Mela ════════════════════════════════════════

def build_mela() -> dict:
    cases = []
    lentejas = {
        "id": "6B1D2E3F-4A5B-4C6D-8E7F-901234567890",
        "title": "Lentejas",
        "text": "Receta de la [abuela](https://abuela.example).",
        "images": [JPEG_B64, WEBP_B64],
        "categories": ["Cuchara", "Invierno"],
        "yield": "6",
        "prepTime": "10 min",
        "cookTime": "1 h",
        "totalTime": "1 h 10 min",
        "ingredients": "# Guiso\n300 g lentejas\n* 1 chorizo\n#Sofrito\n1 cebolla\n**2** dientes de ajo",
        "instructions": "# Preparación\n1. Pon las lentejas en remojo.\n2. Haz un **sofrito**.\n\n3. Cuece 1 hora.",
        "notes": "Se congelan bien.",
        "nutrition": "Calorías: 400",
        "link": "https://www.lentejas.example/receta",
        "favorite": True,
        "wantToCook": True,
        "date": 700000000,
    }
    curry = {
        "id": "www.webrecetas.example/pollo-al-curry",
        "title": "Pollo al curry",
        "text": "",
        "images": [],
        "categories": [],
        "yield": "Para 2 personas",
        "prepTime": "",
        "cookTime": "25 minutes",
        "totalTime": "",
        "ingredients": "500 g pollo\n1 cda curry",
        "instructions": "Dora el pollo.\nAñade el curry.",
        "notes": "",
        "nutrition": "",
        "link": "Libro de la abuela",
        "favorite": False,
        "wantToCook": False,
    }
    f = write("mela/export.melarecipes", make_zip([
        ("6B1D2E3F-4A5B-4C6D-8E7F-901234567890.melarecipe", jbytes(lentejas)),
        ("pollo-al-curry.melarecipe", jbytes(curry)),
    ]))
    cases.append({
        "name": "zip_dos_recetas",
        "file": f,
        "contents": {"6B1D2E3F-….melarecipe": lentejas, "pollo-al-curry.melarecipe": curry},
        "expected": {
            "format": "mela", "container": "zip",
            "recipes": [
                rec(id="6b1d2e3f-4a5b-4c6d-8e7f-901234567890", title="Lentejas", summary="Receta de la abuela.",
                    servings=6, prepMinutes=10, cookMinutes=60, sourceURL="https://www.lentejas.example/receta",
                    sourceName="lentejas.example", notes="Se congelan bien.", nutrition="Calorías: 400",
                    isFavorite=True, tags=tags("Cuchara", "Invierno", "Por probar"),
                    ingredientsText="# Guiso\n300 g lentejas\n1 chorizo\n# Sofrito\n1 cebolla\n2 dientes de ajo",
                    stepsText="# Preparación\nPon las lentejas en remojo.\nHaz un sofrito.\nCuece 1 hora.",
                    createdAt=(700000000 + 978307200) * 1000, photoCount=2),
                rec(id=native_id("mela", "www.webrecetas.example/pollo-al-curry"), title="Pollo al curry",
                    servings=2, cookMinutes=25, sourceName="Libro de la abuela",
                    ingredientsText="500 g pollo\n1 cda curry", stepsText="Dora el pollo.\nAñade el curry."),
            ],
            "errors": [],
        },
    })
    minima = {"id": "1F2E3D4C-5B6A-4978-8695-A4B3C2D1E0F9", "title": "Solo título"}
    f = write("mela/single.melarecipe", jbytes(minima))
    cases.append({
        "name": "suelta_campos_ausentes",
        "file": f,
        "contents": minima,
        "expected": {
            "format": "mela", "container": "file",
            "recipes": [rec(id="1f2e3d4c-5b6a-4978-8695-a4b3c2d1e0f9", title="Solo título")],
            "errors": [],
        },
    })
    return {"$comment": "Mela (.melarecipes / .melarecipe). " + COMPARE, "cases": cases}


# ════════════════════════════════════════ Recipe Keeper ════════════════════════════════════════

RK_A = "0c9a7f6e-2b1d-5e3c-9a8b-7f6e5d4c3b2a"
RK_B = "1d0b8a7f-3c2e-5f4d-8b9c-8a7f6e5d4c3b"

RK_HTML = f"""<!DOCTYPE html><html><head><meta charset=utf-8><style type=text/css>body{{font-family:sans-serif}}</style></head><body>
<div class=recipe-details><meta content={RK_A} itemprop=recipeId><meta content="" itemprop=recipeShareId><meta content=True itemprop=recipeIsFavourite><meta content=3 itemprop=recipeRating>
<table><tr><td><img src=images/{RK_A}_0.jpg class="recipe-photo"/></td><td style=vertical-align:top>
<h2 itemprop=name>Tarta de  limón</h2>
<div>Platos: <span itemprop=recipeCourse>Postre</span><meta content=Merienda itemprop=recipeCourse></div>
<div>Categorías: <span>Tartas</span><meta content=Tartas itemprop=recipeCategory></div>
<div>Colecciones: <span>Navidad</span><meta content=Navidad itemprop=recipeCollection></div>
<div>Fuente: <span itemprop=recipeSource>https://www.limones.example/tarta</span></div>
<div>Raciones: <span itemprop=recipeYield>Serves 6-8</span></div>
<div>Preparación: <span>30 min</span><meta content=PT30M itemprop=prepTime></div>
<div>Cocción: <span>1 hora </span><meta content=PT1H itemprop=cookTime></div>
</td></tr><tr><td style=vertical-align:top;width:250px><h3>Ingredientes</h3>
<div class=recipe-ingredients itemprop=recipeIngredients><p><b>Para la base</b></p><p>200 g galletas</p><p>80 g mantequilla</p><p></p><p><b><i>Para el relleno:</i></b></p><p>3 limones</p><p>1 1/2 tazas de azúcar</p><p></p></div>
</td><td style=vertical-align:top><h3>Instrucciones</h3>
<div itemprop=recipeDirections><p>1. Tritura las galletas.</p><p></p><p>2. Mezcla con la mantequilla &amp; hornea 10 min a 180&#176;C.</p><p></p><p><b>Relleno</b></p><p>3. Mezcla el resto.</p><p></p></div>
</td></tr></table>
<div class=recipe-notes itemprop=recipeNotes><p>Aguanta 3 días.</p><p></p><p>En nevera.</p></div>
<h3>Nutrición</h3><div>Por ración</div>
<div>Ración: 1 porción<meta content="1 porción" itemprop=recipeNutServingSize></div>
<div>Calorías: 450<meta content=450 itemprop=recipeNutCalories></div>
<div>Grasas: 20.5g<meta content=20.5 itemprop=recipeNutTotalFat></div>
<div>Sodio: 120mg<meta content=120 itemprop=recipeNutSodium></div>
<div>Proteínas: 6g<meta content=6 itemprop=recipeNutProtein></div>
<h3>Fotos</h3>
<div class=recipe-photos-div><img src=images/{RK_A}_0.jpg class=recipe-photos itemprop=photo0/></div>
<div class=recipe-photos-div><img src=images/{RK_A}_1.png class=recipe-photos itemprop=photo1/></div>
<hr/></div>
<div class=recipe-details><meta content={RK_B} itemprop=recipeId><meta content="" itemprop=recipeShareId><meta content=False itemprop=recipeIsFavourite><meta content=0 itemprop=recipeRating>
<table><tr><td></td><td style=vertical-align:top>
<h2 itemprop=name>Hummus</h2>
<div>Platos: <span></span></div>
<div>Categorías: <span></span></div>
<div>Colecciones: <span></span></div>
<div>Fuente: <span itemprop=recipeSource>Recipe Keeper</span></div>
<div>Raciones: <span itemprop=recipeYield>4</span></div>
<div>Preparación: <span>10 min</span><meta content=PT10M itemprop=prepTime></div>
<div>Cocción: <span></span><meta content=PT0S itemprop=cookTime></div>
</td></tr><tr><td><h3>Ingredientes</h3>
<div class=recipe-ingredients itemprop=recipeIngredients><p>400 g garbanzos cocidos</p><p></p></div>
</td><td><h3>Instrucciones</h3>
<div itemprop=recipeDirections><p>Tritura todo.</p><p></p></div>
</td></tr></table>
<div class=recipe-notes itemprop=recipeNotes></div>
<h3>Fotos</h3>
<div class=recipe-photos-div><img src=images/no-existe.jpg class=recipe-photos itemprop=photo0/></div>
<hr/></div>
</body></html>
"""


def build_recipekeeper() -> dict:
    cases = []
    f = write("recipekeeper/RecipeKeeper_20260101_120000.zip", make_zip([
        ("recipes.html", RK_HTML.encode("utf-8")),
        ("images/", b""),
        (f"images/{RK_A}_0.jpg", JPEG),
        (f"images/{RK_A}_1.png", PNG),
    ]))
    a = rec(id=RK_A, title="Tarta de limón", servings=6, prepMinutes=30, cookMinutes=60,
            sourceURL="https://www.limones.example/tarta", sourceName="limones.example",
            notes="Aguanta 3 días.\nEn nevera.",
            nutrition="Ración: 1 porción\nCalorías: 450\nGrasas: 20.5 g\nProteínas: 6 g\nSal: 120 mg",
            rating=3, isFavorite=True, tags=tags("Postre", "Merienda", "Tartas"), folders=["Navidad"],
            ingredientsText="# Para la base\n200 g galletas\n80 g mantequilla\n# Para el relleno\n3 limones\n1 1/2 tazas de azúcar",
            stepsText="Tritura las galletas.\nMezcla con la mantequilla & hornea 10 min a 180°C.\n# Relleno\nMezcla el resto.",
            photoCount=2)
    b = rec(id=RK_B, title="Hummus", servings=4, prepMinutes=10, sourceName="Recipe Keeper",
            ingredientsText="400 g garbanzos cocidos", stepsText="Tritura todo.")
    cases.append({
        "name": "zip_html_con_microdatos",
        "file": f,
        "contents": {"recipes.html": "(ver el fichero; HTML no estricto como el real: atributos sin comillas, <meta> sin cerrar)",
                     "images/": [f"{RK_A}_0.jpg", f"{RK_A}_1.png"]},
        "expected": {"format": "recipekeeper", "container": "zip", "recipes": [a, b], "errors": []},
    })
    # Wrapper folder (the user unzipped and re-zipped the folder).
    f = write("recipekeeper/wrapped.zip", make_zip([
        ("RecipeKeeper_20260101_120000/recipes.html", RK_HTML.encode("utf-8")),
        (f"RecipeKeeper_20260101_120000/images/{RK_A}_0.jpg", JPEG),
    ]))
    a2 = dict(a, photoCount=1)
    cases.append({
        "name": "zip_con_carpeta_envoltorio_y_foto_que_falta",
        "file": f,
        "expected": {"format": "recipekeeper", "container": "zip", "recipes": [a2, b], "errors": []},
    })
    # Loose recipes.html: no access to images/ → no photos.
    f = write("recipekeeper/recipes.html", RK_HTML.encode("utf-8"))
    cases.append({
        "name": "html_suelto_sin_fotos",
        "file": f,
        "expected": {"format": "recipekeeper", "container": "file", "recipes": [dict(a, photoCount=0), b], "errors": []},
    })
    return {"$comment": "Recipe Keeper (.zip con recipes.html + images/). " + COMPARE, "cases": cases}


# ════════════════════════════════════════ schema.org ════════════════════════════════════════

def build_schemaorg() -> dict:
    cases = []
    graph = {
        "@context": "https://schema.org",
        "@graph": [
            {"@type": "WebPage", "@id": "https://www.cremas.example/calabaza", "name": "Crema de calabaza | Cremas"},
            {
                "@type": "Recipe",
                "@id": "urn:uuid:3E4F5A6B-7C8D-4E9F-A0B1-C2D3E4F5A6B7",
                "name": "Crema de calabaza",
                "description": "<p>Suave &amp; cremosa</p>",
                "recipeYield": ["4", "4 raciones"],
                "prepTime": "PT15M",
                "cookTime": "PT30M",
                "totalTime": "PT45M",
                "recipeIngredient": ["1 kg calabaza", "1 puerro", "500 ml caldo"],
                "recipeInstructions": [
                    {"@type": "HowToSection", "name": "Sofrito",
                     "itemListElement": [{"@type": "HowToStep", "text": "Pocha el puerro."}]},
                    {"@type": "HowToSection", "name": "Crema:", "itemListElement": [
                        {"@type": "HowToStep", "text": "Añade la calabaza y el caldo."},
                        {"@type": "HowToStep", "name": "Tritura", "text": "Tritura y sirve."},
                    ]},
                ],
                "recipeCategory": "Cremas",
                "recipeCuisine": ["Española"],
                "keywords": "otoño, vegetariana, Cremas",
                "nutrition": {"@type": "NutritionInformation", "calories": "180 kcal", "proteinContent": "4 g"},
                "image": [{"@type": "ImageObject", "url": "https://img.cremas.example/c.jpg"}, "data:image/png;base64," + PNG_B64],
                "url": "https://www.cremas.example/calabaza",
                "author": {"@type": "Person", "name": "Autora Inventada"},
                "publisher": {"@type": "Organization", "name": "Cremas Example"},
                "dateCreated": "2024-10-01T08:00:00+02:00",
                "aggregateRating": {"@type": "AggregateRating", "ratingValue": 4.8, "ratingCount": 12},
            },
        ],
    }
    f = write("schemaorg/graph.json", jbytes(graph))
    cases.append({
        "name": "graph_howtosection_datauri",
        "file": f,
        "contents": graph,
        "expected": {
            "format": "schemaorg", "container": "file",
            "recipes": [rec(id="3e4f5a6b-7c8d-4e9f-a0b1-c2d3e4f5a6b7", title="Crema de calabaza", summary="Suave & cremosa",
                            servings=4, prepMinutes=15, cookMinutes=30, sourceURL="https://www.cremas.example/calabaza",
                            sourceName="Cremas Example", nutrition="Calorías: 180 kcal\nProteínas: 4 g",
                            tags=tags("Cremas", "Española", "otoño", "vegetariana"),
                            ingredientsText="1 kg calabaza\n1 puerro\n500 ml caldo",
                            stepsText="# Sofrito\nPocha el puerro.\n# Crema\nAñade la calabaza y el caldo.\nTritura y sirve.",
                            createdAt=ms("2024-10-01T06:00:00Z"), photoCount=1)],
            "errors": [],
        },
    })
    array = [
        {"@context": "https://schema.org", "@type": "Recipe", "name": "Bizcocho",
         "recipeIngredient": ["3 huevos", "<b>200 g</b> harina"],
         "recipeInstructions": "Paso 1: Mezcla.\nPaso 2: Hornea 40 min.",
         "recipeYield": 6, "prepTime": "1 h 15 min"},
        {"@context": "https://schema.org", "@type": "Person", "name": "No es receta"},
        {"@context": "https://schema.org", "@type": ["Recipe", "NewsArticle"], "name": "Pan rápido",
         "url": "https://pan.example/rapido", "image": "https://pan.example/p.jpg",
         "recipeIngredient": ["500 g harina"],
         "recipeInstructions": [{"@type": "HowToStep", "text": "Amasa."}, {"@type": "HowToStep", "text": "Hornea."}],
         "cookTime": "PT1H", "recipeYield": "1 pan"},
        {"@context": "https://schema.org", "@type": "Recipe", "name": ""},
    ]
    f = write("schemaorg/array.json", jbytes(array))
    cases.append({
        "name": "array_varias_recetas_imagen_url_y_receta_vacia",
        "file": f,
        "contents": array,
        "expected": {
            "format": "schemaorg", "container": "file",
            "recipes": [
                rec(id=fallback_id("schemaorg", "Bizcocho", None), title="Bizcocho", servings=6, prepMinutes=75,
                    ingredientsText="3 huevos\n200 g harina", stepsText="Mezcla.\nHornea 40 min."),
                rec(id=fallback_id("schemaorg", "Pan rápido", "https://pan.example/rapido"), title="Pan rápido",
                    servings=1, cookMinutes=60, sourceURL="https://pan.example/rapido", sourceName="pan.example",
                    ingredientsText="500 g harina", stepsText="Amasa.\nHornea."),
            ],
            "errors": ["array.json#2"],
        },
    })
    nextcloud = {
        "@context": "http://schema.org", "@type": "Recipe", "id": "17", "name": "Croquetas",
        "description": "", "url": "", "image": "https://cloud.example/apps/cookbook/17/image",
        "prepTime": "PT0H30M0S", "cookTime": "PT0H10M0S", "totalTime": None,
        "recipeCategory": "Tapas", "keywords": "fritos,tapas", "recipeYield": 12,
        "tool": [], "recipeIngredient": ["1 l leche", "100 g harina", "Jamón picado"],
        "recipeInstructions": ["Haz la bechamel.", "Forma y fríe."],
        "nutrition": {"@type": "NutritionInformation"},
        "dateCreated": "2025-02-03T10:00:00+0000", "dateModified": "2025-02-04T10:00:00+0000",
    }
    f = write("schemaorg/nextcloud-cookbook.zip", make_zip([
        ("Croquetas/", b""),
        ("Croquetas/recipe.json", jbytes(nextcloud)),
        ("Croquetas/full.jpg", JPEG),
        ("Croquetas/thumb.jpg", JPEG),
        ("Croquetas/thumb16.jpg", JPEG),
    ]))
    cases.append({
        "name": "zip_nextcloud_cookbook_full_jpg",
        "file": f,
        "contents": {"Croquetas/recipe.json": nextcloud, "Croquetas/full.jpg": "(JPEG)", "Croquetas/thumb*.jpg": "(se ignoran)"},
        "expected": {
            "format": "schemaorg", "container": "zip",
            "recipes": [rec(id=fallback_id("schemaorg", "Croquetas", None), title="Croquetas", servings=12,
                            prepMinutes=30, cookMinutes=10, tags=tags("Tapas", "fritos"),
                            ingredientsText="1 l leche\n100 g harina\nJamón picado",
                            stepsText="Haz la bechamel.\nForma y fríe.",
                            createdAt=ms("2025-02-03T10:00:00Z"), photoCount=1)],
            "errors": [],
        },
    })
    page = """<!doctype html><html><head><title>Galletas</title>
<script type="application/ld+json">{"@context":"https://schema.org","@type":"Recipe","name":"Galletas","recipeIngredient":["100 g mantequilla"],"recipeInstructions":"Mezcla y hornea.","url":"https://galletas.example/x"}</script>
</head><body><h1>Galletas</h1></body></html>
"""
    f = write("schemaorg/page.html", page.encode("utf-8"))
    cases.append({
        "name": "html_con_json_ld",
        "file": f,
        "expected": {
            "format": "schemaorg", "container": "file",
            "recipes": [rec(id=fallback_id("schemaorg", "Galletas", "https://galletas.example/x"), title="Galletas",
                            sourceURL="https://galletas.example/x", sourceName="galletas.example",
                            ingredientsText="100 g mantequilla", stepsText="Mezcla y hornea.")],
            "errors": [],
        },
    })
    return {"$comment": "schema.org genérico (.json / .html / .zip de .json). " + COMPARE, "cases": cases}


# ════════════════════════════════════════ Mealie ════════════════════════════════════════

M_POLLO = "8c1f2e3d-4b5a-4697-8a1b-2c3d4e5f6a7b"
M_ENSALADA = "2a3b4c5d-6e7f-4801-9a2b-3c4d5e6f7a8b"
M_PAELLA_HEX = "4d5e6f708192a3b4c5d6e7f8091a2b3c"
M_PAELLA = "4d5e6f70-8192-a3b4-c5d6-e7f8091a2b3c"
M_FLAN_HEX = "5e6f708192a3b4c5d6e7f8091a2b3c4d"
M_FLAN = "5e6f7081-92a3-b4c5-d6e7-f8091a2b3c4d"
M_TOSTADAS = "6f708192-a3b4-4c5d-8e7f-8091a2b3c4d5"
M_SOPA = "7a8b9c0d-1e2f-4a3b-8c4d-5e6f7a8b9c0d"
M_CAMEL = "9b8a7c6d-5e4f-4a3b-9c2d-1e0f9a8b7c6d"
GROUP = "00000000-0000-4000-8000-000000000001"
HOUSE = "00000000-0000-4000-8000-000000000002"
USER1 = "00000000-0000-4000-8000-0000000000a1"
USER2 = "00000000-0000-4000-8000-0000000000a2"


def build_mealie() -> dict:
    cases = []
    pollo = {
        "id": M_POLLO, "user_id": USER1, "household_id": HOUSE, "group_id": GROUP,
        "name": "Pollo asado", "slug": "pollo-asado", "image": "Xy12",
        "recipe_servings": 4.0, "recipe_yield_quantity": 0.0, "recipe_yield": "",
        "total_time": "1 hour 30 minutes", "prep_time": "15 minutes", "cook_time": None, "perform_time": "1 hour 15 minutes",
        "description": "Domingo en familia.",
        "recipe_category": [{"id": "c0000000-0000-4000-8000-000000000001", "name": "Principales", "slug": "principales"}],
        "tags": [{"id": "t0000000-0000-4000-8000-000000000001", "name": "Horno", "slug": "horno"},
                 {"id": "t0000000-0000-4000-8000-000000000002", "name": "principales", "slug": "principales"}],
        "tools": [{"id": "x0000000-0000-4000-8000-000000000001", "name": "Bandeja", "slug": "bandeja"}],
        "rating": 4.0, "org_url": "https://www.asados.example/pollo",
        "date_added": "2024-03-10", "date_updated": "2024-03-11T09:00:00", "created_at": "2024-03-10T12:34:56.789000",
        "updated_at": "2024-03-11T09:00:00", "last_made": None,
        "recipe_ingredient": [
            {"quantity": 1.5, "unit": {"id": "u1", "name": "kilogram", "abbreviation": "kg", "use_abbreviation": True,
                                       "plural_name": "kilograms", "plural_abbreviation": ""},
             "food": {"id": "f1", "name": "pollo", "plural_name": None}, "note": "en trozos",
             "display": "1 1/2 kg pollo en trozos", "title": "Principal", "original_text": "1.5 kg de pollo en trozos",
             "reference_id": "r0000000-0000-4000-8000-000000000001", "referenced_recipe": None},
            {"quantity": 2.0, "unit": {"id": "u2", "name": "cucharada", "abbreviation": "cda", "use_abbreviation": False,
                                       "plural_name": "cucharadas", "plural_abbreviation": "cdas"},
             "food": {"id": "f2", "name": "aceite de oliva", "plural_name": None}, "note": "", "display": "",
             "title": "", "original_text": None, "reference_id": "r2", "referenced_recipe": None},
            {"quantity": 3.0, "unit": None, "food": {"id": "f3", "name": "patata", "plural_name": "patatas"},
             "note": "", "display": "", "title": None, "original_text": None, "reference_id": "r3"},
            {"quantity": 0.25, "unit": {"id": "u3", "name": "cucharadita", "abbreviation": "", "use_abbreviation": True,
                                        "plural_name": "cucharaditas"},
             "food": {"id": "f4", "name": "pimienta"}, "note": "molida", "display": "", "title": None,
             "original_text": None, "reference_id": "r4"},
            {"quantity": 1.0, "unit": None, "food": None, "note": "Sal al gusto", "display": "Sal al gusto",
             "title": "Para servir", "original_text": "sal", "reference_id": "r5"},
            {"quantity": 0.0, "unit": None, "food": None, "note": "", "display": "", "title": None,
             "original_text": "Limón", "reference_id": "r6"},
        ],
        "recipe_instructions": [
            {"id": "i1", "title": "", "summary": "", "text": "Precalienta el horno a 200 °C.", "ingredient_references": []},
            {"id": "i2", "title": "Asado", "summary": "", "text": "Asa el pollo\ncon las patatas 75 minutos.",
             "ingredient_references": [{"reference_id": "r0000000-0000-4000-8000-000000000001"}]},
            {"id": "i3", "title": "", "summary": "", "text": "", "ingredient_references": []},
        ],
        "nutrition": {"calories": "450", "fat_content": "22", "protein_content": "38", "carbohydrate_content": None,
                      "fiber_content": None, "sodium_content": "800", "sugar_content": None, "cholesterol_content": None,
                      "saturated_fat_content": "6", "trans_fat_content": None, "unsaturated_fat_content": None},
        "settings": {"public": False, "show_nutrition": True, "show_assets": False, "landscape_view": False,
                     "disable_comments": True, "locked": False},
        "assets": [], "notes": [{"title": "Truco", "text": "Deja reposar 10 minutos."}, {"title": "", "text": "Sirve caliente."}],
        "extras": {}, "comments": [],
    }
    ensalada = {
        "id": M_ENSALADA, "user_id": USER1, "group_id": GROUP, "name": "Ensalada", "slug": "ensalada", "image": None,
        "recipe_yield": "2 raciones", "total_time": None, "prep_time": "10", "cook_time": None, "perform_time": None,
        "description": "", "recipe_category": [], "tags": [], "tools": [], "rating": None, "org_url": None,
        "date_added": "2023-06-01", "date_updated": None,
        "recipe_ingredient": [
            {"title": None, "note": "1 lechuga", "unit": None, "food": None, "disable_amount": True, "quantity": 1.0,
             "original_text": None, "reference_id": "e1"},
            {"title": None, "note": "2 tomates", "unit": None, "food": {"id": "f9", "name": "tomate"},
             "disable_amount": True, "quantity": 2.0, "original_text": None, "reference_id": "e2"},
        ],
        "recipe_instructions": [{"id": "e1", "title": "", "text": "Lava y corta.", "ingredient_references": []}],
        "nutrition": None, "settings": {"public": True, "disable_amount": True}, "assets": [], "notes": [],
        "extras": {}, "comments": [],
    }
    f = write("mealie/recipes-export.zip", make_zip([
        ("recipes/pollo-asado/pollo-asado.json", jbytes(pollo)),
        ("recipes/pollo-asado/images/original.webp", WEBP),
        ("recipes/pollo-asado/images/min-original.webp", WEBP),
        ("recipes/pollo-asado/images/tiny-original.webp", WEBP),
        ("recipes/ensalada/ensalada.json", jbytes(ensalada)),
    ]))
    cases.append({
        "name": "exportacion_de_recetas_v2_y_v1",
        "file": f,
        "contents": {"recipes/pollo-asado/pollo-asado.json": pollo, "recipes/ensalada/ensalada.json": ensalada,
                     "recipes/pollo-asado/images/": ["original.webp", "min-original.webp", "tiny-original.webp"]},
        "expected": {
            "format": "mealie", "container": "zip",
            "recipes": [
                rec(id=M_POLLO, title="Pollo asado", summary="Domingo en familia.", servings=4, prepMinutes=15,
                    cookMinutes=75, sourceURL="https://www.asados.example/pollo", sourceName="asados.example",
                    notes="Truco\nDeja reposar 10 minutos.\n\nSirve caliente.",
                    nutrition="Calorías: 450\nGrasas: 22\nGrasas saturadas: 6\nProteínas: 38\nSal: 800",
                    rating=4, tags=tags("Principales", "Horno"),
                    ingredientsText="# Principal\n1½ kg pollo, en trozos\n2 cucharadas aceite de oliva\n3 patatas\n"
                                    "¼ cucharadita pimienta, molida\n# Para servir\nSal al gusto\nLimón",
                    stepsText="Precalienta el horno a 200 °C.\n# Asado\nAsa el pollo con las patatas 75 minutos.",
                    createdAt=ms("2024-03-10T12:34:56.789Z"), photoCount=1),
                rec(id=M_ENSALADA, title="Ensalada", servings=2, prepMinutes=10,
                    ingredientsText="1 lechuga\n2 tomates", stepsText="Lava y corta.",
                    createdAt=ms("2023-06-01T00:00:00Z")),
            ],
            "errors": [],
        },
    })

    # ── Admin backup (v2: users_to_recipes; hex ids without hyphens as in SQLite) ──
    db = {
        "alembic_version": [{"version_num": "0000000000"}],
        "recipes": [
            {"id": M_PAELLA_HEX, "group_id": GROUP, "user_id": USER1, "name": "Paella", "slug": "paella",
             "description": "De marisco.", "image": "abcd", "org_url": None, "recipe_yield": "",
             "recipe_servings": 6.0, "recipe_yield_quantity": 0.0, "prep_time": "20 min", "cook_time": None,
             "perform_time": "40 min", "total_time": None, "rating": None, "date_added": "2025-05-05",
             "created_at": "2025-05-05T10:00:00", "update_at": "2025-05-06T10:00:00"},
            {"id": M_FLAN_HEX, "group_id": GROUP, "user_id": USER1, "name": "Flan", "slug": "flan",
             "description": None, "image": None, "org_url": "", "recipe_yield": "Serves 8",
             "recipe_servings": 0.0, "recipe_yield_quantity": 0.0, "prep_time": None, "cook_time": None,
             "perform_time": None, "total_time": "1 hora", "rating": 0, "date_added": "2025-06-01",
             "created_at": None},
        ],
        "ingredient_units": [
            {"id": "u-g", "name": "gramo", "abbreviation": "g", "use_abbreviation": True, "plural_name": "gramos",
             "plural_abbreviation": "g"},
            {"id": "u-l", "name": "litro", "abbreviation": "l", "use_abbreviation": False, "plural_name": "litros",
             "plural_abbreviation": ""},
        ],
        "ingredient_foods": [
            {"id": "f-arroz", "name": "arroz", "plural_name": None},
            {"id": "f-gamba", "name": "gamba", "plural_name": "gambas"},
            {"id": "f-leche", "name": "leche", "plural_name": None},
            {"id": "f-huevo", "name": "huevo", "plural_name": "huevos"},
        ],
        "recipes_ingredients": [
            {"id": 1, "recipe_id": M_PAELLA_HEX, "position": 1, "title": None, "note": "", "quantity": 400.0,
             "unit_id": "u-g", "food_id": "f-arroz", "original_text": None, "reference_id": "a1"},
            {"id": 2, "recipe_id": M_PAELLA_HEX, "position": 0, "title": "Base", "note": "1 litro de caldo de pescado",
             "quantity": 1.0, "unit_id": None, "food_id": None, "original_text": None, "reference_id": "a2"},
            {"id": 3, "recipe_id": M_PAELLA_HEX, "position": 2, "title": None, "note": "grandes", "quantity": 2.0,
             "unit_id": None, "food_id": "f-gamba", "original_text": None, "reference_id": "a3"},
            {"id": 4, "recipe_id": M_FLAN_HEX, "position": 0, "title": None, "note": None, "quantity": 0.5,
             "unit_id": "u-l", "food_id": "f-leche", "original_text": None, "reference_id": "b1"},
            {"id": 5, "recipe_id": M_FLAN_HEX, "position": 1, "title": None, "note": None, "quantity": 4.0,
             "unit_id": None, "food_id": "f-huevo", "original_text": None, "reference_id": "b2"},
        ],
        "recipe_instructions": [
            {"id": "s1", "recipe_id": M_PAELLA_HEX, "position": 1, "type": "", "title": "", "summary": "",
             "text": "Añade el arroz."},
            {"id": "s2", "recipe_id": M_PAELLA_HEX, "position": 0, "type": "", "title": "Sofrito", "summary": "",
             "text": "Haz el sofrito."},
            {"id": "s3", "recipe_id": M_FLAN_HEX, "position": 0, "type": "", "title": None, "summary": None,
             "text": "Carameliza el molde."},
        ],
        "tags": [{"id": "t-arroces", "name": "Arroces", "slug": "arroces", "group_id": GROUP}],
        "recipes_to_tags": [{"recipe_id": M_PAELLA, "tag_id": "t-arroces"}],
        "categories": [{"id": "c-domingo", "name": "Domingo", "slug": "domingo", "group_id": GROUP}],
        "recipes_to_categories": [{"recipe_id": M_PAELLA_HEX, "category_id": "c-domingo"}],
        "tools": [], "recipes_to_tools": [],
        "notes": [{"id": 1, "recipe_id": M_FLAN_HEX, "title": None, "text": "Mejor de un día para otro."}],
        "recipe_nutrition": [{"id": 1, "recipe_id": M_PAELLA_HEX, "calories": "520 kcal", "fat_content": None,
                              "protein_content": None, "carbohydrate_content": None, "fiber_content": None,
                              "sodium_content": None, "sugar_content": None}],
        "users_to_recipes": [
            {"id": "x1", "recipe_id": M_PAELLA_HEX, "user_id": USER1, "rating": 5.0, "is_favorite": True},
            {"id": "x2", "recipe_id": M_PAELLA_HEX, "user_id": USER2, "rating": 4.0, "is_favorite": False},
            {"id": "x3", "recipe_id": M_FLAN_HEX, "user_id": USER1, "rating": None, "is_favorite": False},
        ],
        "users": [{"id": USER1, "username": "usuario1", "email": "usuario1@example.invalid", "password": "(omitido)"}],
    }
    f = write("mealie/mealie_backup_v2.zip", make_zip([
        ("database.json", jbytes(db)),
        (f"data/recipes/{M_PAELLA}/images/original.webp", WEBP),
        (f"data/recipes/{M_PAELLA}/images/min-original.webp", WEBP),
        ("data/templates/recipes.md", b"# plantilla"),
    ]))
    cases.append({
        "name": "copia_de_seguridad_v2_ids_hex",
        "file": f,
        "contents": {"database.json": db, f"data/recipes/{M_PAELLA}/images/": ["original.webp", "min-original.webp"]},
        "expected": {
            "format": "mealie", "container": "zip",
            "recipes": [
                rec(id=M_PAELLA, title="Paella", summary="De marisco.", servings=6, prepMinutes=20, cookMinutes=40,
                    nutrition="Calorías: 520 kcal", rating=5, isFavorite=True, tags=tags("Domingo", "Arroces"),
                    ingredientsText="# Base\n1 litro de caldo de pescado\n400 g arroz\n2 gambas, grandes",
                    stepsText="# Sofrito\nHaz el sofrito.\nAñade el arroz.",
                    createdAt=ms("2025-05-05T10:00:00Z"), photoCount=1),
                rec(id=M_FLAN, title="Flan", servings=8, cookMinutes=60, notes="Mejor de un día para otro.",
                    ingredientsText="½ litro leche\n4 huevos", stepsText="Carameliza el molde.",
                    createdAt=ms("2025-06-01T00:00:00Z")),
            ],
            "errors": [],
        },
    })

    # ── v1 backup (users_to_favorites, recipe_settings.disable_amount, min-original only) ──
    db1 = {
        "recipes": [{"id": M_TOSTADAS, "group_id": GROUP, "user_id": USER1, "name": "Tostadas", "slug": "tostadas",
                     "description": "", "org_url": "https://desayunos.example/tostadas", "recipe_yield": "1",
                     "prep_time": "5 Minutes", "cook_time": None, "perform_time": "3 Minutes", "total_time": None,
                     "rating": 3, "date_added": "2022-01-15", "created_at": None}],
        "recipes_ingredients": [{"id": 1, "recipe_id": M_TOSTADAS, "position": 0, "title": None,
                                 "note": "2 rebanadas de pan", "quantity": 1.0, "unit_id": None, "food_id": "f-pan",
                                 "original_text": None, "reference_id": "z1"}],
        "ingredient_foods": [{"id": "f-pan", "name": "pan"}],
        "ingredient_units": [],
        "recipe_settings": [{"id": 1, "recipe_id": M_TOSTADAS, "public": True, "disable_amount": True}],
        "recipe_instructions": [{"id": "z1", "recipe_id": M_TOSTADAS, "position": 0, "title": "", "text": "Tuesta el pan."}],
        "tags": [], "recipes_to_tags": [], "categories": [], "recipes_to_categories": [], "notes": [],
        "recipe_nutrition": [],
        "users_to_favorites": [{"user_id": USER1, "recipe_id": M_TOSTADAS}],
    }
    f = write("mealie/mealie_backup_v1.zip", make_zip([
        ("database.json", jbytes(db1)),
        (f"data/recipes/{M_TOSTADAS}/images/min-original.webp", WEBP),
    ]))
    cases.append({
        "name": "copia_de_seguridad_v1_favoritas_y_disable_amount",
        "file": f,
        "contents": {"database.json": db1},
        "expected": {
            "format": "mealie", "container": "zip",
            "recipes": [rec(id=M_TOSTADAS, title="Tostadas", servings=1, prepMinutes=5, cookMinutes=3,
                            sourceURL="https://desayunos.example/tostadas", sourceName="desayunos.example",
                            rating=3, isFavorite=True, ingredientsText="2 rebanadas de pan", stepsText="Tuesta el pan.",
                            createdAt=ms("2022-01-15T00:00:00Z"), photoCount=1)],
            "errors": [],
        },
    })

    # ── Single recipe download (zip with the JSON at the root and the photo next to it) ──
    sopa = {
        "id": M_SOPA, "name": "Sopa de ajo", "slug": "sopa-de-ajo", "recipe_servings": 0, "recipe_yield_quantity": 2.6,
        "recipe_yield": "", "prep_time": "", "perform_time": "20 min", "total_time": "", "org_url": None,
        "description": "", "recipe_category": [], "tags": [{"id": "t9", "name": "Cuchara"}],
        "recipe_ingredient": [
            {"quantity": 4, "unit": {"name": "diente", "abbreviation": "", "plural_name": "dientes"},
             "food": {"name": "ajo"}, "note": "", "title": ""},
            {"quantity": 0, "unit": None, "food": None, "note": "", "display": "", "original_text": "",
             "referenced_recipe": {"id": "rr1", "name": "Caldo casero", "slug": "caldo-casero"}},
        ],
        "recipe_instructions": [{"title": "", "text": "1. Dora el ajo.\n\nAñade el caldo."}],
        "date_added": "2026-02-02", "created_at": "2026-02-02T20:15:00Z", "notes": [], "nutrition": {},
    }
    f = write("mealie/garlic-soup.zip", make_zip([
        ("sopa-de-ajo.json", jbytes(sopa)),
        ("original.webp", WEBP),
    ]))
    cases.append({
        "name": "descarga_de_una_receta",
        "file": f,
        "contents": {"sopa-de-ajo.json": sopa, "original.webp": "(WebP)"},
        "expected": {
            "format": "mealie", "container": "zip",
            "recipes": [rec(id=M_SOPA, title="Sopa de ajo", servings=3, cookMinutes=20, tags=tags("Cuchara"),
                            ingredientsText="4 dientes ajo\nCaldo casero", stepsText="Dora el ajo. Añade el caldo.",
                            createdAt=ms("2026-02-02T20:15:00Z"), photoCount=1)],
            "errors": [],
        },
    })

    # ── Loose JSON shaped like the API (camelCase) ──
    camel = {
        "id": M_CAMEL, "name": "Arroz con leche", "slug": "arroz-con-leche", "recipeYield": "4 personas",
        "prepTime": "5 minutes", "performTime": "45 minutes", "totalTime": "50 minutes",
        "description": "Postre de cuchara.", "orgURL": "https://postres.example/arroz",
        "recipeCategory": [{"name": "Postres"}], "tags": [], "rating": None, "dateAdded": "2024-12-24",
        "recipeIngredient": [
            {"quantity": 1, "unit": {"name": "litro", "abbreviation": "l", "useAbbreviation": True},
             "food": {"name": "leche"}, "note": "entera", "title": None, "disableAmount": False},
            {"quantity": 100, "unit": {"name": "gramo", "abbreviation": "g", "useAbbreviation": True},
             "food": {"name": "arroz"}, "note": "", "title": None, "disableAmount": False},
        ],
        "recipeInstructions": [{"title": "", "text": "Cuece a fuego lento."}],
        "notes": [], "nutrition": {"calories": "300"},
    }
    f = write("mealie/rice-pudding.json", jbytes(camel))
    cases.append({
        "name": "json_suelto_api_camelcase",
        "file": f,
        "contents": camel,
        "expected": {
            "format": "mealie", "container": "file",
            "recipes": [rec(id=M_CAMEL, title="Arroz con leche", summary="Postre de cuchara.", servings=4,
                            prepMinutes=5, cookMinutes=45, sourceURL="https://postres.example/arroz",
                            sourceName="postres.example", nutrition="Calorías: 300", tags=tags("Postres"),
                            ingredientsText="1 l leche, entera\n100 g arroz", stepsText="Cuece a fuego lento.",
                            createdAt=ms("2024-12-24T00:00:00Z"))],
            "errors": [],
        },
    })
    return {"$comment": "Mealie (exportación de recetas, descarga de una receta, copia de seguridad, JSON suelto). " + COMPARE,
            "cases": cases}


# ════════════════════════════════════════ detectFormat ════════════════════════════════════════

def build_detect(fixture_files: list[tuple[str, str, str]]) -> dict:
    cases = []
    for path, fmt, container in fixture_files:
        cases.append({"fileName": os.path.basename(path), "file": path, "expect": {"format": fmt, "container": container}})

    def add(name: str, data: bytes, fmt: str, container: str | None, why: str):
        p = write("detect/" + name, data)
        cases.append({"fileName": name, "file": p, "why": why, "expect": {"format": fmt, "container": container}})

    crumb = {"uuid": "0026813E-486D-4B6D-9A75-21594CD544EB", "name": "X", "ingredients": [], "steps": []}
    add("recipe.crumb", jbytes(crumb), "crouton", "file", "extensión .crumb")
    add("crouton.zip", make_zip([("Receta.crumb", jbytes(crumb))]), "crouton", "zip", "zip con .crumb")
    add("all-together.zip", make_zip([("database.json", b"{}"), ("Receta.crumb", jbytes(crumb))]), "crouton", "zip",
        "precedencia: .crumb gana a database.json")
    add("only-mac-junk.zip", make_zip([("__MACOSX/._Receta.crumb", b"\x00\x05\x16\x07"), (".DS_Store", b"\x00")]),
        "unknown", "zip", "__MACOSX/ y ._* no cuentan")
    add("photos.zip", make_zip([("IMG_0001.jpg", JPEG)]), "unknown", "zip", "zip sin nada reconocible")
    add("no-extension", gz(jbytes({"uid": "X", "name": "Y", "ingredients": "a", "directions": "b"})), "paprika", "file",
        "gzip (1F 8B) → Paprika aunque no tenga extensión")
    add("flat.paprikarecipe", jbytes({"uid": "X", "name": "Y", "ingredients": "a", "directions": "b"}), "paprika", "file",
        "JSON sin comprimir con extensión .paprikarecipe")
    add("paprika-recipe.json", jbytes({"uid": "X", "name": "Y", "ingredients": "a", "directions": "b"}), "paprika", "file",
        "JSON con uid + directions")
    add("recipe.melarecipe", jbytes({"id": "a", "title": "T"}), "mela", "file", "extensión .melarecipe (contenido mínimo)")
    add("mela.json", jbytes({"id": "a", "title": "T", "ingredients": "x", "instructions": "y"}), "mela", "file",
        "JSON con title + ingredients/instructions y sin name")
    add("bom.json", b"\xef\xbb\xbf  \n" + jbytes({"@context": "https://schema.org", "@type": "Recipe", "name": "Z"}),
        "schemaorg", "file", "BOM UTF-8 y espacios antes del JSON")
    add("no-type.json", jbytes({"name": "Z", "recipeIngredient": ["1 huevo"], "recipeInstructions": ["Bate."]}),
        "schemaorg", "file", "schema.org sin @type")
    add("mealie-api.json", jbytes({"name": "Z", "slug": "z", "recipeIngredient": [{"note": "1 huevo"}]}), "mealie", "file",
        "recipeIngredient con objetos → Mealie (API camelCase)")
    add("empty-list.json", b"[]", "unknown", "file", "JSON sin objetos")
    add("broken.json", b"{\"name\": ", "unknown", "file", "JSON inválido")
    add("notes.txt", "Tortilla\n6 huevos\n".encode(), "unknown", "file", "texto que no es JSON/HTML")
    add("empty.json", b"", "unknown", "file", "fichero vacío")
    add("recipe.html", b"<html><body itemscope itemtype=\"https://schema.org/Recipe\"><h1 itemprop=\"name\">Z</h1></body></html>",
        "schemaorg", "file", "HTML con microdatos schema.org/Recipe")
    add("other.html", b"<html><body><p>Hola</p></body></html>", "unknown", "file", "HTML sin receta")
    add("mealie-folders.zip", make_zip([("recetas/z/z.json", jbytes({"name": "Z", "recipe_ingredient": [], "recipe_instructions": []}))]),
        "mealie", "zip", "zip de .json con forma Mealie (snake_case)")
    add("mealie-wrapped.zip", make_zip([("mealie_2026/database.json", b"{}")]), "mealie", "zip",
        "database.json dentro de una carpeta envoltorio")
    add("cookbook.zip", make_zip([("a.json", jbytes({"@context": "https://schema.org", "@type": "Recipe", "name": "Z"}))]),
        "schemaorg", "zip", "zip de .json schema.org")
    add("nested.zip", make_zip([("a/b/recipes.html", b"<html></html>")]), "unknown", "zip",
        "recipes.html a más de una carpeta de profundidad no cuenta")
    add("Export.PAPRIKARECIPES", make_zip([("A.PAPRIKARECIPE", gz(b"{}"))]), "paprika", "zip",
        "mayúsculas en extensiones")
    return {
        "$comment": "detectFormat(fileName, bytes) → { format: crouton|paprika|mela|recipekeeper|schemaorg|mealie|unknown, "
                    "container: zip|file|null }. `file` es relativo a este fichero. Reglas y precedencia: docs/IMPORTERS.md §4.2. "
                    "`container` es null solo si format es unknown y no se pudo ni leer (no ocurre en estos casos).",
        "cases": cases,
    }


# ════════════════════════════════════════ common functions ════════════════════════════════════════

def build_common() -> dict:
    dur = [
        ("PT1H15M", 75), ("pt20m", 20), ("PT0H30M0S", 30), ("PT0S", 0), ("P1DT2H", 1560),
        ("75", 75), ("75.9", 75), (" 45 ", 45), ("0", 0),
        ("1:15", 75), ("0:45", 45),
        ("1 hr 15 mins", 75), ("1 h 15 min", 75), ("1h15m", 75), ("1h15", 75), ("1 hour 30 minutes", 90),
        ("1 Hour 15 Minutes", 75), ("90 minutes", 90), ("15 mins", 15), ("20 min", 20), ("2 h", 120),
        ("2 horas", 120), ("1 hora 10 minutos", 70), ("1,5 h", 90), ("1.5 hours", 90), ("2 días", 2880),
        ("1 day 2 hours", 1560), ("10-15 mins", 15), ("10 a 15 minutos", 15), ("10 to 15 minutes", 15),
        ("about 20 minutes", 20), ("Unos 20 minutos", 20), ("45 min (más reposo)", 45), ("30 s", 0),
        ("1 min 30 s", 1), ("90 seconds", 1), ("overnight", None), ("toda la noche", None), ("", None), ("   ", None),
        ("4 horneado", None), ("1 medium", None), ("P", None), (None, None),
    ]
    serv = [
        ("4", 4), ("4 raciones", 4), ("Serves 4-6", 4), ("Para 2 personas", 2), ("Makes 24 cookies", 24),
        ("1 molde", 1), ("makes 1½ cups", 1), ("2.5", 2), ("0", 0), ("0 raciones, 3 personas", 3), ("una docena", 0),
        ("", 0), ("2000", 0), ("1000", 1000), (6, 6), (6.7, 6), (0, 0), (None, 0), (["4", "4 raciones"], 4),
        (["Una bandeja", "8 porciones"], 8),
    ]
    dates = [
        ("2023-04-05 18:30:00", ms("2023-04-05T18:30:00Z")),
        ("2023-04-05T18:30:00Z", ms("2023-04-05T18:30:00Z")),
        ("2024-10-01T08:00:00+02:00", ms("2024-10-01T06:00:00Z")),
        ("2025-02-03T10:00:00+0000", ms("2025-02-03T10:00:00Z")),
        ("2024-03-10T12:34:56.789000", ms("2024-03-10T12:34:56.789Z")),
        ("2024-03-10T12:34:56.7891234Z", ms("2024-03-10T12:34:56.789Z")),
        ("2023-06-01", ms("2023-06-01T00:00:00Z")),
        ("2023-06-01T10:00", ms("2023-06-01T10:00:00Z")),
        ("01/06/2023", None), ("ayer", None), ("", None), (None, None), ("2023-13-01", None),
    ]
    ing = [
        ("  6 huevos ", "6 huevos"), ("- 1/2 cebolla", "1/2 cebolla"), ("* 1 chorizo", "1 chorizo"),
        ("• sal", "sal"), ("**2** dientes de ajo", "2 dientes de ajo"), ("[harina](https://x.example) 200 g", "harina 200 g"),
        ("#Sofrito", "# Sofrito"), ("## Relleno ", "# Relleno"), ("#", None), ("Para la salsa:", "Para la salsa:"),
        ("1. huevo", "1. huevo"), ("2\ttazas\n de agua", "2 tazas de agua"), ("", None), ("   ", None), ("-", "-"),
    ]
    step = [
        ("1. Pela las patatas.", "Pela las patatas."), ("2) Fríe.", "Fríe."), ("10.Hornea.", "10.Hornea."),
        ("1.5 kg de harina al bol.", "1.5 kg de harina al bol."), ("Paso 1: Mezcla.", "Mezcla."),
        ("Step 2 - Bake.", "Bake."), ("STEP 3. Serve", "Serve"), ("Paso 1", None), ("- Remueve.", "Remueve."),
        ("Haz un **sofrito**.", "Haz un sofrito."), ("# Preparación", "# Preparación"), ("Asa el pollo\ncon patatas", "Asa el pollo con patatas"),
        ("2 huevos batidos al bol.", "2 huevos batidos al bol."), ("", None),
    ]
    src_uuid = [
        ("5F0E8D7A-1B2C-4D3E-8F90-A1B2C3D4E5F6", "5f0e8d7a-1b2c-4d3e-8f90-a1b2c3d4e5f6"),
        ("4d5e6f708192a3b4c5d6e7f8091a2b3c", "4d5e6f70-8192-a3b4-c5d6-e7f8091a2b3c"),
        ("urn:uuid:3E4F5A6B-7C8D-4E9F-A0B1-C2D3E4F5A6B7", "3e4f5a6b-7c8d-4e9f-a0b1-c2d3e4f5a6b7"),
        ("{6B1D2E3F-4A5B-4C6D-8E7F-901234567890}", "6b1d2e3f-4a5b-4c6d-8e7f-901234567890"),
        (" 6b1d2e3f-4a5b-4c6d-8e7f-901234567890 ", "6b1d2e3f-4a5b-4c6d-8e7f-901234567890"),
        ("ABC123-paprika-legacy", None), ("17", None), ("https://x.example/r#recipe", None), ("", None),
        ("00000000-0000-0000-0000-000000000000", None),
    ]
    fb = []
    for fmt, title, url, occ in [
        ("paprika", "Gazpacho", None, 0), ("schemaorg", "Pan rápido", "https://pan.example/rapido", 0),
        ("mela", "  Tortilla   de PATATAS! ", None, 0), ("mela", "Tortilla de patatas", None, 1),
        ("recipekeeper", "", None, 0), ("mealie", "Crème brûlée", "https://x.example/c", 2),
    ]:
        fb.append({"format": fmt, "title": title, "sourceURL": url, "occurrence": occ,
                   "name": f"{fmt}\n{norm_title(title)}\n{url or ''}" + (f"\n{occ}" if occ else ""),
                   "expect": fallback_id(fmt, title, url, occ)})
    nat = []
    for fmt, native in [("paprika", "ABC123-paprika-legacy"), ("mela", "www.webrecetas.example/pollo-al-curry"),
                        ("recipekeeper", "rk-0001")]:
        nat.append({"format": fmt, "nativeId": native, "name": f"{fmt}\n{native}", "expect": native_id(fmt, native)})
    src = [
        ({"url": ["https://www.cocinatest.example/tortilla"], "name": "Cocina Test"},
         {"sourceURL": "https://www.cocinatest.example/tortilla", "sourceName": "Cocina Test"}),
        ({"url": ["", "https://cocinatest.example/x"], "name": "https://cocinatest.example/x"},
         {"sourceURL": "https://cocinatest.example/x", "sourceName": "cocinatest.example"}),
        ({"url": ["Libro de la abuela"], "name": "Libro de la abuela"}, {"sourceURL": None, "sourceName": "Libro de la abuela"}),
        ({"url": ["www.sin-esquema.example/r"], "name": "www.sin-esquema.example/r"}, {"sourceURL": None, "sourceName": "www.sin-esquema.example/r"}),
        ({"url": ["  HTTP://Mayus.Example/R  "], "name": "  "}, {"sourceURL": "HTTP://Mayus.Example/R", "sourceName": "mayus.example"}),
        ({"url": [], "name": None}, {"sourceURL": None, "sourceName": None}),
    ]
    dedupe = [
        {"name": "mismo_id", "existing": [{"id": "a", "title": "Tortilla", "sourceURL": None, "deleted": False}],
         "incoming": [{"id": "a", "title": "Otra cosa", "sourceURL": None}], "expect": ["skip"]},
        {"name": "mismo_id_en_papelera_se_restaura", "existing": [{"id": "a", "title": "Tortilla", "sourceURL": None, "deleted": True}],
         "incoming": [{"id": "a", "title": "Tortilla", "sourceURL": None}], "expect": ["restore"]},
        {"name": "misma_url", "existing": [{"id": "a", "title": "Tortilla", "sourceURL": "https://x.example/t", "deleted": False}],
         "incoming": [{"id": "b", "title": "Tortilla española", "sourceURL": "https://x.example/t/"}], "expect": ["skip"]},
        {"name": "misma_url_pero_borrada_no_cuenta", "existing": [{"id": "a", "title": "T", "sourceURL": "https://x.example/t", "deleted": True}],
         "incoming": [{"id": "b", "title": "Otra", "sourceURL": "https://x.example/t"}], "expect": ["import"]},
        {"name": "mismo_titulo_sin_url", "existing": [{"id": "a", "title": "Tortilla de patatas", "sourceURL": None, "deleted": False}],
         "incoming": [{"id": "b", "title": "  tortilla de PATATAS!", "sourceURL": "https://x.example/t"}], "expect": ["skip"]},
        {"name": "mismo_titulo_urls_distintas_se_importa", "existing": [{"id": "a", "title": "Tortilla", "sourceURL": "https://uno.example/t", "deleted": False}],
         "incoming": [{"id": "b", "title": "Tortilla", "sourceURL": "https://dos.example/t"}], "expect": ["import"]},
        {"name": "dentro_del_mismo_fichero_titulo_repetido_se_importa",
         "existing": [],
         "incoming": [{"id": "b", "title": "Tortilla", "sourceURL": None}, {"id": "c", "title": "Tortilla", "sourceURL": None}],
         "expect": ["import", "import"]},
        {"name": "dentro_del_mismo_fichero_url_repetida_se_omite",
         "existing": [],
         "incoming": [{"id": "b", "title": "A", "sourceURL": "https://x.example/a"}, {"id": "c", "title": "B", "sourceURL": "https://x.example/a"}],
         "expect": ["import", "skip"]},
        {"name": "reimportar_el_mismo_fichero_no_duplica",
         "existing": [{"id": "b", "title": "Tortilla", "sourceURL": None, "deleted": False}, {"id": "c", "title": "Tortilla", "sourceURL": None, "deleted": False}],
         "incoming": [{"id": "b", "title": "Tortilla", "sourceURL": None}, {"id": "c", "title": "Tortilla", "sourceURL": None}],
         "expect": ["skip", "skip"]},
    ]
    return {
        "$comment": "Funciones comunes de los importadores (docs/IMPORTERS.md §4.3–§4.6). Cada lista: entrada → expect. "
                    "null = sin valor. Los UUIDv5 usan NS_IMPORT con el `name` indicado (UTF-8).",
        "namespace": str(NS_IMPORT),
        "parseDurationText": [{"text": t, "expect": e} for t, e in dur],
        "parseServingsText": [{"value": t, "expect": e} for t, e in serv],
        "parseDate": [{"text": t, "expect": e} for t, e in dates],
        "melaDate": [{"value": 700000000, "expect": (700000000 + 978307200) * 1000},
                     {"value": 0, "expect": 978307200000}, {"value": 700000000.75, "expect": 1678307200750},
                     {"value": None, "expect": None}, {"value": "700000000", "expect": None}],
        "cleanIngredientLine": [{"line": a, "expect": b} for a, b in ing],
        "cleanStepLine": [{"line": a, "expect": b} for a, b in step],
        "sourceUuid": [{"value": a, "expect": b} for a, b in src_uuid],
        "nativeId": nat,
        "fallbackId": fb,
        "source": [{"input": a, "expect": b} for a, b in src],
        "quantityText": [{"value": v, "expect": e} for v, e in [
            (1.5, "1½"), (0.25, "¼"), (0.333, "⅓"), (2, "2"), (2.2, "2,2"), (0.1, "0,1"), (2.75, "2¾"), (400, "400"), (0.5, "½")]],
        "dedupe": dedupe,
    }


def main() -> None:
    p, m, r, s, me = build_paprika(), build_mela(), build_recipekeeper(), build_schemaorg(), build_mealie()
    dump("paprika.json", p)
    dump("mela.json", m)
    dump("recipekeeper.json", r)
    dump("schemaorg-archive.json", s)
    dump("mealie.json", me)
    fixtures = []
    for vec in (p, m, r, s, me):
        for c in vec["cases"]:
            fixtures.append((c["file"], c["expected"]["format"], c["expected"]["container"]))
    dump("import-detect.json", build_detect(fixtures))
    dump("import-common.json", build_common())
    print("ok:", FIX)


if __name__ == "__main__":
    main()
