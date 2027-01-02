"""Compose editable 图文详述 from the registry, local editorial notes and the illustrated atlas."""

from html import escape
import json
from pathlib import Path
import re


def _line(*parts):
    return " · ".join(str(part) for part in parts if part)


def _terms(values):
    return "、".join(values or [])


def _location(item, note, site=None):
    province, city = item["province"], item["city"]
    if city in (province + "省", province + "市"):
        city = None
    return _line(*dict.fromkeys((province, note.get("prefecture"), city, site)))


_CALENDAR = json.loads(Path(__file__).with_name("festival-foods.json").read_text(encoding="utf-8"))


def local_traditions():
    records = json.loads(Path(__file__).with_name("festival-traditions.json").read_text(encoding="utf-8"))
    dates = _CALENDAR["dates"]
    for record in records:
        record["dates"] = dates.get(record["when"], [])
        if "until" in record:
            record["ends"] = dates[record["until"]]
    return records


def _festival_index():
    index = {}
    for row in _CALENDAR["events"]:
        event = dict(row)
        key = event.pop("id")
        event["dates"] = _CALENDAR["dates"].get(event["when"], [])
        index.setdefault(key, []).append(event)
    return index


def _link(label, address):
    if not address:
        return escape(label)
    return f'<a href="{escape(address)}">{escape(label)}</a>'


def _illustration(image):
    src, columns, rows, index, caption = image
    y, x = divmod(index, columns)
    classes = f"re-tile re-grid-{columns}-{rows} re-x-{x} re-y-{y}"
    return (f'<figure class="re-figure re-archive-figure" data-size="medium">'
            f'<span class="{classes}"><img src="{escape(src)}" alt="{escape(caption)}" loading="lazy"></span>'
            f'<figcaption>{escape(caption)}</figcaption></figure>')


def _chapter(title, sections):
    # Keep research gaps visible without filling the article with empty paragraphs.
    result = [f"<h1>{title}</h1>"]
    for heading, fields in sections:
        available = [(name, body) for name, body in fields if body]
        if available:
            result.append(f"<h2>{heading}</h2>")
            for name, body in available:
                result.append(f"<h3>{name}</h3>{body}")
    missing = [name for _, fields in sections for name, body in fields if not body]
    if missing:
        result.append(f'<p class="re-gaps"><strong>待补资料</strong>　{_terms(missing)}</p>')
    return "".join(result)


def _article(item, note):
    a = item.get("archive", {})
    r = item.get("registry", {})
    name = item["name"]
    level = r.get("originalLevel") or item["level"]
    project = r.get("title") or (item["title"] if r.get("id") or item.get("related") else name)
    place = _location(item, note)
    pending = item.get("verified") == "待核实"
    inventory = item.get("verified") == "清单"
    state = {"清单": "特别行政区非遗清单有载", "公告": "已核对认定公告", "名录": "名录有载", "报道": "据公开报道收录",
             "待核实": "地方汇总线索，认定信息尚待核实"}.get(item.get("verified"), "国家级名录有载" if r.get("id") else "待核实")
    if item.get("related"):
        state = "关联示例，清单收录的是对应技艺" if inventory else "关联示例，名录认定针对关联项目"
    source = item.get("sourceTitle") or item["title"]
    sources = [(source, item.get("source"))] + [(ref["title"], ref["url"]) for ref in a.get("references", [])]
    if note.get("reference"):
        sources.append(note["reference"])
    refs = "".join(f"<li>{_link(label, url)}</li>" for label, url in sources)
    people = "".join(f'<li>{_link(p["name"], p.get("url"))} {escape(_line(p.get("ethnicity"), p.get("detail")))}</li>'
                     for p in a.get("people", []))

    def p(value):
        return f"<p>{escape(value)}</p>" if value else ""

    def prose(key):
        return p(note.get(key))

    def fields(**values):
        pairs = [f"<strong>{key}</strong>　{escape(str(val))}" for key, val in values.items() if val]
        return "<p>" + "<br>".join(pairs) + "</p>" if pairs else ""

    def numbered(values):
        return "<ol>" + "".join(f"<li>{escape(v)}</li>" for v in values) + "</ol>" if values else ""

    skills = [t for t in item["techniques"] if t not in ("习俗", "制作", "技艺")]
    ingredients = note.get('materials') or _terms(item['ingredients'])
    allergens = [label for label, pattern in [
        ("乳", "牛奶|羊奶|马奶|鲜奶|乳酪|奶油|牛乳"), ("蛋", "鸡蛋|鸭蛋|鹅蛋|蛋黄|蛋清"),
        ("花生", "花生"), ("大豆", "黄豆|大豆|豆浆|腐竹|豆腐"), ("小麦", "小麦|面粉"),
        ("鱼", "鱼"), ("甲壳类", "虾|蟹"), ("坚果", "核桃|杏仁|腰果|榛子|松子"),
    ] if re.search(pattern, ingredients)]
    caution = f"已列用料涉及{_terms(allergens)}，具体配料及交叉接触情况请向制作者确认。" if allergens else ""
    brief = note.get("overview") or a.get("overview") or item["summary"]
    craft = a.get("craft") or note.get("craft")
    if craft and brief.endswith(craft):
        craft = None
    recognition = fields(公布批次=r.get("batch"), 公布时间=note.get("published"),
                         申报地区或单位=r.get("applicant"), 认定单位=note.get("authority"))
    standard = _chapter("一、标准非遗档案", [
        ("名录与地域", [
            ("基础信息", fields(**({"关联项目": project, "项目级别": level} if item.get("related") else
                              {"项目名称": project, "非遗级别": level + ("（待核实）" if pending else "")}),
                            别名=note.get("alias"),
                            项目编号=r.get("code"), **{("清单序号" if inventory else "名录序号"): r.get("number")},
                            项目类别=a.get("category"), 饮食分类=item["category"])),
            ("认定信息", p(state if pending or inventory or item.get("related") else "") + recognition),
            ("地理信息", fields(收录地点=place, 发源地=note.get("originPlace"), 流传区域=a.get("distribution"))),
            ("项目概述", p(brief)),
        ]),
        ("沿革与手艺", [
            ("历史渊源", prose("history")),
            ("文化背景", fields(民族或社群=_terms(a.get("ethnicGroups"))) + p(a.get("culture")) + prose("background")),
            ("核心技艺", p(craft) + fields(技法=_terms(skills))),
            ("文化价值", prose("value")),
        ]),
        ("传承与保护", [
            ("传承谱系", fields(传承方式=_terms(a.get("modes"))) + prose("lineage")),
            ("代表性传承人", f"<ul>{people}</ul>" if people else ""),
            ("传承现状", prose("status")),
            ("保护措施", fields(保护单位=r.get("protectionUnit")) + prose("protection")),
            ("荣誉与成果", prose("honors")),
        ]),
        ("影像与出处", [
            ("影像档案", p("文首配图为 AI 生成示意图。" + ("本页另有项目视频。" if a.get("videoUrl") else ""))),
            ("参考资料", f"<ul>{refs}</ul>"),
            ("档案管理", fields(本站建档=note["created"], 图文整理=max("2026-12-14", note["created"], note.get("updated", "")), 资料来源=source, 认定核实=state)),
        ]),
    ])
    food = _chapter("二、非遗美食专项档案", [
        ("风味与物产", [
            ("美食简介", prose("flavor")),
            ("美食起源", prose("origin")),
            ("地域特色", prose("terroir")),
            ("原料组成", p(ingredients)),
        ]),
        ("制作与器具", [
            ("传统器具", prose("tools")),
            ("制作工艺", numbered(a.get("steps")) or fields(工序线索="、".join(skills)) or prose("process")),
            ("技艺秘诀", prose("keyPoints")),
            ("传统配方", prose("formula")),
            ("制作时长", prose("duration")),
        ]),
        ("餐桌与民俗", [
            ("食用方式", prose("tasting")),
            ("饮食习俗", prose("customs") + "".join(
                fields(节日=e["festival"], 传统节期=e["when"], 地点=e["place"], 应节食物=e["food"]) + p(e.get("note"))
                for e in item.get("festivals", []))),
            ("民间故事", prose("legend")),
            ("地域流派", prose("styles")),
            ("古今演变", prose("evolution")),
        ]),
        ("食用与体验", [
            ("营养与食用提示", prose("nutrition") + p(caution)),
            ("产业发展", prose("industry")),
            ("实地体验", prose("visit")),
        ]),
    ])
    caption = ("下文的风味与工序是同类食品的阅读参考，具体做法因地方和传承人而异。"
               if note.get("guide") else "风味与工艺为编辑导读。")
    caption += ("清单收录与代表性名录认定分别标注，收录情况请查阅所附清单。"
                if inventory else "认定信息以所附名录或公告为准。")
    return (f'<p class="re-byline">{escape(place)}　·　{escape(name)}</p>'
            + _illustration(note["art"])
            + f'<p class="re-caption">{caption}</p>'
            + standard + food)


def illustrated_catalog(dishes, sanitize):
    notes = json.loads(Path(__file__).with_name("archive-articles.json").read_text(encoding="utf-8"))
    guides = json.loads(Path(__file__).with_name("culinary-guides.json").read_text(encoding="utf-8"))
    catalog = {}
    festivals = _festival_index()
    for key, item in dishes.items():
        archive = item.get("archive", {})
        if key in notes and not archive.get("richContent"):
            note = notes[key]
            if "guide" in note:
                note = {**guides[note["guide"]], **note}
            terms = [note[field] for field in ("alias", "prefecture") if note.get(field)]
            # Food served at a festival is searchable without being an alias for the registered custom.
            terms.extend(note.get("keywords", []))
            if key in festivals:
                events = []
                for event in festivals[key]:
                    events.append({**event, "place": _location(item, note, event.get("site"))})
                    terms.extend((event["festival"], event["food"], event["when"]))
                    terms.extend(event.get("foodAliases", []))
                    if event.get("site"):
                        terms.append(event["site"])
                item = {**item, "festivals": events}
            item = {**item, "archiveDate": note["created"]}
            if item["category"] == "饮食习俗":
                # Preserve the editorial notes for the topic, without creating a food dossier.
                item["archive"] = archive
                if not note.get("guide") and note.get("flavor"):
                    item["customNote"] = note["flavor"]
            elif item["category"] != "传统工艺":
                html = sanitize(_article(item, note))
                item["archive"] = {**archive, "richContent": html, "richToc": True}
            if terms:
                item["searchTerms"] = list(dict.fromkeys(terms))
        catalog[key] = item
    return catalog
