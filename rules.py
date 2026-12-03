"""Deterministic scoring for the demonstrator's versioned teaching rules."""

from math import floor

RULESET_VERSION = 1
HEAT_NAMES = {1: "小火", 2: "中火", 3: "大火"}


def bounded(value, minimum, maximum):
    if type(value) is not int or not minimum <= value <= maximum:
        raise ValueError("数值超出关卡允许范围")
    return value


def ratio(points, parts, maximum):
    return floor(maximum * sum(points) / parts + 0.5)


def score(recipe, answers):
    if not isinstance(answers, dict):
        raise ValueError("缺少关卡作答")
    amounts, events, heat = (answers.get(key) for key in ("amounts", "events", "heat"))
    if not isinstance(amounts, dict) or not isinstance(events, list) or not isinstance(heat, dict):
        raise ValueError("关卡作答格式错误")
    for supplied, rules in ((amounts, recipe["amounts"]), (heat, recipe["heat"])):
        if supplied.keys() != {rule["id"] for rule in rules}:
            raise ValueError("称量或火候设定未完成")
    if len(events) > len(recipe["seasonings"]):
        raise ValueError("操作次数超出限制")

    actual = {}
    last_time = -1
    seasoning_ids = {rule["id"] for rule in recipe["seasonings"]}
    for index, event in enumerate(events):
        if not isinstance(event, dict) or not isinstance(event.get("id"), str):
            raise ValueError("投放记录格式错误")
        key, timestamp = event["id"], bounded(event.get("time"), 0, recipe["duration"])
        if key not in seasoning_ids or key in actual or timestamp < last_time:
            raise ValueError("投放记录必须按时间排序且每种材料只能投入一次")
        actual[key] = (index, timestamp)
        last_time = timestamp

    amount_points, seasoning_points, heat_points = [], [], []
    feedback = []
    for rule in recipe["amounts"]:
        value = bounded(amounts[rule["id"]], 0, rule["max"])
        delta = value - rule["target"]
        within = abs(delta) <= rule["tolerance"]
        amount_points.append(1 if within else max(0, 1 - (abs(delta) - rule["tolerance"]) / max(1, rule["target"])))
        if not within:
            unit = rule.get("unit", "克")
            low = rule["target"] - rule["tolerance"]
            high = rule["target"] + rule["tolerance"]
            feedback.append(dict(stage="称量", text=f"{rule['name']}称了 {value} {unit}，练习范围是 {low}–{high} {unit}。"))

    for index, rule in enumerate(recipe["seasonings"]):
        hit = actual.get(rule["id"])
        if hit is None:
            seasoning_points.append(0)
            feedback.append(dict(stage="投放", text=f"漏掉了「{rule['name']}」这一步。"))
            continue
        ordered = hit[0] == index
        on_time = rule["start"] <= hit[1] <= rule["end"]
        seasoning_points.append(0.5 * (ordered + on_time))
        if not ordered:
            feedback.append(dict(stage="投放", text=f"「{rule['name']}」应放在第 {index + 1} 步。"))
        if not on_time:
            feedback.append(dict(stage="投放", text=f"「{rule['name']}」在第 {hit[1]} 秒操作，练习窗口是 {rule['start']}–{rule['end']} 秒。"))

    for rule in recipe["heat"]:
        choice = heat[rule["id"]]
        if not isinstance(choice, dict):
            raise ValueError("火候设定格式错误")
        level = bounded(choice.get("level"), 1, 3)
        seconds = bounded(choice.get("seconds"), 1, 60)
        right_level = level == rule["level"]
        right_time = abs(seconds - rule["seconds"]) <= rule["tolerance"]
        heat_points.append(0.5 * (right_level + right_time))
        if not right_level or not right_time:
            low = rule["seconds"] - rule["tolerance"]
            high = rule["seconds"] + rule["tolerance"]
            feedback.append(dict(stage="火候", text=f"「{rule['name']}」练习设置为{HEAT_NAMES[rule['level']]}、{low}–{high} 秒。"))

    categories = {
        "amounts": ratio(amount_points, len(recipe["amounts"]), 35),
        "events": ratio(seasoning_points, len(recipe["seasonings"]), 35),
        "heat": ratio(heat_points, len(recipe["heat"]), 30),
    }
    return dict(total=sum(categories.values()), breakdown=categories, feedback=feedback)
