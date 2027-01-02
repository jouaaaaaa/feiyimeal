"""Resolve references to published local observances without treating them as dishes."""

from calendar import monthrange
from datetime import date, timedelta
import re


_FESTIVE = re.compile(r"节日|节庆|节俗|节令|节期|传统节|民族节|什么节|哪些节|过节|过年|赶集|食俗|民俗|习俗|风俗|庙会|灯会|歌会|祭典|节气|哪天过")
_FOLLOW = re.compile(r"^(?:那|它|这|还有|再|其中|第[一二三四五六1-6]|换|明年|今年|去年|上个月|下个月|几[月号]|什么时候|在哪|哪里|吃什么|有什么|(?:到|去|在)?当地|20\d\d年|\d{1,2}月)")
_FOOD = re.compile(r"吃|饭|点心|美食|食俗|食物|小吃|喝|饮食")
_COOK = re.compile(r"做法|怎么做|怎么煮|怎么炒|教我做|做菜|跟着学|食谱|备料|食材|烹饪(?!技艺与食俗)|制作步骤|下厨|过敏|不耐受")
_SPECIAL = {"中秋博饼": "中秋节", "博饼": "中秋节", "查白": "查白歌节", "姊妹饭": "苗族姊妹节",
            "姐妹节": "苗族姊妹节", "姊妹节": "苗族姊妹节", "泼水节": "傣族泼水节",
            "火把节": "彝族火把节", "那达慕大会": "那达慕", "过年": "春节"}
_MORE = re.compile(r"换一|换几|再来|还有别|还有吗|再推荐")
_HEADING = re.compile(r"\*\*([^*\n]+)\*\* · ([^\n]+)")
_MONTHS = "一 二 三 四 五 六 七 八 九 十 十一 十二".split()
_LUNAR_DAYS = ("初一 初二 初三 初四 初五 初六 初七 初八 初九 初十 十一 十二 十三 十四 十五 "
               "十六 十七 十八 十九 二十 廿一 廿二 廿三 廿四 廿五 廿六 廿七 廿八 廿九 三十").split()


def _lunar_label(text):
    """Normalize a requested traditional date without inventing a conversion."""
    match = re.search(r"农历(正|冬|腊|[一二三四五六七八九十]{1,2}|\d{1,2})月([初廿一二三四五六七八九十]{1,3}|\d{1,2})?", text)
    if not match:
        return ""
    month, day = match[1], match[2] or ""
    if month.isdigit():
        if not 1 <= int(month) <= 12:
            raise ValueError
        month = _MONTHS[int(month) - 1]
    month = {"一": "正", "冬": "十一", "十二": "腊"}.get(month, month)
    if day.isdigit():
        if not 1 <= int(day) <= 30:
            raise ValueError
        day = _LUNAR_DAYS[int(day) - 1]
    if len(day) == 3:
        day = day.replace("二十", "廿")
    return "农历" + month + "月" + day


def _entries(dishes, calendar):
    for event in calendar["traditions"]:
        yield {**event, "kind": "tradition"}
    for kind, items in (("custom", calendar["customs"]), ("food", dishes)):
        for item in items.values():
            events = item.get("festivals", [])
            if not events and kind == "custom":
                events = [{"festival": item["name"], "when": "依当地生活礼俗", "dates": [],
                           "food": item.get("tastes"), "foodKind": "食俗举例",
                           "place": " · ".join(dict.fromkeys([item["province"], item["city"]]))}]
            for event in events:
                yield {**event, "id": item["id"], "kind": kind, "province": item["province"],
                       "project": item["name"], "communities": item.get("communities", []),
                       "story": item.get("archive", {}).get("culture") or item.get("customNote") or item.get("summary", "")}


def _places(event):
    names = {event["province"]}
    for part in event["place"].split(" · ")[1:]:
        name = re.sub(r"(自治州|自治县|地区|市|区|盟|县|旗|村)$", "", part)
        for token in (name, re.split("布依族|土家族|哈尼族|苗族|壮族|彝族|傣族|藏族|侗族|瑶族|白族", name)[0]):
            if len(token) >= 2:
                names.add(token)
    return names


def _window(text, today):
    """A missing year means the next occurrence. Gregorian month filters are inclusive."""
    explicit = re.search(r"(?<!\d)(20\d{2})(?!\d)", text)
    year = int(explicit[1]) if explicit else None
    if not year:
        year = next((today.year + n for word, n in (("今年", 0), ("明年", 1), ("去年", -1))
                     if word in text), None)
    if "今天" in text or "明天" in text:
        day = today + timedelta(days=int("明天" in text))
        return day.year, day.isoformat(), day.isoformat()
    if "最近" in text or "近期" in text:
        return None, today.isoformat(), (today + timedelta(days=30)).isoformat()
    month = re.search(r"(?<!农历)(?<!\d)(\d{1,2})月(?:(\d{1,2})[日号])?", text)
    if not month:
        month = re.search(r"20\d\d[-/](\d{1,2})[-/](\d{1,2})(?!\d)", text)
    chinese = re.search(r"(?<![闰正腊])([一二三四五六七八九十]{1,2})月(?![初一二三四五六七八九十])", text)
    relative = next((n for w, n in (("下个月", 1), ("本月", 0), ("这个月", 0), ("上个月", -1))
                     if w in text), None)
    if relative is not None:
        year, offset = divmod(today.year * 12 + today.month - 1 + relative, 12)
        m, d = offset + 1, None
    elif month:
        m, d = int(month[1]), int(month[2]) if month[2] else None
        year = year or today.year
    elif chinese and chinese[1] in _MONTHS and "农历" not in text:
        m, d = _MONTHS.index(chinese[1]) + 1, None
        year = year or today.year
    else:
        return year, "", ""
    first = date(year, m, d if d is not None else 1)
    last = first if d is not None else first.replace(day=monthrange(year, m)[1])
    return year, first.isoformat(), last.isoformat()


def _dates(row, today, year, first, last):
    for start, end in zip(row["dates"], row.get("ends", row["dates"])):
        if first:
            if first <= end and start <= last:
                return start, end
        elif (year and int(start[:4]) == year) or (not year and end >= today.isoformat()):
            return start, end
    return "", ""


def _filters(text, names, regions, communities):
    keys = [key for key in names if key in text]
    topics = {target for key in keys if not any(key != k and key in k for k in keys)
              for target in names[key]}
    locations = {loc for loc in regions if loc in text}
    # In 黔东南苗族侗族自治州 the ethnic groups are part of the geographic name.
    group_text = re.sub(r"(?:[^族]{1,4}族)+自治[州县区旗]", "", text)
    groups = {name for name in communities if name in group_text}
    return topics, locations, groups


def _answer(text):
    return {"mode": "archive", "sources": [], "answer": text}


def lookup(question, history, dishes, calendar, today):
    """Select a bounded set of trusted references. The client joins these to its public catalog."""
    if _COOK.search(question) or re.search(r"门店|哪家|餐馆|店铺|营业时间|比较.*做法", question):
        return None
    question = re.sub(r"\s+", "", question)
    previous = [re.sub(r"\s+", "", turn["content"]) for turn in history if turn["role"] == "user"]
    follow = previous and (_FOLLOW.search(question) or len(question) <= 7 and question.endswith(("呢", "呢？")))
    rows = list(_entries(dishes, calendar))
    # A project such as 赛龙舟 can be filed under different festivals by locality.
    names = {key: {name} for key, name in _SPECIAL.items()}
    regions, communities, foods = set(), set(), set()
    provinces = {r["province"] for r in rows}
    for row in rows:
        name = row["festival"]
        names.setdefault(name, set()).add(name)
        if name.endswith("节") and len(name) > 2:
            names.setdefault(name[:-1], set()).add(name)
        for group in row.get("communities", []):
            short = name.removeprefix(group)
            if len(short) >= 2 and short != name:
                names.setdefault(short, set()).add(name)
        if row["kind"] != "food":
            names.setdefault(row["project"], set()).add(name)
        regions.update(_places(row))
        communities.update(row.get("communities", []))
        foods.update(x for x in (row.get("food") or "").split("、") if len(x) >= 2)
        foods.update(row.get("foodAliases", ()))
    topics, locations, groups = _filters(question, names, regions, communities)
    new_subject = bool(topics or locations or groups or _FESTIVE.search(question))
    time_query = question
    food_intent = bool(_FOOD.search(question))
    query = question
    last_reply = next((h["content"] for h in reversed(history) if h["role"] == "assistant"), "")
    headings = _HEADING.findall(last_reply)
    if follow and not topics and not _FESTIVE.search(question):
        if any(d["name"] in question for d in dishes.values()) or re.search("路线|行程|换一道|其他美食|美食档案", question):
            return None
        for old in reversed(previous):
            old_topics, old_locations, old_groups = _filters(old, names, regions, communities)
            locations = locations or old_locations
            groups = groups or old_groups
            if old_topics or _FESTIVE.search(old):
                topics = old_topics
                query = old + " " + question
                food_intent |= bool(_FOOD.search(old))
                if not re.search(r"20\d{2}|今年|明年|去年|月|今天|明天|近期|最近", question):
                    time_query = old
                break
            if not _FOLLOW.search(old) and not old.endswith(("呢", "呢？", "呢?")):
                return None
    reverse = any(x in query for x in foods) and re.search("什么时候吃|什么时候喝|哪天吃|何时吃|几月吃|什么节吃", query)
    if not topics and not _FESTIVE.search(query) and "农历" not in query and not reverse:
        if re.search(r"[\u4e00-\u9fa5]{2}节(?:吃什么|在哪|什么时候|是哪天)", question):
            return _answer("站内食历暂时没有找到这个节日。可以试试当地的叫法或换一个地名。")
        return None
    # A named dish with an incidental holiday in its name still belongs to the food guide.
    if not _FESTIVE.search(question) and not re.search("哪天|几月|什么时候|日期|吃什么|有何关系", question) and any(
            d["name"] in question and any(name in d["name"] for name in topics) for d in dishes.values()):
        return None
    for name in topics:
        # 热贡六月会 is a name, not a filter for Gregorian June.
        time_query = time_query.replace(name, "")
    try:
        lunar = _lunar_label(time_query)
        year, first, last = _window(time_query, today)
    except ValueError:
        return _answer("这个日期不存在，请核对一下月份和日期。")
    years = {int(day[:4]) for row in rows for day in row["dates"]}
    if years and year and year not in years:
        return _answer(f"站内食历只换算了 {min(years)} 至 {max(years)} 年的公历日期，请换一个年份查询。")

    selected = None
    index = re.search(r"第([一二三四五六1-6])(?:个|项|条|场)", question)
    if follow and index and headings:
        n = int(index[1]) if index[1].isdigit() else "一二三四五六".index(index[1]) + 1
        if n > len(headings):
            return _answer("上次的推荐里没有这一项。可以告诉我想了解的节日名称。")
        selected = headings[n - 1]
    elif follow and len(headings) == 1 and not _MORE.search(question) and not new_subject:
        selected = headings[0]
    # Do not read 丹麻 + 花儿会 as a request for 麻花.
    food_text = query
    for name in sorted(topics | locations, key=len, reverse=True):
        food_text = food_text.replace(name, " ")
    mentioned = {x for x in foods if x in food_text}
    # A shorter name such as 糯米饭 shouldn't match every rice dish when 五色糯米饭 was requested.
    mentioned = {x for x in mentioned if not any(x != y and x in y for y in mentioned)}
    province_filter, local_filter = locations & provinces, locations - provinces
    choices = []
    for row in rows:
        if topics and row["festival"] not in topics:
            continue
        if lunar and not row["when"].startswith(lunar):
            continue
        if "赛龙舟" in query and row["project"] != "赛龙舟":
            continue
        key = row["festival"], row["place"]
        if (selected and key != selected) or (_MORE.search(question) and key in headings):
            continue
        if province_filter and row["province"] not in province_filter:
            continue
        if local_filter and not local_filter.intersection(_places(row)):
            continue
        if mentioned and not any(x in (row.get("food") or "") or x in row.get("foodAliases", ()) for x in mentioned):
            continue
        if mentioned and not topics and row.get("foodKind") in ("当地风味", "仪式用食") and not re.search("风味|仪式|供品", query):
            continue
        if "少数民族" in query and not row.get("communities"):
            continue
        if groups and not groups.intersection(row.get("communities", [])):
            continue
        if ("食俗" in query or "饮食习俗" in query) and not topics and row["kind"] != "custom":
            continue
        if not topics and row["when"] == "依当地生活礼俗" and not re.search("俗|礼|饮食", query):
            continue
        start, end = _dates(row, today, year, first, last)
        if first and not start:
            continue
        specificity = max((len(x) for x in (row["project"], row.get("food"), row.get("site"))
                           if x and x in query), default=0)
        if "博饼" in query and "博饼" not in row["project"]:
            continue
        if "食山头" in query and "食山头" not in row["project"]:
            continue
        rank = (-specificity, food_intent and row.get("foodKind") in ("当地风味", "仪式用食"),
                row["festival"] == "春节" and row["when"] != "农历正月初一",
                start or "9999", row.get("foodKind") == "时令吃法", row["kind"] == "food")
        choices.append((rank, start, end, row))

    if not choices:
        return _answer("这组条件下没有查到" + ("能确定公历日期的" if first else "从这天开始的" if lunar else "") +
                       "节俗记录。可以放宽地区或月份再查，有些村寨的节期要看当地安排。")
    choices.sort(key=lambda x: x[0])
    # Show a variety of festivals before repeating another locality of the same one.
    if not topics:
        seen = set()
        ordered = []
        for item in choices:
            if item[3]["festival"] not in seen:
                ordered.append(item)
                seen.add(item[3]["festival"])
        choices = ordered
    lines, refs = [], []
    for _, start, end, row in choices[:6]:
        name = row["festival"]
        period = row["when"] + ("至" + row["until"].removeprefix("农历").removeprefix("公历") if row.get("until") else "")
        if start:
            period += "（" + start + (" 至 " + end if end != start else "") + "）"
        label = row.get("foodKind", "节日食物")
        if label == "当地风味":
            label = "未查到固定节食，当地风味可了解"
        detail = f"{label} · {row['food']}。" if row.get("food") else ""
        if len(choices) <= 3:
            detail += row.get("note", "")
            if not food_intent or not row.get("note"):
                detail += row.get("story", "")[:120]
        lines.append(f"**{name}** · {row['place']}\n{period}。{detail}")
        refs.append({key: row[key] for key in ("id", "kind", "festival", "when", "province")} |
                    {"year": str(year or start[:4] or today.year)})
    if re.search("素食|吃素|忌口|不吃|不喝|清真|不辣", query):
        lines.append("这里介绍的是地方食俗，具体配料和做法请向主人或店家核实。")
    if any(row[3]["when"] != "依当地生活礼俗" for row in choices[:6]):
        lines.append("以上是传统节期，出行前请向当地文旅部门确认当年会期和开放安排。")
    return {**_answer("\n\n".join(lines)), "layout": "root = Col([Festivals()])", "festivals": refs}
