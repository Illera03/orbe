"""Genera data/layers/rios.pmtiles (capa «rios» de layers.yaml) desde los ríos 1:10m de Natural Earth.

Requisitos: uv y tippecanoe >= 2.79. Uso: uv run --directory pipeline python geo/build_rivers.py
Al regenerarlo, actualiza `source.accessed` en layers.yaml.
"""

import json
import subprocess
import urllib.request
from pathlib import Path

SRC = "https://raw.githubusercontent.com/nvkelso/natural-earth-vector/v5.1.2/geojson/ne_10m_rivers_lake_centerlines.geojson"
OUT = Path(__file__).resolve().parents[2] / "data" / "layers"

# Importancia (9, los mayores; es 10 − rango de Natural Earth, para que el grosor crezca con ella) → zoom desde el que se ve.
# Los mismos pares que `style.minzoom.steps` en layers.yaml.
MINZOOM = [(1, 7), (2, 6), (3, 5), (4, 4), (6, 3), (7, 2), (8, 1), (9, 0)]

# Natural Earth no da nombres en español, y en inglés da nombres distintos a tramos del mismo río y pierde letras («Rhne»).
# Nombre de Natural Earth → (español, inglés). Lo que no está aquí se publica con su nombre local en los dos idiomas.
NAMES = {
    # Tramos y brazos de un mismo río
    "Abay": ("Nilo Azul", "Blue Nile"),
    "Blue Nile": ("Nilo Azul", "Blue Nile"),
    "Mountain Nile": ("Nilo Blanco", "White Nile"),
    "White Nile": ("Nilo Blanco", "White Nile"),
    "Albert Nile": ("Nilo Alberto", "Albert Nile"),
    "Victoria Nile": ("Nilo Victoria", "Victoria Nile"),
    "Nile": ("Nilo", "Nile"),
    "Damietta Branch": ("Nilo (brazo de Damieta)", "Nile (Damietta Branch)"),
    "Rosetta Branch": ("Nilo (brazo de Rosetta)", "Nile (Rosetta Branch)"),
    "Al Furat": ("Éufrates", "Euphrates"),
    "Firat": ("Éufrates", "Euphrates"),
    "Euphrates": ("Éufrates", "Euphrates"),
    "Dicle": ("Tigris", "Tigris"),
    "Damqogkanbab": ("Brahmaputra", "Brahmaputra"),
    "Dihang": ("Brahmaputra", "Brahmaputra"),
    "Shiquan": ("Indo", "Indus"),
    "Indus": ("Indo", "Indus"),
    "Tuotuo": ("Yangtsé", "Yangtze"),
    "Tongtian": ("Yangtsé", "Yangtze"),
    "Yangtze": ("Yangtsé", "Yangtze"),
    "Za": ("Mekong", "Mekong"),
    "Nu": ("Salween", "Salween"),
    "Huang": ("Amarillo", "Yellow"),
    "Yellow": ("Amarillo", "Yellow"),
    "Lualaba": ("Congo", "Congo"),
    "Dnepre": ("Dniéper", "Dnieper"),
    "Dnieper": ("Dniéper", "Dnieper"),
    "Ertis": ("Irtish", "Irtysh"),
    "Irtysh": ("Irtish", "Irtysh"),
    "Esil": ("Ishim", "Ishim"),
    "Bénoué": ("Benue", "Benue"),
    "Amazonas": ("Amazonas", "Amazon"),
    "Tajo": ("Tajo", "Tagus"),
    "Tagus": ("Tajo", "Tagus"),
    "Duero": ("Duero", "Douro"),
    "Mio": ("Miño", "Minho"),
    "Minho": ("Miño", "Minho"),
    "Rhein": ("Rin", "Rhine"),
    "Rhine": ("Rin", "Rhine"),
    "Rhne": ("Ródano", "Rhône"),
    "Rhône": ("Ródano", "Rhône"),
    "Drau": ("Drava", "Drava"),
    "Mur": ("Mura", "Mura"),
    "Maas": ("Mosa", "Meuse"),
    "R. des Outaouais": ("Ottawa", "Ottawa"),
    "Wusuli": ("Ussuri", "Ussuri"),
    "Ergun": ("Argún", "Argun"),
    "Shebele": ("Shebelle", "Shebelle"),
    "Shabeelle": ("Shebelle", "Shebelle"),
    "Courantyne": ("Corentyne", "Courantyne"),
    "Corantijn": ("Corentyne", "Courantyne"),
    "Cubango": ("Okavango", "Okavango"),
    "Verkhniy Yenisey": ("Yeniséi superior", "Upper Yenisey"),
    "Yenisey": ("Yeniséi", "Yenisey"),
    "Bol’shoy Yenisey": ("Gran Yeniséi", "Great Yenisey"),
    "Malyy Yenisey": ("Pequeño Yeniséi", "Little Yenisey"),
    "Bratul Chillia": ("Danubio (brazo de Chilia)", "Danube (Chilia Branch)"),
    "Bratul Sulina": ("Danubio (brazo de Sulina)", "Danube (Sulina Branch)"),
    "Bratul Sfintu Gheorghe": ("Danubio (brazo de San Jorge)", "Danube (St. George Branch)"),
    "Borcea": ("Danubio (brazo Borcea)", "Danube (Borcea Branch)"),
    "Soroksari Duna": ("Danubio (brazo de Soroksár)", "Danube (Soroksár Branch)"),
    "Danube": ("Danubio", "Danube"),
    # Nombre propio en español o en inglés
    "Adige": ("Adigio", "Adige"),
    "Aras": ("Aras", "Aras"),
    "Black Volta": ("Volta Negro", "Black Volta"),
    "White Volta": ("Volta Blanco", "White Volta"),
    "Caledonian Canal": ("Canal de Caledonia", "Caledonian Canal"),
    "Panama Canal": ("Canal de Panamá", "Panama Canal"),
    "Suez Canal": ("Canal de Suez", "Suez Canal"),
    "Ismailiya Canal": ("Canal de Ismailía", "Ismailia Canal"),
    "Ferenc Csatorna": ("Canal de Ferenc", "Ferenc Canal"),
    "Gharraf Canal": ("Canal de Gharraf", "Gharraf Canal"),
    "Hindiyah Channel": ("Canal de Hindiya", "Hindiya Channel"),
    "Cauvery": ("Kaveri", "Kaveri"),
    "Dniester": ("Dniéster", "Dniester"),
    "Donets": ("Donéts", "Donets"),
    "Dordogne": ("Dordoña", "Dordogne"),
    "Elbe": ("Elba", "Elbe"),
    "Garonne": ("Garona", "Garonne"),
    "Ganges": ("Ganges", "Ganges"),
    "Godävari": ("Godavari", "Godavari"),
    "Ghäghara": ("Ghaghara", "Ghaghara"),
    "Mahäna Nadï": ("Mahanadi", "Mahanadi"),
    "Irrawaddy": ("Irawadi", "Irrawaddy"),
    "Irrawaddy Delta": ("Irawadi", "Irrawaddy"),
    "Jordan": ("Jordán", "Jordan"),
    "Loire": ("Loira", "Loire"),
    "Main": ("Meno", "Main"),
    "Marne": ("Marne", "Marne"),
    "Mississippi": ("Misisipi", "Mississippi"),
    "Missouri": ("Misuri", "Missouri"),
    "Mosel": ("Mosela", "Moselle"),
    "Moulouya": ("Muluya", "Moulouya"),
    "Neva": ("Nevá", "Neva"),
    "Niger": ("Níger", "Niger"),
    "Nizhnyaya Tunguska": ("Tunguska Inferior", "Lower Tunguska"),
    "Podkamennaya Tunguska": ("Tunguska Pedregoso", "Stony Tunguska"),
    "Severnaya Dvina": ("Dviná Septentrional", "Northern Dvina"),
    "Zapadnaya Dvina": ("Dviná Occidental", "Western Dvina"),
    "Oder": ("Óder", "Oder"),
    "Ohio": ("Ohio", "Ohio"),
    "Oued Sebou": ("Sebú", "Sebou"),
    "Ob": ("Obi", "Ob"),
    "Olenekskaya Protoka": ("Lena (brazo Olenékskaya)", "Lena (Olenyokskaya Branch)"),
    "Bykovskaya Protoka": ("Lena (brazo Bykóvskaya)", "Lena (Bykovskaya Branch)"),
    "Trofimovskaya Protoka": ("Lena (brazo Trofímovskaya)", "Lena (Trofimovskaya Branch)"),
    "Tumatskaya Protoka": ("Lena (brazo Tumatskaya)", "Lena (Tumatskaya Branch)"),
    "Red": ("Rojo", "Red"),
    "Black": ("Negro", "Black"),
    "White": ("Blanco", "White"),
    "Yellowstone": ("Yellowstone", "Yellowstone"),
    "Rio Grande": ("Bravo", "Rio Grande"),
    "Schelde": ("Escalda", "Scheldt"),
    "Seine": ("Sena", "Seine"),
    "Selenga": ("Selengá", "Selenga"),
    "Sénégal": ("Senegal", "Senegal"),
    "Southern Bug": ("Bug Meridional", "Southern Bug"),
    "Bug": ("Bug Occidental", "Western Bug"),
    "St. Lawrence": ("San Lorenzo", "St. Lawrence"),
    "Sungari": ("Songhua", "Songhua"),
    "Di’er Songhua": ("Segundo Songhua", "Second Songhua"),
    "Syr  Darya": ("Sir Daria", "Syr Darya"),
    "Amu  Darya": ("Amu Daria", "Amu Darya"),
    "Zarafshon": ("Zeravshán", "Zeravshan"),
    "Thames": ("Támesis", "Thames"),
    "Tiber": ("Tíber", "Tiber"),
    "Ticino": ("Tesino", "Ticino"),
    "Tisa": ("Tisza", "Tisza"),
    "Vistula": ("Vístula", "Vistula"),
    "Vltava": ("Moldava", "Vltava"),
    "Zambezi": ("Zambeze", "Zambezi"),
    "Nemunas": ("Niemen", "Neman"),
    "Vilija": ("Neris", "Neris"),
    "Pripyat": ("Prípiat", "Pripyat"),
    "Ural": ("Ural", "Ural"),
    "Pearl": ("Pearl", "Pearl"),
    # Letras perdidas o erratas de Natural Earth
    "Glma": ("Glomma", "Glomma"),
    "Vorma": ("Vorma", "Vorma"),
    "Gta lv": ("Göta älv", "Göta älv"),
    "Klarlven": ("Klarälven", "Klarälven"),
    "Lule lv": ("Lule älv", "Lule älv"),
    "Stora Lule lv": ("Stora Lule älv", "Stora Lule älv"),
    "Motala strm": ("Motala ström", "Motala ström"),
    "Skelleftelven": ("Skellefteälven", "Skellefteälven"),
    "Tornelven": ("Torneälven", "Torneälven"),
    "ngermanlven": ("Ångermanälven", "Ångermanälven"),
    "Pnuco": ("Pánuco", "Pánuco"),
    "Purificacin": ("Purificación", "Purificación"),
    "Chirrip del Atlntico": ("Chirripó del Atlántico", "Chirripó del Atlántico"),
    "Ro Grande de Santiago": ("Grande de Santiago", "Grande de Santiago"),
    "Ro Grande de Matagalpa": ("Grande de Matagalpa", "Grande de Matagalpa"),
    "Rio Batepito": ("Batepito", "Batepito"),
    "Rio Rapel": ("Rapel", "Rapel"),
    "Rio Salinas": ("Salinas", "Salinas"),
    "Rio das Mortes": ("das Mortes", "das Mortes"),
    "Santa Mara": ("Santa María", "Santa María"),
    "Zncara": ("Záncara", "Záncara"),
    "Grande Rivire de la Baleine": ("Grande Rivière de la Baleine", "Great Whale"),
    "Mlzes": ("Mélèzes", "Mélèzes"),
    "Byk Menderes": ("Büyük Menderes", "Büyük Menderes"),
    "Kiz?lirmak": ("Kızılırmak", "Kızılırmak"),
    "Truma": ("Estrimón", "Struma"),
    "Buna": ("Bojana", "Bojana"),
    "Paraiba": ("Paraíba do Sul", "Paraíba do Sul"),
    "Pend Orielle": ("Pend Oreille", "Pend Oreille"),
    "Indragi": ("Indragiri", "Indragiri"),
    "Talkeh": ("Talkheh", "Talkheh"),
}


def zoom(importance: int) -> int:
    """Zoom del último par cuyo valor no supera a `importance`, como `minzoom.steps` en layers.yaml."""
    return next(z for v, z in reversed(MINZOOM) if v <= importance)


def river(p: dict, west: float) -> dict | None:
    """Propiedades publicadas de un tramo que empieza en la longitud `west`; None si no tiene nombre."""
    name, rank = p["name_en"], int(p["scalerank"])
    if not name:
        return None
    # Errores de Natural Earth: un tramo del Þjórsá (Islandia) lleva el nombre del Drava, uno del Snake el del Columbia, y
    # el Tongariro, un río corto de Nueva Zelanda, el rango de los mayores.
    if name == "Drau" and west < 0:
        name = "Thjórsá"
    if name == "Columbia" and rank == 4:
        name = "Snake"
    if name == "Tongariro":
        rank = 9
    es, en = NAMES.get(name, (name, name))
    return {"name_es": es, "name_en": en, "importance": min(9, max(1, 10 - rank))}


def features(raw: list[dict]) -> list[dict]:
    out = []
    for f in raw:
        geom = f["geometry"]
        lines = geom["coordinates"] if geom["type"] == "MultiLineString" else [geom["coordinates"]]
        if not any(lines):
            continue
        if props := river(f["properties"], lines[0][0][0]):
            out.append({"type": "Feature", "tippecanoe": {"minzoom": zoom(props["importance"])}, "properties": props, "geometry": geom})
    return out


def main() -> None:
    with urllib.request.urlopen(SRC, timeout=60) as r:
        raw = json.load(r)["features"]
    assert (unknown := NAMES.keys() - {f["properties"]["name_en"] for f in raw}) == set(), unknown
    rivers = features(raw)
    OUT.mkdir(exist_ok=True)
    # --coalesce --reorder une dentro de cada tesela los tramos con el mismo nombre e importancia. Sin rutas en los metadatos (D25).
    subprocess.run(
        ["tippecanoe", "-q", "-o", "rios.pmtiles", "--force", "-l", "rivers", "-n", "rios", "-N", "Natural Earth 1:10m v5.1.2",
         "-Z0", "-z7", "--simplification=4", "--coalesce", "--reorder"],
        input="\n".join(json.dumps(f, ensure_ascii=False) for f in rivers).encode(), cwd=OUT, check=True,
    )
    names = {f["properties"]["name_en"] for f in rivers}
    print(f"OK: {len(rivers)} tramos de {len(raw)}, {len(names)} nombres, {(OUT / 'rios.pmtiles').stat().st_size} bytes")


if __name__ == "__main__":
    main()
