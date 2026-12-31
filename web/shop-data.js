import { api, esc, store, stored } from "./common.js";
import { dishIllustration } from "./dish-images.js";

const CART_KEY = "xunwei-shop-cart-v1";
const CHECKOUT_KEY = "xunwei-shop-checkout-v1";
const GUEST_ADDRESS_KEY = "xunwei-guest-addresses-v1";
const GUEST_ORDERS_KEY = "xunwei-guest-orders-v1";
const CLAIMED_COUPONS_KEY = "xunwei-claimed-coupons-v1";

export const PLATFORM_COUPONS = [
  { id: "c-5", label: "满39减5", minAmount: 39, discount: 5 },
  { id: "c-10", label: "满99减10", minAmount: 99, discount: 10 },
  { id: "c-25", label: "满199减25", minAmount: 199, discount: 25 },
];

export const ORDER_STATUS_META = {
  pending_ship: { label: "待发货", tone: "orange", desc: "商家正在备货打包，预计 48 小时内发出" },
  shipped: { label: "待收货", tone: "blue", desc: "快件已从非遗产地仓发出，正在运输途中" },
  completed: { label: "已完成", tone: "green", desc: "已确认收货，感谢支持非遗饮食技艺" },
  cancelled: { label: "已取消", tone: "muted", desc: "订单已取消" },
};

export const PAYMENT_LABELS = {
  alipay: "支付宝",
  wechat: "微信支付",
  balance: "寻味演示余额",
};

export function recentDishIds(user) {
  if (navigator.globalPrivacyControl === true || navigator.doNotTrack === "1" || window.doNotTrack === "1") {
    return [];
  }
  const key = "xunwei-read-local:" + (user?.id ?? "guest");
  const list = stored(key, []);
  return Array.isArray(list) ? list.filter(x => typeof x === "string").slice(0, 12) : [];
}

let productsPromise;
let productsCache;

export async function fetchAllProducts() {
  if (productsCache) return productsCache;
  productsPromise ??= api("/api/shop/products").then(data => {
    productsCache = data;
    return data;
  }).catch(err => {
    productsPromise = undefined;
    throw err;
  });
  return productsPromise;
}

export async function fetchProductDetail(productId, user) {
  const recent = recentDishIds(user);
  const qs = recent.length ? `?recent=${encodeURIComponent(recent.join(","))}` : "";
  return api(`/api/shop/products/${encodeURIComponent(productId)}${qs}`);
}

export async function fetchRecommendations({ dish = "", exclude = "", limit = 8 } = {}, user = null) {
  const query = new URLSearchParams();
  if (dish) query.set("dish", dish);
  if (exclude) query.set("exclude", exclude);
  if (limit) query.set("limit", String(limit));
  const recent = recentDishIds(user);
  if (recent.length) query.set("recent", recent.join(","));
  const qs = query.toString();
  return api(`/api/shop/recommendations${qs ? `?${qs}` : ""}`);
}

export function productPhotoUrl(product) {
  if (typeof product?.image === "string" && /^\/assets\/(?:products|places)\/[A-Za-z0-9_.-]+\.webp$/.test(product.image)) {
    return product.image;
  }
  const pid = product?.id || product?.productId || "";
  if (/^prod-[a-z0-9-]+$/.test(pid)) {
    return `/assets/products/${pid}.webp`;
  }
  return "";
}

export function productArtwork(product, byId, { eager = false } = {}) {
  const photo = productPhotoUrl(product);
  if (photo) {
    return `<img class="tb-product-photo" src="${esc(photo)}" alt="${esc(product?.title || "非遗商品实拍")}" loading="${eager ? "eager" : "lazy"}" decoding="async">`;
  }
  const dish = byId?.get(product?.dishId);
  if (dish) {
    return `<span class="tb-product-art">${dishIllustration(dish)}</span>`;
  }
  return `<span class="tb-product-art tb-product-art-empty">${esc(product?.category || "非遗好物")}</span>`;
}

export function formatMoney(amount) {
  const n = Number(amount) || 0;
  return n.toFixed(2);
}

export function priceHtml(amount, { prefix = "¥", large = false } = {}) {
  const [intPart, decPart] = formatMoney(amount).split(".");
  return `<span class="tb-price${large ? " is-large" : ""}"><em class="tb-price-sym">${esc(prefix)}</em><strong class="tb-price-int">${esc(intPart)}</strong><span class="tb-price-dec">.${esc(decPart)}</span></span>`;
}

export function formatSales(count) {
  const n = Number(count) || 0;
  if (n >= 10000) return `${(n / 10000).toFixed(1).replace(/\.0$/, "")}万+`;
  if (n >= 1000) return `${Math.floor(n / 100) * 100}+`;
  return String(n);
}

export function maskPhone(phone) {
  const raw = String(phone || "").trim();
  if (/^1[3-9]\d{9}$/.test(raw)) return `${raw.slice(0, 3)}****${raw.slice(7)}`;
  if (raw.length >= 7) return `${raw.slice(0, 3)}****${raw.slice(-2)}`;
  return raw;
}

export function formatAddressRegion(addr) {
  if (!addr) return "";
  const parts = [addr.province, addr.city, addr.district].filter(Boolean);
  // Avoid duplicating e.g. "北京市 北京市"
  return parts.filter((part, idx) => idx === 0 || part !== parts[idx - 1]).join(" ");
}

export function formatAddressFull(addr) {
  if (!addr) return "";
  return [formatAddressRegion(addr), addr.detail].filter(Boolean).join(" ");
}

export function orderStatusInfo(status) {
  return ORDER_STATUS_META[status] || { label: status || "未知状态", tone: "muted", desc: "" };
}

export function paymentLabel(method) {
  return PAYMENT_LABELS[method] || "支付宝";
}

// --- Claimed coupons (client UX state; validated again server-side) ---
export function claimedCoupons() {
  const raw = stored(CLAIMED_COUPONS_KEY, []);
  return new Set(Array.isArray(raw) ? raw : []);
}

export function claimCoupon(couponId) {
  const set = claimedCoupons();
  set.add(couponId);
  store(CLAIMED_COUPONS_KEY, [...set]);
  return set;
}

// --- Shopping Cart ---
export function getCart() {
  const raw = stored(CART_KEY, []);
  return Array.isArray(raw) ? raw.filter(item => item && item.productId && item.skuId) : [];
}

function saveCart(items) {
  store(CART_KEY, items);
  window.dispatchEvent(new CustomEvent("xunwei-cart-change", { detail: { count: cartCount(items) } }));
}

export function cartCount(items = getCart()) {
  return items.reduce((sum, item) => sum + (Number(item.quantity) || 0), 0);
}

export function addToCart(product, sku, quantity = 1) {
  const qty = Math.max(1, Math.min(99, Number(quantity) || 1));
  const items = getCart();
  const existing = items.find(it => it.productId === product.id && it.skuId === sku.id);
  if (existing) {
    existing.quantity = Math.min(99, existing.quantity + qty);
  } else {
    items.unshift({
      productId: product.id,
      dishId: product.dishId,
      title: product.title,
      shopName: product.shopName,
      province: product.province,
      city: product.city,
      shippingFrom: product.shippingFrom,
      image: product.image || "",
      skuId: sku.id,
      skuName: sku.name,
      specNote: sku.specNote || "",
      price: sku.price,
      originalPrice: sku.originalPrice ?? sku.price,
      quantity: qty,
    });
  }
  saveCart(items);
  return items;
}

export function setCartQuantity(productId, skuId, quantity) {
  const items = getCart();
  const idx = items.findIndex(it => it.productId === productId && it.skuId === skuId);
  if (idx === -1) return items;
  if (quantity <= 0) items.splice(idx, 1);
  else items[idx].quantity = Math.min(99, Math.max(1, Math.round(quantity)));
  saveCart(items);
  return items;
}

export function removeFromCart(productId, skuId) {
  const items = getCart().filter(it => !(it.productId === productId && it.skuId === skuId));
  saveCart(items);
  return items;
}

export function clearCart() {
  saveCart([]);
}

export function setPendingCheckout(items, { fromCart = false } = {}) {
  const payload = { items, fromCart, at: Date.now() };
  try {
    sessionStorage.setItem(CHECKOUT_KEY, JSON.stringify(payload));
  } catch {
    store(CHECKOUT_KEY, payload);
  }
}

export function getPendingCheckout() {
  try {
    const raw = sessionStorage.getItem(CHECKOUT_KEY);
    if (raw) return JSON.parse(raw);
  } catch { /* ignore */ }
  return stored(CHECKOUT_KEY, null);
}

// --- China 3-level administrative divisions (from /assets/administrative-index.json) ---
let regionPromise;

export async function loadChinaRegions() {
  regionPromise ??= fetch("/assets/administrative-index.json")
    .then(res => {
      if (!res.ok) throw new Error("行政区划加载失败");
      return res.json();
    })
    .then(raw => {
      const provinces = [];
      const citiesByProv = new Map();
      const districtsByCity = new Map();
      const directDistricts = new Map();

      for (const [code, [name, parent, level]] of Object.entries(raw)) {
        if (level === 1) {
          provinces.push({ code, name });
        } else if (level === 2) {
          if (!citiesByProv.has(parent)) citiesByProv.set(parent, []);
          citiesByProv.get(parent).push({ code, name });
        } else if (level === 3) {
          if (!districtsByCity.has(parent)) districtsByCity.set(parent, []);
          districtsByCity.get(parent).push({ code, name });
          if (raw[parent]?.[2] === 1) {
            if (!directDistricts.has(parent)) directDistricts.set(parent, []);
            directDistricts.get(parent).push({ code, name });
          }
        }
      }
      provinces.sort((a, b) => a.code.localeCompare(b.code));
      for (const list of citiesByProv.values()) list.sort((a, b) => a.code.localeCompare(b.code));
      for (const list of districtsByCity.values()) list.sort((a, b) => a.code.localeCompare(b.code));
      for (const list of directDistricts.values()) list.sort((a, b) => a.code.localeCompare(b.code));

      return {
        provinces,
        citiesFor(provCode) {
          const prov = provinces.find(p => p.code === provCode);
          if (!prov) return [];
          const regular = citiesByProv.get(provCode) || [];
          const direct = directDistricts.get(provCode) || [];
          if (!regular.length && direct.length) {
            // Municipality (Beijing/Shanghai/Tianjin/Chongqing): virtual city = province name
            return [{ code: provCode, name: prov.name, isMunicipality: true }];
          }
          if (!regular.length) {
            return [{ code: provCode, name: prov.name, isSpecial: true }];
          }
          return regular;
        },
        districtsFor(cityCode) {
          return districtsByCity.get(cityCode) || [];
        },
        findProvinceByName(name) {
          if (!name) return null;
          return provinces.find(p => p.name === name || p.name.startsWith(name) || name.startsWith(p.name.replace(/[省市]|(?:特别行政区|壮族自治区|回族自治区|维吾尔自治区|自治区)$/, ""))) || null;
        },
      };
    })
    .catch(err => {
      regionPromise = undefined;
      throw err;
    });
  return regionPromise;
}

// --- Unified User Address Store (SQLite when logged in, localStorage for guest) ---
const PHONE_RE = /^(?:1[3-9][0-9]{9}|(?:\+?852|\+?853|\+?886)[0-9]{7,10})$/;

function validateLocalAddress(payload) {
  const recipient = String(payload.recipient || "").trim();
  const phone = String(payload.phone || "").trim().replace(/[\s-]+/g, "");
  const province = String(payload.province || "").trim();
  const city = String(payload.city || "").trim();
  const district = String(payload.district || "").trim();
  const detail = String(payload.detail || "").trim();
  const postalCode = String(payload.postalCode || "").trim();
  const tag = String(payload.tag || "").trim();
  if (!recipient || recipient.length > 32) throw new Error("请填写 1–32 个字符的收货人姓名");
  if (!PHONE_RE.test(phone)) throw new Error("请输入有效的收货人手机号（11 位大陆手机号或港澳台号码）");
  if (!province || !city) throw new Error("请选择所在省市地区");
  if (detail.length < 2 || detail.length > 120) throw new Error("请填写 2–120 个字符的详细地址");
  if (!["", "家", "公司", "学校", "其他"].includes(tag)) throw new Error("地址标签无效");
  return { recipient, phone, province, city, district, detail, postalCode, tag, isDefault: Boolean(payload.isDefault) };
}

function readGuestAddresses() {
  const list = stored(GUEST_ADDRESS_KEY, []);
  return Array.isArray(list) ? list : [];
}

function writeGuestAddresses(list) {
  list.sort((a, b) => Number(b.isDefault) - Number(a.isDefault) || (b.updatedAt || "").localeCompare(a.updatedAt || ""));
  store(GUEST_ADDRESS_KEY, list);
  window.dispatchEvent(new CustomEvent("xunwei-addresses-change"));
  return list;
}

export async function loadAddresses(user) {
  if (user) {
    const data = await api("/api/addresses");
    return data.addresses ?? [];
  }
  return readGuestAddresses();
}

export async function saveAddress(user, payload, editingId = null) {
  if (user) {
    const url = editingId ? `/api/addresses/${editingId}` : "/api/addresses";
    const body = editingId ? { ...payload, action: "update" } : payload;
    const data = await api(url, body);
    window.dispatchEvent(new CustomEvent("xunwei-addresses-change"));
    return data;
  }
  const clean = validateLocalAddress(payload);
  const list = readGuestAddresses();
  const now = new Date().toISOString();
  if (editingId) {
    const target = list.find(a => a.id === editingId);
    if (!target) throw new Error("未找到该收货地址");
    if (clean.isDefault) list.forEach(a => { a.isDefault = false; });
    else if (target.isDefault && list.length === 1) clean.isDefault = true;
    else if (target.isDefault) {
      const other = list.find(a => a.id !== editingId);
      if (other) other.isDefault = true;
    }
    Object.assign(target, clean, { updatedAt: now });
    return { address: target, addresses: writeGuestAddresses(list) };
  }
  if (list.length >= 20) throw new Error("最多可保存 20 个收货地址");
  if (!list.length) clean.isDefault = true;
  if (clean.isDefault) list.forEach(a => { a.isDefault = false; });
  const nextId = list.reduce((max, a) => Math.max(max, Number(a.id) || 0), 0) + 1;
  const created = { id: nextId, ...clean, createdAt: now, updatedAt: now };
  list.unshift(created);
  return { address: created, addresses: writeGuestAddresses(list) };
}

export async function setDefaultAddress(user, id) {
  if (user) {
    const data = await api(`/api/addresses/${id}`, { action: "set_default" });
    window.dispatchEvent(new CustomEvent("xunwei-addresses-change"));
    return data;
  }
  const list = readGuestAddresses();
  const now = new Date().toISOString();
  let found;
  for (const a of list) {
    a.isDefault = a.id === id;
    if (a.id === id) { a.updatedAt = now; found = a; }
  }
  if (!found) throw new Error("未找到该收货地址");
  return { address: found, addresses: writeGuestAddresses(list) };
}

export async function deleteAddress(user, id) {
  if (user) {
    const data = await api(`/api/addresses/${id}`, { action: "delete" });
    window.dispatchEvent(new CustomEvent("xunwei-addresses-change"));
    return data;
  }
  const list = readGuestAddresses();
  const idx = list.findIndex(a => a.id === id);
  if (idx === -1) throw new Error("未找到该收货地址");
  const wasDefault = list[idx].isDefault;
  list.splice(idx, 1);
  if (wasDefault && list.length) list[0].isDefault = true;
  return { deleted: id, addresses: writeGuestAddresses(list) };
}

// --- Unified Order Store (SQLite when logged in, localStorage for guest) ---
function readGuestOrders() {
  const list = stored(GUEST_ORDERS_KEY, []);
  return Array.isArray(list) ? list : [];
}

function guestCounts(orders) {
  const counts = { all: orders.length, pending_ship: 0, shipped: 0, completed: 0, cancelled: 0 };
  for (const o of orders) {
    if (Object.hasOwn(counts, o.status)) counts[o.status]++;
  }
  return counts;
}

function buildGuestLogistics(order) {
  const origin = order.items?.[0]?.shippingFrom || "非遗产地仓";
  const dest = [order.address?.province, order.address?.city].filter(Boolean).join(" ") || "收货地";
  const steps = [
    { title: "订单已提交并完成支付", desc: `商家已接单，正在核对商品规格与发往${dest}的包装方案。`, time: order.createdAt, done: true },
  ];
  if (order.status === "cancelled") {
    steps.push({ title: "订单已取消", desc: "您已取消此笔订单，演示款项已原路退回。", time: order.updatedAt, done: true });
    return steps;
  }
  if (order.status === "pending_ship") {
    steps.push({ title: `${origin}仓库备货打包中`, desc: "非遗好物正在进行防震锁鲜打包，预计 48 小时内揽收发出。", time: order.updatedAt, done: false });
    return steps;
  }
  steps.push({
    title: `${order.carrier || "顺丰速运"}已揽收`,
    desc: `快件已从【${origin}】非遗直发仓发出，运单号 ${order.trackingNo}。`,
    time: order.updatedAt,
    done: true,
  });
  if (order.status === "shipped") {
    steps.push({ title: `正发往${dest}`, desc: `快件干线运输中，预计即将派送至${dest}，请保持电话畅通。`, time: order.updatedAt, done: false });
  } else if (order.status === "completed") {
    steps.push({ title: `已到达${dest}并完成签收`, desc: `收货人「${order.address?.recipient || ""}」已确认收货，感谢支持寻味非遗！`, time: order.updatedAt, done: true });
  }
  return steps;
}

export async function loadOrders(user, { status = "all", page = 1 } = {}) {
  if (user) {
    const query = new URLSearchParams({ status, page: String(page) });
    return api(`/api/orders?${query}`);
  }
  const all = readGuestOrders();
  const filtered = status && status !== "all" ? all.filter(o => o.status === status) : all;
  const pageSize = 25;
  const slice = filtered.slice((page - 1) * pageSize, page * pageSize);
  return { rows: slice, page, more: filtered.length > page * pageSize, counts: guestCounts(all) };
}

export async function fetchOrderDetail(user, orderNo) {
  if (user) return api(`/api/orders/${encodeURIComponent(orderNo)}`);
  const found = readGuestOrders().find(o => o.orderNo === orderNo);
  if (!found) throw new Error("未找到该订单");
  return { order: { ...found, logistics: buildGuestLogistics(found) } };
}

export async function submitOrder(user, { items, address, couponId = "", paymentMethod = "alipay", buyerNote = "" }, productsById) {
  if (user) {
    const payload = {
      items: items.map(it => ({ productId: it.productId, skuId: it.skuId, quantity: Number(it.quantity) || 1 })),
      addressId: address?.id || undefined,
      address: address?.id ? undefined : address,
      couponId,
      paymentMethod,
      buyerNote,
    };
    return api("/api/orders", payload);
  }
  if (!address?.recipient || !address?.detail) throw new Error("请先选择或填写收货地址");
  const now = new Date();
  const pad = n => String(n).padStart(2, "0");
  const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
  const rand = Math.random().toString(16).slice(2, 8).toUpperCase().padEnd(6, "0");
  const orderNo = `XW${stamp}${rand}`;
  const lineItems = items.map(it => {
    const p = productsById?.get(it.productId);
    const sku = p?.skus.find(s => s.id === it.skuId);
    const unitPrice = sku?.price ?? it.price;
    const qty = Math.max(1, Math.min(99, Number(it.quantity) || 1));
    return {
      productId: it.productId,
      dishId: p?.dishId || it.dishId || "",
      title: p?.title || it.title,
      shopName: p?.shopName || it.shopName || "寻味非遗严选馆",
      province: p?.province || it.province || "",
      city: p?.city || it.city || "",
      shippingFrom: p?.shippingFrom || it.shippingFrom || "非遗产地仓",
      image: p?.image || it.image || "",
      skuId: it.skuId,
      skuName: sku?.name || it.skuName,
      specNote: sku?.specNote || it.specNote || "",
      unitPrice,
      originalPrice: sku?.originalPrice ?? unitPrice,
      quantity: qty,
      lineTotal: Number((unitPrice * qty).toFixed(2)),
    };
  });
  const subtotal = Number(lineItems.reduce((sum, it) => sum + it.lineTotal, 0).toFixed(2));
  const coupon = PLATFORM_COUPONS.find(c => c.id === couponId && subtotal >= c.minAmount);
  const discount = coupon ? Math.min(coupon.discount, Math.max(0, subtotal - 1)) : 0;
  const total = Number(Math.max(1, subtotal - discount).toFixed(2));
  const titles = lineItems.map(i => i.title).join(" ");
  const carrier = /小笼|烤鸭|奶豆腐|辣白菜/.test(titles) ? "顺丰冷链" : "顺丰速运";
  const iso = now.toISOString();
  const order = {
    orderNo,
    status: "pending_ship",
    items: lineItems,
    address: { ...address },
    subtotal,
    discount,
    shippingFee: 0,
    total,
    couponLabel: coupon?.label || "",
    paymentMethod,
    buyerNote: String(buyerNote || "").trim().slice(0, 160),
    trackingNo: "",
    carrier,
    createdAt: iso,
    updatedAt: iso,
  };
  const all = readGuestOrders();
  all.unshift(order);
  store(GUEST_ORDERS_KEY, all);
  return { order: { ...order, logistics: buildGuestLogistics(order) }, counts: guestCounts(all) };
}

export async function changeOrderStatus(user, orderNo, action) {
  if (user) {
    return api(`/api/orders/${encodeURIComponent(orderNo)}`, { action });
  }
  const all = readGuestOrders();
  const order = all.find(o => o.orderNo === orderNo);
  if (!order) throw new Error("未找到该订单");
  const now = new Date().toISOString();
  if (action === "cancel") {
    if (order.status !== "pending_ship") throw new Error("仅待发货状态的订单可以取消");
    order.status = "cancelled";
  } else if (action === "ship") {
    if (order.status !== "pending_ship") throw new Error("该订单当前不可发货");
    order.status = "shipped";
    const prefix = (order.carrier || "").includes("顺丰") ? "SF" : "JD";
    order.trackingNo = prefix + String(Math.floor(100000000000 + Math.random() * 899999999999));
  } else if (action === "confirm") {
    if (order.status !== "shipped") throw new Error("仅待收货状态的订单可以确认收货");
    order.status = "completed";
  } else {
    throw new Error("不支持的订单操作");
  }
  order.updatedAt = now;
  store(GUEST_ORDERS_KEY, all);
  return { order: { ...order, logistics: buildGuestLogistics(order) }, counts: guestCounts(all) };
}
