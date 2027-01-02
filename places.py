"""Regional place profiles and culinary introductions for Xunwei Feiyi."""

from collections import Counter
import json
from pathlib import Path

from community import RequestError

REGION_ORDER = ["华东", "华南", "西南", "华北", "华中", "西北", "东北", "港澳台"]
LEVEL_ORDER = {"国家级": 0, "省级": 1, "市级": 2, "县级": 3, "相关示例": 4}


def load_places(places_path, admin_index_path=None):
    """Load curated province/city introductions and administrative parent index."""
    raw = json.loads(Path(places_path).read_text(encoding="utf-8"))
    provinces = raw.get("provinces", [])
    cities = raw.get("cities", [])

    provinces_by_name = {}
    for p in provinces:
        provinces_by_name[p["name"]] = p
        if p.get("fullName"):
            provinces_by_name[p["fullName"]] = p
        if p.get("slug"):
            provinces_by_name[p["slug"].lower()] = p

    cities_by_key = {}
    cities_by_province = {}
    for c in cities:
        prov = c["province"]
        cname = c["city"]
        cities_by_province.setdefault(prov, []).append(c)
        cities_by_key[(prov, cname)] = c
        if cname.endswith("市") and len(cname) > 2:
            cities_by_key[(prov, cname[:-1])] = c
        if c.get("slug"):
            cities_by_key[(prov, c["slug"].lower())] = c

    admin_index = {}
    admin_by_prov_name = {}
    if admin_index_path and Path(admin_index_path).is_file():
        admin_index = json.loads(Path(admin_index_path).read_text(encoding="utf-8"))
        # Build quick lookup from (province_short, place_name) -> code
        prov_code_to_short = {}
        for code, entry in admin_index.items():
            if len(entry) >= 3 and entry[2] == 1:
                full = entry[0]
                matched = provinces_by_name.get(full)
                if not matched:
                    for p in provinces:
                        if full.startswith(p["name"]):
                            matched = p
                            break
                if matched:
                    prov_code_to_short[code] = matched["name"]
        for code, entry in admin_index.items():
            if len(entry) < 3:
                continue
            name, parent, level = entry[0], entry[1], entry[2]
            prov_code = code[:2] + "0000"
            prov_short = prov_code_to_short.get(prov_code)
            if prov_short and level in (2, 3):
                admin_by_prov_name.setdefault((prov_short, name), code)

    return {
        "provinces": provinces,
        "provinces_by_name": provinces_by_name,
        "cities": cities,
        "cities_by_key": cities_by_key,
        "cities_by_province": cities_by_province,
        "admin_index": admin_index,
        "admin_by_prov_name": admin_by_prov_name,
    }


def _prefecture_name(dish, admin_index):
    code = (dish.get("place") or {}).get("code") or ""
    entry = admin_index.get(code)
    if not entry or len(entry) < 3:
        return ""
    name, parent, level = entry[0], entry[1], entry[2]
    if level == 2:
        return name
    if level == 3 and parent in admin_index:
        parent_entry = admin_index[parent]
        if len(parent_entry) >= 3 and parent_entry[2] == 2:
            return parent_entry[0]
    return ""


def _parent_prefecture_for_name(place_store, province_name, city_name, matching_dishes):
    admin_index = place_store["admin_index"]
    for d in matching_dishes:
        if d.get("city") == city_name:
            pref = _prefecture_name(d, admin_index)
            if pref and pref != city_name:
                return pref
    code = place_store["admin_by_prov_name"].get((province_name, city_name))
    if code and code in admin_index:
        _, parent, level = admin_index[code]
        if level == 3 and parent in admin_index and admin_index[parent][2] == 2:
            return admin_index[parent][0]
    return ""


def _dish_matches_city(dish, city_name, admin_index):
    d_city = dish.get("city") or ""
    if d_city == city_name:
        return True
    if city_name.endswith("市") and len(city_name) > 2 and d_city == city_name[:-1]:
        return True
    pref = _prefecture_name(dish, admin_index)
    if pref and pref == city_name:
        return True
    return False


def _catalog_level(dish):
    return "相关示例" if dish.get("related") else dish.get("level", "")


def _dish_compact(dish):
    return {
        "id": dish["id"],
        "name": dish["name"],
        "province": dish["province"],
        "city": dish["city"],
        "category": dish.get("category", ""),
        "level": _catalog_level(dish),
        "verified": dish.get("verified", ""),
        "summary": dish.get("summary", ""),
        "ingredients": dish.get("ingredients", [])[:4],
        "techniques": dish.get("techniques", [])[:3],
    }


def _dish_sort_key(dish):
    return (
        1 if dish.get("verified") == "待核实" else 0,
        LEVEL_ORDER.get(_catalog_level(dish), 9),
        0 if dish.get("summary") else 1,
        dish.get("name", ""),
    )


def _archive_stats(items):
    level_counts = Counter()
    cat_counts = Counter()
    ing_counts = Counter()
    tech_counts = Counter()
    for d in items:
        level_counts[_catalog_level(d) or "其他"] += 1
        if d.get("category"):
            cat_counts[d["category"]] += 1
        for ing in d.get("ingredients") or []:
            ing_counts[ing] += 1
        for tech in d.get("techniques") or []:
            tech_counts[tech] += 1
    return {
        "dishCount": len(items),
        "nationalCount": level_counts.get("国家级", 0),
        "provincialCount": level_counts.get("省级", 0),
        "levels": [
            {"level": lvl, "count": level_counts[lvl]}
            for lvl in ("国家级", "省级", "市级", "县级", "相关示例")
            if level_counts.get(lvl)
        ],
        "topCategories": [{"name": k, "count": v} for k, v in cat_counts.most_common(6)],
        "topIngredients": [k for k, _ in ing_counts.most_common(8)],
        "topTechniques": [k for k, _ in tech_counts.most_common(8)],
    }


def _resolve_province(place_store, raw_province):
    key = (raw_province or "").strip()
    if not key:
        return None
    found = place_store["provinces_by_name"].get(key) or place_store["provinces_by_name"].get(key.lower())
    if found:
        return found
    for suffix in ("壮族自治区", "回族自治区", "维吾尔自治区", "自治区", "特别行政区", "省", "市"):
        if key.endswith(suffix):
            short = key[: -len(suffix)]
            if short in place_store["provinces_by_name"]:
                return place_store["provinces_by_name"][short]
    return None


def list_places(place_store, dishes, products):
    """Return all 34 provincial regions with live archive & product counts."""
    dish_list = list(dishes.values()) if isinstance(dishes, dict) else list(dishes)
    admin_index = place_store["admin_index"]

    dishes_by_prov = {}
    for d in dish_list:
        dishes_by_prov.setdefault(d.get("province", ""), []).append(d)

    products_by_prov = Counter(p.get("province", "") for p in products)

    rows = []
    for p in place_store["provinces"]:
        pname = p["name"]
        p_dishes = dishes_by_prov.get(pname, [])
        cities_set = {d.get("city") for d in p_dishes if d.get("city")}
        curated_cities = []
        for c in place_store["cities_by_province"].get(pname, []):
            c_count = sum(1 for d in p_dishes if _dish_matches_city(d, c["city"], admin_index))
            curated_cities.append({
                "slug": c["slug"],
                "city": c["city"],
                "tagline": c["tagline"],
                "image": c["image"],
                "dishCount": c_count,
            })
        rows.append({
            "slug": p["slug"],
            "name": pname,
            "fullName": p["fullName"],
            "region": p["region"],
            "tagline": p["tagline"],
            "flavorKeywords": p.get("flavorKeywords", []),
            "mustTry": p.get("mustTry", []),
            "image": p["image"],
            "imageCaption": p.get("imageCaption", ""),
            "photoSource": p.get("photoSource"),
            "dishCount": len(p_dishes),
            "nationalCount": sum(1 for d in p_dishes if d.get("level") == "国家级"),
            "cityCount": len(cities_set),
            "productCount": products_by_prov.get(pname, 0),
            "curatedCities": curated_cities,
        })

    rows.sort(key=lambda r: (-r["dishCount"], REGION_ORDER.index(r["region"]) if r["region"] in REGION_ORDER else 99, r["name"]))
    regions = [r for r in REGION_ORDER if any(p["region"] == r for p in rows)]
    return {
        "provinces": rows,
        "regions": regions,
        "totalProvinces": len(rows),
        "totalCuratedCities": len(place_store["cities"]),
        "totalDishes": len(dish_list),
    }


def _build_sub_places(place_store, province_name, prov_dishes, exclude_city=""):
    admin_index = place_store["admin_index"]
    curated_list = place_store["cities_by_province"].get(province_name, [])
    curated_names = {c["city"] for c in curated_list}

    featured = []
    for c in curated_list:
        if c["city"] == exclude_city:
            continue
        c_dishes = [d for d in prov_dishes if _dish_matches_city(d, c["city"], admin_index)]
        featured.append({
            "city": c["city"],
            "slug": c["slug"],
            "tagline": c["tagline"],
            "image": c["image"],
            "imageCaption": c.get("imageCaption", ""),
            "dishCount": len(c_dishes),
            "curated": True,
        })

    city_counts = Counter()
    for d in prov_dishes:
        cname = (d.get("city") or "").strip()
        if cname and cname != exclude_city and cname not in curated_names:
            city_counts[cname] += 1

    others = [
        {"city": cname, "dishCount": cnt, "curated": False}
        for cname, cnt in city_counts.most_common(60)
    ]
    return featured, others


def _synthesize_city_profile(prov_entry, city_name, city_dishes, stats, parent_city_entry=None, parent_city_name=""):
    sample_names = [d["name"] for d in city_dishes[:4]]
    top_cats = [c["name"] for c in stats["topCategories"][:3]]
    top_ings = stats["topIngredients"][:5]
    top_techs = stats["topTechniques"][:4]

    parent_desc = f"{prov_entry['name']}·{parent_city_name}" if parent_city_name else prov_entry["fullName"]
    if sample_names:
        sample_text = "、".join(sample_names)
        tagline = f"{parent_desc}风味一隅，以{sample_names[0]}等传统技艺见长"
        overview = (
            f"{city_name}位于{parent_desc}，是{prov_entry['name']}地方饮食风土的重要承载地之一。"
            f"在寻味非遗馆藏中，当地共收录 {stats['dishCount']} 项饮食类非遗与传统风味档案"
            f"（代表项目包括{sample_text}等）。"
        )
    else:
        tagline = f"{parent_desc}的地方风土与传统食俗"
        overview = (
            f"{city_name}隶属{parent_desc}，承续{prov_entry['name']}一脉相承的物产条件与风土饮食记忆。"
        )

    culture_parts = []
    if top_cats:
        culture_parts.append(f"当地饮食档案集中体现于{'、'.join(top_cats)}等品类")
    if top_ings:
        culture_parts.append(f"常用本地物产与风味用料涵盖{'、'.join(top_ings)}")
    if top_techs:
        culture_parts.append(f"代表性制作工序包括{'、'.join(top_techs)}等传统手法")
    if culture_parts:
        food_culture = "，".join(culture_parts) + "。" + (
            parent_city_entry["foodCulture"] if parent_city_entry else prov_entry["foodCulture"]
        )
    else:
        food_culture = parent_city_entry["foodCulture"] if parent_city_entry else prov_entry["foodCulture"]

    keywords = []
    for kw in [*top_cats[:2], *top_techs[:2], *top_ings[:2]]:
        if kw and kw not in keywords:
            keywords.append(kw)
    if len(keywords) < 4:
        base_kw = (parent_city_entry or prov_entry).get("flavorKeywords", [])
        for kw in base_kw:
            if kw not in keywords:
                keywords.append(kw)
            if len(keywords) >= 5:
                break

    photo_host = parent_city_entry or prov_entry
    caption_prefix = f"所属{parent_city_entry['city']}" if parent_city_entry else f"所属{prov_entry['name']}"
    return {
        "name": city_name,
        "fullName": f"{prov_entry['name']} · {city_name}",
        "province": prov_entry["name"],
        "city": city_name,
        "region": prov_entry["region"],
        "curated": False,
        "tagline": tagline,
        "overview": overview,
        "foodCulture": food_culture,
        "flavorKeywords": keywords[:5],
        "mustTry": sample_names[:4] or prov_entry.get("mustTry", []),
        "bestSeason": prov_entry.get("bestSeason", ""),
        "image": photo_host["image"],
        "imageCaption": f"{photo_host.get('imageCaption', '')}（{caption_prefix}风土实景）",
        "photoSource": photo_host.get("photoSource"),
        "inheritedPhotoFrom": parent_city_entry["city"] if parent_city_entry else prov_entry["name"],
    }


def place_detail(place_store, dishes, products, customs=None, *, province="", city=""):
    """Return full editorial + live catalog details for any province or city/county."""
    prov_entry = _resolve_province(place_store, province)
    if not prov_entry:
        raise RequestError(404, "未找到对应的省级地方档案")

    pname = prov_entry["name"]
    dish_list = list(dishes.values()) if isinstance(dishes, dict) else list(dishes)
    admin_index = place_store["admin_index"]

    prov_dishes = [d for d in dish_list if d.get("province") == pname]
    prov_dishes.sort(key=_dish_sort_key)

    city_clean = (city or "").strip()
    prov_products = [p for p in products if p.get("province") == pname]
    prov_customs = [
        {
            "id": c["id"],
            "name": c["name"],
            "city": c.get("city", ""),
            "category": c.get("category", ""),
            "summary": c.get("summary", ""),
        }
        for c in (customs or [])
        if c.get("province") == pname
    ]

    if not city_clean or city_clean in (pname, prov_entry["fullName"]):
        stats = _archive_stats(prov_dishes)
        featured_cities, other_places = _build_sub_places(place_store, pname, prov_dishes)
        return {
            "scope": "province",
            "place": {
                "slug": prov_entry["slug"],
                "name": pname,
                "fullName": prov_entry["fullName"],
                "province": pname,
                "city": "",
                "region": prov_entry["region"],
                "curated": True,
                "tagline": prov_entry["tagline"],
                "overview": prov_entry["overview"],
                "foodCulture": prov_entry["foodCulture"],
                "flavorKeywords": prov_entry.get("flavorKeywords", []),
                "mustTry": prov_entry.get("mustTry", []),
                "bestSeason": prov_entry.get("bestSeason", ""),
                "image": prov_entry["image"],
                "imageCaption": prov_entry.get("imageCaption", ""),
                "photoSource": prov_entry.get("photoSource"),
            },
            "parentProvince": None,
            "parentCity": None,
            "stats": stats,
            "featuredCities": featured_cities,
            "otherPlaces": other_places,
            "subDistricts": [],
            "dishes": [_dish_compact(d) for d in prov_dishes],
            "products": prov_products,
            "customs": prov_customs[:16],
        }

    # Resolve city / county / district
    curated_city = (
        place_store["cities_by_key"].get((pname, city_clean))
        or place_store["cities_by_key"].get((pname, city_clean.lower()))
    )
    target_city = curated_city["city"] if curated_city else city_clean

    matched_dishes = [d for d in prov_dishes if _dish_matches_city(d, target_city, admin_index)]
    matched_dishes.sort(key=_dish_sort_key)

    known_admin = (pname, target_city) in place_store["admin_by_prov_name"]
    if not curated_city and not matched_dishes and not known_admin:
        # Check products or customs as last fallback before 404
        has_prod = any(p.get("city") == target_city for p in prov_products)
        if not has_prod:
            raise RequestError(404, f"暂未收录「{pname} · {city_clean}」的地方档案")

    stats = _archive_stats(matched_dishes)
    parent_city_name = ""
    parent_city_entry = None
    if not curated_city:
        parent_city_name = _parent_prefecture_for_name(place_store, pname, target_city, matched_dishes)
        if parent_city_name:
            parent_city_entry = place_store["cities_by_key"].get((pname, parent_city_name))

    if curated_city:
        profile = {
            "slug": curated_city["slug"],
            "name": curated_city["city"],
            "fullName": f"{pname} · {curated_city['city']}",
            "province": pname,
            "city": curated_city["city"],
            "region": prov_entry["region"],
            "curated": True,
            "tagline": curated_city["tagline"],
            "overview": curated_city["overview"],
            "foodCulture": curated_city["foodCulture"],
            "flavorKeywords": curated_city.get("flavorKeywords", []),
            "mustTry": [d["name"] for d in matched_dishes[:4]] or prov_entry.get("mustTry", []),
            "bestSeason": prov_entry.get("bestSeason", ""),
            "image": curated_city["image"],
            "imageCaption": curated_city.get("imageCaption", ""),
            "photoSource": curated_city.get("photoSource"),
        }
    else:
        profile = _synthesize_city_profile(
            prov_entry,
            target_city,
            matched_dishes,
            stats,
            parent_city_entry=parent_city_entry,
            parent_city_name=parent_city_name,
        )

    # Subordinate districts/counties if this is a prefecture city
    sub_counts = Counter(
        d.get("city") for d in matched_dishes
        if d.get("city") and d.get("city") != target_city
    )
    sub_districts = [{"city": name, "dishCount": cnt} for name, cnt in sub_counts.most_common(24)]

    # Local products (prioritize exact city match, then same province)
    city_products = [p for p in prov_products if p.get("city") == target_city or (parent_city_name and p.get("city") == parent_city_name)]
    other_prov_products = [p for p in prov_products if p not in city_products]
    ordered_products = city_products + other_prov_products

    city_customs = [c for c in prov_customs if c.get("city") == target_city] or prov_customs[:8]
    featured_cities, other_places = _build_sub_places(place_store, pname, prov_dishes, exclude_city=target_city)

    return {
        "scope": "city",
        "place": profile,
        "parentProvince": {
            "name": pname,
            "fullName": prov_entry["fullName"],
            "slug": prov_entry["slug"],
            "image": prov_entry["image"],
            "tagline": prov_entry["tagline"],
            "dishCount": len(prov_dishes),
        },
        "parentCity": (
            {
                "city": parent_city_name,
                "curated": bool(parent_city_entry),
                "image": parent_city_entry["image"] if parent_city_entry else prov_entry["image"],
            }
            if parent_city_name and parent_city_name != target_city else None
        ),
        "stats": stats,
        "featuredCities": featured_cities,
        "otherPlaces": other_places,
        "subDistricts": sub_districts,
        "dishes": [_dish_compact(d) for d in matched_dishes],
        "products": ordered_products,
        "customs": city_customs[:12],
    }
