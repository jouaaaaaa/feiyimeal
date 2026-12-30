"""Refresh traditional festival dates from local Hong Kong Observatory T{year}c.txt tables."""

import argparse
from collections import defaultdict
from datetime import date, timedelta
import json
from pathlib import Path
import re


CALENDAR = Path(__file__).resolve().parents[1] / "data" / "festival-foods.json"


def calendar_days(folder, start, end):
    """Carry the lunar month across January 1. A leap month keeps its 閏 prefix."""
    month = ""
    for year in range(start - 1, end + 1):
        path = folder / f"T{year}c.txt"
        for row in path.read_text(encoding="utf-8-sig").splitlines():
            if not re.match(r"^\d{4}年", row):
                continue
            key, lunar, weekday, *terms = row.split()
            day = date(*map(int, re.findall(r"\d+", key)))
            if lunar.endswith("月"):
                month = lunar.replace("十二月", "腊月")
                lunar = "初一"
            if year < start:
                continue
            yield "公历" + key.split("年")[1], day
            yield "农历" + month + lunar, day
            if terms:
                yield terms[0].replace("種", "种"), day
                if terms[0] == "清明":
                    for offset, label in ((7, "第七天"), (9, "第九天"), (10, "第十天")):
                        yield "清明后" + label, day + timedelta(days=offset)
            if month + lunar == "正月初一":
                yield "除夕", day - timedelta(days=1)
                yield "除夕前一日", day - timedelta(days=2)


def build(folder, start, end):
    source = json.loads(CALENDAR.read_text(encoding="utf-8"))
    dates = defaultdict(list)
    for label, day in calendar_days(folder, start, end):
        if label in source["dates"]:
            dates[label].append(day.isoformat())
    for label in source["dates"]:
        if [int(day[:4]) for day in dates[label]] != list(range(start, end + 1)):
            raise ValueError(f"请核对 {label} 的逐年日期，不能缺年或重复")

    def encode(value):
        return json.dumps(value, ensure_ascii=False)

    rows = [f"    {encode(k)}: {encode(v)}" for k, v in sorted(dates.items(), key=lambda pair: pair[1][0])]
    events = ["    " + encode(event) for event in source["events"]]
    return '{\n  "dates": {\n' + ",\n".join(rows) + '\n  },\n  "events": [\n' + ",\n".join(events) + "\n  ]\n}\n"


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("folder", type=Path, help="directory including the preceding year's table")
    parser.add_argument("--start", type=int, default=2025)
    parser.add_argument("--end", type=int, default=2032)
    args = parser.parse_args()
    if args.start > args.end:
        parser.error("--start must not exceed --end")
    CALENDAR.write_text(build(args.folder, args.start, args.end), encoding="utf-8")
