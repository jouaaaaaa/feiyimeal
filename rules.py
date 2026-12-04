"""Deterministic scoring for the demonstrator's versioned teaching rules."""

from math import floor

RULESET_VERSION = 1
EXPLORATION_VERSION = 2
WORKSHOP_VERSION = 3
HEAT_NAMES = {1: "小火", 2: "中火", 3: "大火"}


def bounded(value, minimum, maximum):
    if type(value) is not int or not minimum <= value <= maximum:
        raise ValueError("数值超出关卡允许范围")
    return value


def ratio(points, parts, maximum):
    return floor(maximum * sum(points) / parts + 0.5)


def score_amounts(rules, amounts, feedback):
    amount_points = []
    for rule in rules:
        value = bounded(amounts[rule["id"]], 0, rule["max"])
        delta = value - rule["target"]
        within = abs(delta) <= rule["tolerance"]
        amount_points.append(1 if within else max(0, 1 - (abs(delta) - rule["tolerance"]) / max(1, rule["target"])))
        if not within:
            unit = rule.get("unit", "克")
            low = rule["target"] - rule["tolerance"]
            high = rule["target"] + rule["tolerance"]
            feedback.append(dict(stage="称量", text=f"{rule['name']}称了 {value} {unit}，练习范围是 {low}–{high} {unit}。"))
    return amount_points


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

    seasoning_points, heat_points = [], []
    feedback = []
    amount_points = score_amounts(recipe["amounts"], amounts, feedback)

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

def score_exploration(recipe, answers):
    if not isinstance(answers, dict):
        raise ValueError("缺少自由探索记录")
    amounts, actions = answers.get("amounts"), answers.get("actions")
    practice = ("prepared", "finished", "usedHeat")
    if (not isinstance(amounts, dict) or amounts.keys() != {rule["id"] for rule in recipe["amounts"]} or
            not isinstance(actions, list) or len(actions) > len(recipe["seasonings"]) or
            any(type(answers.get(key)) is not bool for key in practice)):
        raise ValueError("自由探索记录格式错误")
    expected = [rule["id"] for rule in recipe["seasonings"]]
    if any(not isinstance(key, str) or key not in expected for key in actions) or len(set(actions)) != len(actions):
        raise ValueError("烹调操作记录有误")

    feedback = []
    amount_points = score_amounts(recipe["amounts"], amounts, feedback)
    picked = {key: index for index, key in enumerate(actions)}
    order_points = []
    for index, rule in enumerate(recipe["seasonings"]):
        at = picked.get(rule["id"])
        order_points.append(0 if at is None else (1 if at == index else 0.5))
        if at is None:
            feedback.append(dict(stage="烹调", text=f"这次没有做「{rule['name']}」。"))
        elif at != index:
            feedback.append(dict(stage="烹调", text=f"参考顺序中，「{rule['name']}」在第 {index + 1} 步。"))

    cold = recipe.get("station") == "prep"
    technique = (15 if cold else 10) if answers["prepared"] else 0
    technique += 10 if answers["finished"] else 0
    if not answers["prepared"]:
        feedback.append(dict(stage="手法", text="可以先练一次切配、拌料或揉压。"))
    if not answers["finished"]:
        feedback.append(dict(stage="手法", text="试试在烹调台对已下料的食材完成一次收尾手法。"))
    if not cold:
        if answers["usedHeat"]:
            technique += 5
        else:
            feedback.append(dict(stage="手法", text="下料后可以开火、启用蒸锅或打开烤箱，再练一次锅里的操作。"))

    breakdown = {
        "amounts": ratio(amount_points, len(recipe["amounts"]), 35),
        "events": ratio(order_points, len(expected), 40),
        "technique": technique,
    }
    return dict(total=sum(breakdown.values()), breakdown=breakdown, feedback=feedback, mode="exploration")


def score_workshop(recipe, answers):
    if not isinstance(answers, dict):
        raise ValueError("缺少工坊练习记录")
    amounts, completed = answers.get("amounts"), answers.get("steps")
    steps = recipe["workshop"]
    expected = {step["id"]: index for index, step in enumerate(steps)}
    if (not isinstance(amounts, dict) or amounts.keys() != {rule["id"] for rule in recipe["amounts"]} or
            not isinstance(completed, list) or len(completed) > len(steps) or
            any(not isinstance(key, str) or key not in expected for key in completed) or
            len(set(completed)) != len(completed)):
        raise ValueError("工坊练习记录格式错误")

    feedback = []
    amount_points = score_amounts(recipe["amounts"], amounts, feedback)
    order_points = 0
    furthest = -1
    for key in completed:
        index = expected[key]
        if index < furthest:
            order_points += 0.5
            feedback.append(dict(stage="工序", text=f"「{steps[index]['name']}」要在「{steps[furthest]['name']}」之前。"))
        else:
            order_points += 1
            furthest = index

    done = set(completed)
    for step in steps:
        if step["id"] not in done:
            feedback.append(dict(stage="工序", text=f"这次没有完成「{step['name']}」。"))
    technique = [int(step["id"] in done) for step in steps if step["action"] != "put"]
    breakdown = {
        "amounts": ratio(amount_points, len(recipe["amounts"]), 35),
        "events": ratio([order_points], len(steps), 40),
        "technique": ratio(technique, len(technique), 25),
    }
    return dict(total=sum(breakdown.values()), breakdown=breakdown, feedback=feedback, mode="exploration")
