"""Bundle DataV.GeoAtlas prefecture boundaries without any coordinate changes.

Run python3 tools/build_city_map.py [directory-of-cached-DataV-responses].
Keep the national layer separate: it is also used for province lookups and as a fallback.
"""

from collections import Counter
import json
from pathlib import Path
import sys
from urllib.request import urlopen


ASSETS = Path(__file__).resolve().parents[1] / "web/assets"
URL = "https://geo.datav.aliyun.com/areas_v3/bound/{}_full.json"


def build(cache=None):
    areas = json.loads((ASSETS / "administrative-index.json").read_text(encoding="utf-8"))
    provinces = sorted({parent for _, parent, tier in areas.values() if tier == 2})
    features = []
    for province in provinces:
        if cache:
            layer = json.loads((cache / f"{province}.json").read_text(encoding="utf-8"))
        else:
            with urlopen(URL.format(province), timeout=30) as response:
                layer = json.load(response)
        for feature in layer["features"]:
            props = feature["properties"]
            code = str(props["adcode"])
            if (areas[code][1] != province or str(props["parent"]["adcode"]) != province
                    or props["name"] != areas[code][0] or not feature["geometry"]["coordinates"]):
                raise ValueError(f"Unexpected region {code} in {province}")
            features.append(feature)
    counts = Counter(str(f["properties"]["adcode"]) for f in features)
    if (any(n != 1 for n in counts.values())
            or any(code not in counts for code, (_, _, level) in areas.items() if level == 2)):
        raise ValueError("Duplicate or missing prefectures")
    content = ",\n".join(json.dumps(f, ensure_ascii=False, separators=(",", ":")) for f in features)
    (ASSETS / "china-cities.json").write_text(
        '{"type":"FeatureCollection","features":[\n' + content + '\n]}\n', encoding="utf-8")


if __name__ == "__main__":
    build(Path(sys.argv[1]) if len(sys.argv) > 1 else None)
