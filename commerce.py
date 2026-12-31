"""E-commerce recommendations, user shipping addresses, and purchase orders."""

from datetime import datetime, timedelta, timezone
import json
import re
import secrets
import unicodedata

from community import RequestError, now_text, page_result, PAGE_SIZE

BEIJING = timezone(timedelta(hours=8))

SCHEMA = """
CREATE TABLE IF NOT EXISTS user_addresses (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    recipient TEXT NOT NULL,
    phone TEXT NOT NULL,
    province TEXT NOT NULL,
    city TEXT NOT NULL,
    district TEXT NOT NULL DEFAULT '',
    detail TEXT NOT NULL,
    postal_code TEXT NOT NULL DEFAULT '',
    tag TEXT NOT NULL DEFAULT '',
    is_default INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS user_addresses_user
    ON user_addresses(user_id, is_default DESC, updated_at DESC, id DESC);

CREATE TABLE IF NOT EXISTS shop_orders (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    order_no TEXT NOT NULL UNIQUE,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    status TEXT NOT NULL CHECK(status IN ('pending_ship', 'shipped', 'completed', 'cancelled')),
    items_json TEXT NOT NULL,
    address_json TEXT NOT NULL,
    subtotal_cents INTEGER NOT NULL,
    discount_cents INTEGER NOT NULL DEFAULT 0,
    shipping_cents INTEGER NOT NULL DEFAULT 0,
    total_cents INTEGER NOT NULL,
    coupon_label TEXT NOT NULL DEFAULT '',
    payment_method TEXT NOT NULL DEFAULT 'alipay',
    buyer_note TEXT NOT NULL DEFAULT '',
    tracking_no TEXT NOT NULL DEFAULT '',
    carrier TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS shop_orders_user
    ON shop_orders(user_id, created_at DESC, id DESC);
"""

ADDRESS_TAGS = frozenset({"", "家", "公司", "学校", "其他"})
MAX_ADDRESSES = 20
ORDER_STATUSES = ("pending_ship", "shipped", "completed", "cancelled")
PAYMENT_METHODS = frozenset({"alipay", "wechat", "balance"})
ORDER_NO_RE = re.compile(r"XW[0-9]{14}[A-F0-9]{6}")
PHONE_RE = re.compile(r"^(?:1[3-9][0-9]{9}|(?:\+?852|\+?853|\+?886)[0-9]{7,10})$")
POSTAL_RE = re.compile(r"^[0-9A-Za-z-]{0,12}$")

PLATFORM_COUPONS = {
    "c-5": {"id": "c-5", "label": "满39减5", "minAmount": 39, "discount": 5},
    "c-10": {"id": "c-10", "label": "满99减10", "minAmount": 99, "discount": 10},
    "c-25": {"id": "c-25", "label": "满199减25", "minAmount": 199, "discount": 25},
}

DISH_TO_SHOP_CATEGORY = {
    "米粉": "米粉面点",
    "面点": "米粉面点",
    "粉丝": "米粉面点",
    "茶饮": "茗茶饮品",
    "酿酒": "茗茶饮品",
    "菜肴": "地方菜肴",
    "腌制与酿造": "腌腊酱味",
    "醋与酱油": "腌腊酱味",
    "糕点": "糕点蜜饯",
    "糖与蜜饯": "糕点蜜饯",
    "乳制品": "糕点蜜饯",
}


def load_products(path):
    items = json.loads(path.read_text(encoding="utf-8"))
    by_id = {}
    for item in items:
        by_id[item["id"]] = item
    return items, by_id


def _clean_text(value, field, *, min_len=0, max_len=120):
    if value is None:
        value = ""
    if not isinstance(value, str):
        raise RequestError(400, f"{field}格式无效")
    cleaned = unicodedata.normalize("NFC", value.strip())
    if any(unicodedata.category(ch).startswith("C") for ch in cleaned):
        raise RequestError(400, f"{field}不能包含控制字符")
    if len(cleaned) < min_len:
        raise RequestError(400, f"请填写{field}")
    if len(cleaned) > max_len:
        raise RequestError(400, f"{field}最多 {max_len} 个字符")
    return cleaned


def _validate_address_payload(body):
    if not isinstance(body, dict):
        raise RequestError(400, "收货地址数据格式无效")
    recipient = _clean_text(body.get("recipient"), "收货人姓名", min_len=1, max_len=32)
    raw_phone = body.get("phone", "")
    if not isinstance(raw_phone, str):
        raise RequestError(400, "请输入有效的收货人手机号")
    phone = re.sub(r"[\s-]+", "", raw_phone.strip())
    if not PHONE_RE.fullmatch(phone):
        raise RequestError(400, "请输入有效的收货人手机号（11 位大陆手机号或港澳台号码）")
    province = _clean_text(body.get("province"), "所在省份", min_len=2, max_len=32)
    city = _clean_text(body.get("city"), "所在城市", min_len=2, max_len=32)
    district = _clean_text(body.get("district", ""), "所在区县", min_len=0, max_len=32)
    detail = _clean_text(body.get("detail"), "详细地址", min_len=2, max_len=120)
    postal_code = _clean_text(body.get("postalCode", ""), "邮政编码", min_len=0, max_len=12)
    if postal_code and not POSTAL_RE.fullmatch(postal_code):
        raise RequestError(400, "邮政编码格式无效")
    tag = body.get("tag", "")
    if not isinstance(tag, str) or tag not in ADDRESS_TAGS:
        raise RequestError(400, "地址标签仅支持：家、公司、学校、其他")
    is_default = bool(body.get("isDefault", False))
    return {
        "recipient": recipient,
        "phone": phone,
        "province": province,
        "city": city,
        "district": district,
        "detail": detail,
        "postal_code": postal_code,
        "tag": tag,
        "is_default": 1 if is_default else 0,
    }


def _address_dict(row):
    return {
        "id": row["id"],
        "recipient": row["recipient"],
        "phone": row["phone"],
        "province": row["province"],
        "city": row["city"],
        "district": row["district"],
        "detail": row["detail"],
        "postalCode": row["postal_code"],
        "tag": row["tag"],
        "isDefault": bool(row["is_default"]),
        "createdAt": row["created_at"],
        "updatedAt": row["updated_at"],
    }


def list_addresses(db, user_id):
    rows = db.execute(
        """SELECT id, recipient, phone, province, city, district, detail, postal_code,
                  tag, is_default, created_at, updated_at
           FROM user_addresses WHERE user_id=?
           ORDER BY is_default DESC, updated_at DESC, id DESC""",
        (user_id,),
    ).fetchall()
    return [_address_dict(row) for row in rows]


def create_address(db, user_id, body):
    count = db.execute("SELECT count(*) FROM user_addresses WHERE user_id=?", (user_id,)).fetchone()[0]
    if count >= MAX_ADDRESSES:
        raise RequestError(400, f"最多可保存 {MAX_ADDRESSES} 个收货地址")
    data = _validate_address_payload(body)
    if count == 0:
        data["is_default"] = 1
    if data["is_default"]:
        db.execute("UPDATE user_addresses SET is_default=0 WHERE user_id=?", (user_id,))
    ts = now_text()
    cur = db.execute(
        """INSERT INTO user_addresses
           (user_id, recipient, phone, province, city, district, detail, postal_code, tag, is_default, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
        (
            user_id, data["recipient"], data["phone"], data["province"], data["city"],
            data["district"], data["detail"], data["postal_code"], data["tag"],
            data["is_default"], ts, ts,
        ),
    )
    row = db.execute("SELECT * FROM user_addresses WHERE id=?", (cur.lastrowid,)).fetchone()
    return {"address": _address_dict(row), "addresses": list_addresses(db, user_id)}


def manage_address(db, user_id, addr_id, body):
    if not isinstance(body, dict):
        raise RequestError(400, "请求格式无效")
    existing = db.execute(
        "SELECT * FROM user_addresses WHERE id=? AND user_id=?", (addr_id, user_id)
    ).fetchone()
    if existing is None:
        raise RequestError(404, "未找到该收货地址")
    action = body.get("action", "update")
    ts = now_text()
    if action == "set_default":
        db.execute("UPDATE user_addresses SET is_default=0 WHERE user_id=?", (user_id,))
        db.execute("UPDATE user_addresses SET is_default=1, updated_at=? WHERE id=? AND user_id=?", (ts, addr_id, user_id))
        row = db.execute("SELECT * FROM user_addresses WHERE id=?", (addr_id,)).fetchone()
        return {"address": _address_dict(row), "addresses": list_addresses(db, user_id)}
    if action == "delete":
        was_default = bool(existing["is_default"])
        db.execute("DELETE FROM user_addresses WHERE id=? AND user_id=?", (addr_id, user_id))
        if was_default:
            nxt = db.execute(
                "SELECT id FROM user_addresses WHERE user_id=? ORDER BY updated_at DESC, id DESC LIMIT 1",
                (user_id,),
            ).fetchone()
            if nxt:
                db.execute("UPDATE user_addresses SET is_default=1 WHERE id=?", (nxt["id"],))
        return {"deleted": addr_id, "addresses": list_addresses(db, user_id)}
    if action != "update":
        raise RequestError(400, "不支持的地址操作")
    data = _validate_address_payload(body)
    if data["is_default"]:
        db.execute("UPDATE user_addresses SET is_default=0 WHERE user_id=?", (user_id,))
    elif existing["is_default"]:
        # Ensure at least one address remains default if this is the only address.
        others = db.execute(
            "SELECT id FROM user_addresses WHERE user_id=? AND id<>? ORDER BY updated_at DESC, id DESC LIMIT 1",
            (user_id, addr_id),
        ).fetchone()
        if others is None:
            data["is_default"] = 1
        else:
            db.execute("UPDATE user_addresses SET is_default=1 WHERE id=?", (others["id"],))
    db.execute(
        """UPDATE user_addresses
           SET recipient=?, phone=?, province=?, city=?, district=?, detail=?,
               postal_code=?, tag=?, is_default=?, updated_at=?
           WHERE id=? AND user_id=?""",
        (
            data["recipient"], data["phone"], data["province"], data["city"], data["district"],
            data["detail"], data["postal_code"], data["tag"], data["is_default"], ts,
            addr_id, user_id,
        ),
    )
    row = db.execute("SELECT * FROM user_addresses WHERE id=?", (addr_id,)).fetchone()
    return {"address": _address_dict(row), "addresses": list_addresses(db, user_id)}


def list_products(products, *, q="", category="", province="", sort="recommend"):
    q = (q or "").strip().lower()[:60]
    category = (category or "").strip()
    province = (province or "").strip()
    result = []
    for p in products:
        if category and p["category"] != category:
            continue
        if province and p["province"] != province:
            continue
        if q:
            hay = " ".join([
                p["title"], p["subtitle"], p["province"], p["city"],
                p["category"], p["shopName"], " ".join(p.get("tags", [])),
            ]).lower()
            if not all(tok in hay for tok in q.split()):
                continue
        result.append(p)
    if sort == "sales":
        result.sort(key=lambda x: (-x["monthlySales"], x["price"]))
    elif sort == "price_asc":
        result.sort(key=lambda x: (x["price"], -x["monthlySales"]))
    elif sort == "price_desc":
        result.sort(key=lambda x: (-x["price"], -x["monthlySales"]))
    elif sort == "rating":
        result.sort(key=lambda x: (-x["rating"], -x["reviewCount"], -x["monthlySales"]))
    else:
        result.sort(key=lambda x: (-x["monthlySales"] * 0.6 - x["reviewCount"] * 1.2, x["id"]))
    categories = []
    for p in products:
        if p["category"] not in categories:
            categories.append(p["category"])
    provinces = sorted({p["province"] for p in products})
    return {"products": result, "categories": categories, "provinces": provinces, "total": len(result)}


def recommend_products(products, dishes, *, db=None, user_id=None, dish_id="", recent_ids=None, exclude_id="", limit=8):
    limit = max(1, min(len(products), int(limit or 8)))
    recent_ids = [r for r in (recent_ids or []) if isinstance(r, str) and r in dishes][:12]
    current_dish = dishes.get(dish_id) if dish_id else None

    hometown_dish_id = None
    supported_dish_ids = set()
    ordered_provinces = set()
    ordered_product_ids = set()
    if db is not None and user_id is not None:
        ht = db.execute("SELECT dish FROM hometown_dishes WHERE user_id=?", (user_id,)).fetchone()
        if ht:
            hometown_dish_id = ht["dish"]
        for row in db.execute(
            "SELECT dish FROM dish_support WHERE user_id=? ORDER BY id DESC LIMIT 20", (user_id,)
        ):
            supported_dish_ids.add(row["dish"])
        for row in db.execute("SELECT dish FROM favorites WHERE user_id=? LIMIT 30", (user_id,)):
            supported_dish_ids.add(row["dish"])
        for row in db.execute(
            "SELECT items_json FROM shop_orders WHERE user_id=? AND status<>'cancelled' ORDER BY id DESC LIMIT 10",
            (user_id,),
        ):
            try:
                for it in json.loads(row["items_json"]):
                    if it.get("productId"):
                        ordered_product_ids.add(it["productId"])
                    if it.get("province"):
                        ordered_provinces.add(it["province"])
            except ValueError:
                pass

    recent_provinces = {dishes[r]["province"] for r in recent_ids if r in dishes}
    recent_categories = {DISH_TO_SHOP_CATEGORY.get(dishes[r].get("category", ""), "") for r in recent_ids if r in dishes} - {""}
    supported_provinces = {dishes[d]["province"] for d in supported_dish_ids if d in dishes}
    hometown_province = dishes[hometown_dish_id]["province"] if hometown_dish_id in dishes else ""

    cur_province = current_dish.get("province", "") if current_dish else ""
    cur_shop_cat = DISH_TO_SHOP_CATEGORY.get(current_dish.get("category", ""), "") if current_dish else ""

    scored = []
    for p in products:
        if exclude_id and p["id"] == exclude_id:
            continue
        score = p["monthlySales"] / 100.0 + p["rating"] * 4.0
        reason = "口碑热销 · 非遗严选"
        priority_reason = None

        if dish_id and p["dishId"] == dish_id:
            score += 1000
            priority_reason = "与本非遗档案同源"
        elif current_dish:
            if cur_province and p["province"] == cur_province and cur_shop_cat and p["category"] == cur_shop_cat:
                score += 240
                priority_reason = f"{cur_province}同源风味好物"
            elif cur_province and p["province"] == cur_province:
                score += 150
                priority_reason = f"{cur_province}地道风味推荐"
            elif cur_shop_cat and p["category"] == cur_shop_cat:
                score += 105
                priority_reason = f"同属「{cur_shop_cat}」精选"

        if hometown_dish_id and p["dishId"] == hometown_dish_id:
            score += 220
            priority_reason = priority_reason or "家乡风味专属推荐"
        elif hometown_province and p["province"] == hometown_province:
            score += 80
            priority_reason = priority_reason or f"家乡{hometown_province}风味推荐"

        if p["dishId"] in supported_dish_ids:
            score += 170
            priority_reason = priority_reason or "依据你的寻味支持推荐"
        elif p["province"] in supported_provinces:
            score += 60
            priority_reason = priority_reason or "与你喜爱的地域风味相近"

        if p["dishId"] in recent_ids:
            score += 140
            priority_reason = priority_reason or "根据你最近浏览推荐"
        elif p["province"] in recent_provinces:
            score += 65
            priority_reason = priority_reason or f"结合足迹 · {p['province']}好物"
        elif p["category"] in recent_categories:
            score += 45
            priority_reason = priority_reason or f"猜你喜欢 · {p['category']}"

        if p["id"] not in ordered_product_ids and p["province"] in ordered_provinces:
            score += 55
            priority_reason = priority_reason or "买过同乡风味的人也在买"

        if not priority_reason:
            reason = "月销千单 · 非遗热销" if p["monthlySales"] >= 3500 else f"{p['province']}产地直发 · 严选"
        else:
            reason = priority_reason

        scored.append((score, p["monthlySales"], p, reason))

    scored.sort(key=lambda row: (-row[0], -row[1], row[2]["id"]))
    items = [{**p, "recommendReason": reason} for _, _, p, reason in scored[:limit]]
    return {"products": items}


def product_detail(products, by_id, dishes, product_id, *, db=None, user_id=None, recent_ids=None):
    product = by_id.get(product_id)
    if product is None:
        raise RequestError(404, "未找到该商品")
    related = recommend_products(
        products, dishes, db=db, user_id=user_id,
        dish_id=product["dishId"], recent_ids=recent_ids, exclude_id=product_id, limit=4,
    )["products"]
    return {"product": product, "related": related}


def _cents(yuan):
    return int(round(float(yuan) * 100))


def _yuan(cents):
    return round(cents / 100.0, 2)


def _carrier_for(items):
    titles = " ".join(it.get("title", "") for it in items)
    if any(k in titles for k in ("小笼", "烤鸭", "奶豆腐", "辣白菜")):
        return "顺丰冷链"
    return "顺丰速运"


def _order_logistics(order_row, items, address):
    status = order_row["status"]
    created = order_row["created_at"]
    updated = order_row["updated_at"]
    origin = items[0].get("shippingFrom", "非遗产地仓") if items else "非遗产地仓"
    dest = " ".join(part for part in (address.get("province"), address.get("city")) if part) or "收货地"
    carrier = order_row["carrier"] or "顺丰速运"
    tracking = order_row["tracking_no"]

    steps = [
        {"title": "订单已提交并完成支付", "desc": f"商家已接单，正在核对商品规格与发往{dest}的包装方案。", "time": created, "done": True},
    ]
    if status == "cancelled":
        steps.append({"title": "订单已取消", "desc": "您已取消此笔订单，相关演示款项已原路退回。", "time": updated, "done": True})
        return steps
    if status == "pending_ship":
        steps.append({"title": f"{origin}仓库备货打包中", "desc": "非遗好物正在进行防震锁鲜打包，预计 48 小时内揽收发出。", "time": updated, "done": False})
        return steps
    steps.append({
        "title": f"{carrier}已揽收",
        "desc": f"快件已从【{origin}】非遗直发仓发出，运单号 {tracking}。",
        "time": updated,
        "done": True,
    })
    if status == "shipped":
        steps.append({"title": f"正发往{dest}", "desc": f"快件干线运输中，预计即将派送至{dest}，请保持电话畅通。", "time": updated, "done": False})
    elif status == "completed":
        steps.append({"title": f"已到达{dest}并完成签收", "desc": f"收货人「{address.get('recipient', '')}」已确认收货，感谢支持寻味非遗！", "time": updated, "done": True})
    return steps


def _order_dict(row, *, with_logistics=False):
    items = json.loads(row["items_json"])
    address = json.loads(row["address_json"])
    payload = {
        "orderNo": row["order_no"],
        "status": row["status"],
        "items": items,
        "address": address,
        "subtotal": _yuan(row["subtotal_cents"]),
        "discount": _yuan(row["discount_cents"]),
        "shippingFee": _yuan(row["shipping_cents"]),
        "total": _yuan(row["total_cents"]),
        "couponLabel": row["coupon_label"],
        "paymentMethod": row["payment_method"],
        "buyerNote": row["buyer_note"],
        "trackingNo": row["tracking_no"],
        "carrier": row["carrier"],
        "createdAt": row["created_at"],
        "updatedAt": row["updated_at"],
    }
    if with_logistics:
        payload["logistics"] = _order_logistics(row, items, address)
    return payload


def order_counts(db, user_id):
    counts = {"all": 0, **{st: 0 for st in ORDER_STATUSES}}
    for row in db.execute(
        "SELECT status, count(*) AS cnt FROM shop_orders WHERE user_id=? GROUP BY status", (user_id,)
    ):
        counts[row["status"]] = row["cnt"]
        counts["all"] += row["cnt"]
    return counts


def list_orders(db, user_id, *, status="all", page=1):
    if status not in ("", "all", *ORDER_STATUSES):
        raise RequestError(400, "订单状态筛选无效")
    limit = PAGE_SIZE + 1
    offset = (page - 1) * PAGE_SIZE
    if status and status != "all":
        rows = db.execute(
            """SELECT * FROM shop_orders WHERE user_id=? AND status=?
               ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?""",
            (user_id, status, limit, offset),
        ).fetchall()
    else:
        rows = db.execute(
            """SELECT * FROM shop_orders WHERE user_id=?
               ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?""",
            (user_id, limit, offset),
        ).fetchall()
    paged = page_result(rows, page)
    paged["rows"] = [_order_dict(row) for row in rows[:PAGE_SIZE]]
    paged["counts"] = order_counts(db, user_id)
    return paged


def get_order(db, user_id, order_no):
    if not ORDER_NO_RE.fullmatch(order_no):
        raise RequestError(404, "未找到该订单")
    row = db.execute(
        "SELECT * FROM shop_orders WHERE order_no=? AND user_id=?", (order_no, user_id)
    ).fetchone()
    if row is None:
        raise RequestError(404, "未找到该订单")
    return {"order": _order_dict(row, with_logistics=True)}


def create_order(db, user_id, body, products_by_id):
    if not isinstance(body, dict):
        raise RequestError(400, "订单参数无效")
    raw_items = body.get("items")
    if not isinstance(raw_items, list) or not 1 <= len(raw_items) <= 20:
        raise RequestError(400, "请至少选择 1 件商品（单笔订单最多 20 项）")

    line_items = []
    subtotal_cents = 0
    for entry in raw_items:
        if not isinstance(entry, dict):
            raise RequestError(400, "商品明细无效")
        prod_id = entry.get("productId")
        sku_id = entry.get("skuId")
        qty = entry.get("quantity", 1)
        if not isinstance(prod_id, str) or prod_id not in products_by_id:
            raise RequestError(404, "订单中包含已下架或不存在的商品")
        if type(qty) is not int or not 1 <= qty <= 99:
            raise RequestError(400, "单件商品购买数量须为 1–99")
        product = products_by_id[prod_id]
        sku = next((s for s in product["skus"] if s["id"] == sku_id), None)
        if sku is None:
            raise RequestError(400, f"商品「{product['title']}」的规格无效")
        unit_cents = _cents(sku["price"])
        line_cents = unit_cents * qty
        subtotal_cents += line_cents
        line_items.append({
            "productId": product["id"],
            "dishId": product["dishId"],
            "title": product["title"],
            "shopName": product["shopName"],
            "province": product["province"],
            "city": product["city"],
            "shippingFrom": product["shippingFrom"],
            "image": product.get("image", ""),
            "skuId": sku["id"],
            "skuName": sku["name"],
            "specNote": sku.get("specNote", ""),
            "unitPrice": sku["price"],
            "originalPrice": sku.get("originalPrice", sku["price"]),
            "quantity": qty,
            "lineTotal": _yuan(line_cents),
        })

    # Resolve shipping address snapshot
    address_id = body.get("addressId")
    if address_id is not None:
        if type(address_id) is not int or address_id <= 0:
            raise RequestError(400, "收货地址标识无效")
        addr_row = db.execute(
            "SELECT * FROM user_addresses WHERE id=? AND user_id=?", (address_id, user_id)
        ).fetchone()
        if addr_row is None:
            raise RequestError(404, "所选收货地址不存在，请重新选择")
        address_snapshot = {
            "id": addr_row["id"],
            "recipient": addr_row["recipient"],
            "phone": addr_row["phone"],
            "province": addr_row["province"],
            "city": addr_row["city"],
            "district": addr_row["district"],
            "detail": addr_row["detail"],
            "postalCode": addr_row["postal_code"],
            "tag": addr_row["tag"],
        }
    elif isinstance(body.get("address"), dict):
        validated = _validate_address_payload(body["address"])
        address_snapshot = {
            "recipient": validated["recipient"],
            "phone": validated["phone"],
            "province": validated["province"],
            "city": validated["city"],
            "district": validated["district"],
            "detail": validated["detail"],
            "postalCode": validated["postal_code"],
            "tag": validated["tag"],
        }
    else:
        raise RequestError(400, "请先选择或填写收货地址")

    # Validate optional coupon
    coupon_id = body.get("couponId") or ""
    discount_cents = 0
    coupon_label = ""
    if coupon_id:
        coupon = PLATFORM_COUPONS.get(coupon_id)
        if coupon is None:
            raise RequestError(400, "所选优惠券不可用")
        if subtotal_cents >= _cents(coupon["minAmount"]):
            discount_cents = min(_cents(coupon["discount"]), max(0, subtotal_cents - 100))
            coupon_label = coupon["label"]

    payment_method = body.get("paymentMethod", "alipay")
    if not isinstance(payment_method, str) or payment_method not in PAYMENT_METHODS:
        raise RequestError(400, "支付方式无效")
    buyer_note = _clean_text(body.get("buyerNote", ""), "订单备注", min_len=0, max_len=160)

    shipping_cents = 0
    total_cents = max(100, subtotal_cents - discount_cents + shipping_cents)
    ts = now_text()
    order_no = "XW" + datetime.now(BEIJING).strftime("%Y%m%d%H%M%S") + secrets.token_hex(3).upper()
    carrier = _carrier_for(line_items)

    db.execute(
        """INSERT INTO shop_orders
           (order_no, user_id, status, items_json, address_json, subtotal_cents, discount_cents,
            shipping_cents, total_cents, coupon_label, payment_method, buyer_note, tracking_no, carrier,
            created_at, updated_at)
           VALUES (?, ?, 'pending_ship', ?, ?, ?, ?, ?, ?, ?, ?, ?, '', ?, ?, ?)""",
        (
            order_no, user_id,
            json.dumps(line_items, ensure_ascii=False),
            json.dumps(address_snapshot, ensure_ascii=False),
            subtotal_cents, discount_cents, shipping_cents, total_cents,
            coupon_label, payment_method, buyer_note, carrier, ts, ts,
        ),
    )
    row = db.execute("SELECT * FROM shop_orders WHERE order_no=?", (order_no,)).fetchone()
    return {"order": _order_dict(row, with_logistics=True), "counts": order_counts(db, user_id)}


def update_order_status(db, user_id, order_no, body):
    if not ORDER_NO_RE.fullmatch(order_no):
        raise RequestError(404, "未找到该订单")
    if not isinstance(body, dict):
        raise RequestError(400, "请求格式无效")
    action = body.get("action")
    row = db.execute(
        "SELECT * FROM shop_orders WHERE order_no=? AND user_id=?", (order_no, user_id)
    ).fetchone()
    if row is None:
        raise RequestError(404, "未找到该订单")
    status = row["status"]
    ts = now_text()
    if action == "cancel":
        if status != "pending_ship":
            raise RequestError(409, "仅待发货状态的订单可以取消")
        db.execute(
            "UPDATE shop_orders SET status='cancelled', updated_at=? WHERE order_no=? AND user_id=?",
            (ts, order_no, user_id),
        )
    elif action == "ship":
        if status != "pending_ship":
            raise RequestError(409, "该订单当前不可发货")
        prefix = "SF" if "顺丰" in (row["carrier"] or "") else "JD"
        tracking = prefix + "".join(str(secrets.randbelow(10)) for _ in range(12))
        db.execute(
            "UPDATE shop_orders SET status='shipped', tracking_no=?, updated_at=? WHERE order_no=? AND user_id=?",
            (tracking, ts, order_no, user_id),
        )
    elif action == "confirm":
        if status != "shipped":
            raise RequestError(409, "仅待收货状态的订单可以确认收货")
        db.execute(
            "UPDATE shop_orders SET status='completed', updated_at=? WHERE order_no=? AND user_id=?",
            (ts, order_no, user_id),
        )
    else:
        raise RequestError(400, "不支持的订单操作")
    updated = db.execute("SELECT * FROM shop_orders WHERE order_no=?", (order_no,)).fetchone()
    return {"order": _order_dict(updated, with_logistics=True), "counts": order_counts(db, user_id)}
