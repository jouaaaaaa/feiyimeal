"""API and static real-photo verification tests for regional place introductions."""

import json
import unittest
from urllib.parse import urlencode
from urllib.request import urlopen

import app
from test_platform import Api


class PlacesApi(Api):
    def test_places_index_lists_all_34_provinces_and_curated_cities(self):
        data = self.request("/api/places")
        self.assertEqual(data["totalProvinces"], 34)
        self.assertEqual(data["totalCuratedCities"], 28)
        self.assertEqual(len(data["provinces"]), 34)
        self.assertGreater(data["totalDishes"], 2500)

        names = {p["name"] for p in data["provinces"]}
        for expected in ("广西", "浙江", "北京", "四川", "广东", "新疆", "西藏", "香港", "澳门", "台湾"):
            self.assertIn(expected, names)

        for p in data["provinces"]:
            self.assertTrue(p["image"].startswith("/assets/places/prov-"))
            self.assertTrue(p["image"].endswith(".webp"))
            self.assertTrue(p["photoSource"]["url"].startswith("https://commons.wikimedia.org/"))

    def test_place_detail_curated_province_and_city(self):
        gx = self.request("/api/places/detail?" + urlencode({"province": "广西"}))
        self.assertEqual(gx["scope"], "province")
        self.assertEqual(gx["place"]["name"], "广西")
        self.assertTrue(gx["place"]["curated"])
        self.assertGreater(gx["stats"]["dishCount"], 100)
        self.assertGreaterEqual(len(gx["featuredCities"]), 3)
        self.assertGreater(len(gx["products"]), 0)

        lz = self.request("/api/places/detail?" + urlencode({"province": "广西", "city": "柳州市"}))
        self.assertEqual(lz["scope"], "city")
        self.assertTrue(lz["place"]["curated"])
        self.assertEqual(lz["place"]["image"], "/assets/places/city-liuzhou.webp")
        self.assertEqual(lz["parentProvince"]["name"], "广西")
        self.assertGreaterEqual(lz["stats"]["dishCount"], 10)
        self.assertTrue(any(d["id"] == "luosifen" for d in lz["dishes"]))
        self.assertTrue(any(p["id"] == "prod-luosifen" for p in lz["products"]))

    def test_place_detail_prefecture_aggregation_and_dynamic_county(self):
        # Prefecture city with dishes recorded at district level (即墨区, 城阳区, etc.)
        qd = self.request("/api/places/detail?" + urlencode({"province": "山东", "city": "青岛市"}))
        self.assertEqual(qd["scope"], "city")
        self.assertTrue(qd["place"]["curated"])
        self.assertEqual(qd["place"]["image"], "/assets/places/city-qingdao.webp")
        self.assertGreaterEqual(qd["stats"]["dishCount"], 5)
        self.assertGreater(len(qd["subDistricts"]), 0)

        # Dynamic synthesis for a district without its own curated entry
        jm = self.request("/api/places/detail?" + urlencode({"province": "山东", "city": "即墨区"}))
        self.assertEqual(jm["scope"], "city")
        self.assertFalse(jm["place"]["curated"])
        self.assertEqual(jm["parentCity"]["city"], "青岛市")
        self.assertEqual(jm["place"]["image"], "/assets/places/city-qingdao.webp")
        self.assertGreaterEqual(jm["stats"]["dishCount"], 1)
        self.assertIn("即墨区", jm["place"]["overview"])

        # Dynamic synthesis for county with national heritage dish (恭城油茶)
        gc = self.request("/api/places/detail?" + urlencode({"province": "广西", "city": "恭城瑶族自治县"}))
        self.assertEqual(gc["scope"], "city")
        self.assertEqual(gc["parentCity"]["city"], "桂林市")
        self.assertTrue(any("油茶" in d["name"] for d in gc["dishes"]))

        # Unknown province / city return 404
        self.status(404, "/api/places/detail?" + urlencode({"province": "不存在省"}))
        self.status(404, "/api/places/detail?" + urlencode({"province": "广西", "city": "不存在市"}))

    def test_all_real_web_photos_are_served_as_webp_with_wikimedia_attribution(self):
        places_raw = json.loads((app.ROOT / "data/places.json").read_text(encoding="utf-8"))
        products_raw = json.loads((app.ROOT / "data/products.json").read_text(encoding="utf-8"))

        self.assertEqual(len(places_raw["provinces"]), 34)
        self.assertEqual(len(places_raw["cities"]), 28)
        self.assertEqual(len(products_raw), 24)

        entries = [
            *places_raw["provinces"],
            *places_raw["cities"],
            *products_raw,
        ]
        for entry in entries:
            img = entry["image"]
            src = entry.get("photoSource", {})
            with self.subTest(image=img):
                self.assertTrue(img.endswith(".webp"))
                self.assertTrue(src.get("url", "").startswith("https://commons.wikimedia.org/"))
                with urlopen(self.base + img) as reply:
                    self.assertEqual(reply.status, 200)
                    self.assertEqual(reply.headers["Content-Type"], "image/webp")
                    blob = reply.read()
                    self.assertGreater(len(blob), 2000)
                    self.assertTrue(blob.startswith(b"RIFF") and blob[8:12] == b"WEBP")

        # Directory traversal / non-webp blocked
        self.status(404, "/assets/places/../index.html")
        self.status(404, "/assets/products/missing.webp")


for key in list(vars(Api)):
    if key.startswith("test_"):
        setattr(PlacesApi, key, None)
del Api


if __name__ == "__main__":
    unittest.main()
