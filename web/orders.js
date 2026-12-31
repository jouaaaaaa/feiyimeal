import { displayDate, esc, pagination, toast } from "./common.js";
import { icon } from "./icons.js";
import { confirmAction } from "./ui-dialog.js";
import {
  changeOrderStatus,
  fetchOrderDetail,
  formatAddressFull,
  formatMoney,
  loadOrders,
  maskPhone,
  orderStatusInfo,
  paymentLabel,
  priceHtml,
  productArtwork,
} from "./shop-data.js";

const STATUS_TABS = [
  { key: "all", label: "全部订单" },
  { key: "pending_ship", label: "待发货" },
  { key: "shipped", label: "待收货" },
  { key: "completed", label: "已完成" },
  { key: "cancelled", label: "已取消" },
];

export function openOrderDetailDialog(user, orderNo, byId, { onUpdated, trigger = null } = {}) {
  const dialog = document.createElement("dialog");
  dialog.className = "action-dialog order-detail-dialog";
  dialog.setAttribute("aria-labelledby", "order-detail-title");
  dialog.innerHTML = `
    <header class="order-detail-head">
      <div>
        <p class="small muted">订单详情</p>
        <h2 id="order-detail-title">正在加载订单 ${esc(orderNo)}…</h2>
      </div>
      <button type="button" class="icon-button" data-close-order aria-label="关闭">${icon("close", { size: 18 })}</button>
    </header>
    <div class="order-detail-body" data-order-detail-body>
      <p class="small muted">正在获取订单与物流信息…</p>
    </div>
  `;
  document.body.append(dialog);
  const bodyEl = dialog.querySelector("[data-order-detail-body]");
  const titleEl = dialog.querySelector("#order-detail-title");

  const close = () => { if (dialog.open) dialog.close(); };
  dialog.querySelector("[data-close-order]").addEventListener("click", close);
  dialog.addEventListener("close", () => {
    dialog.remove();
    if (trigger?.isConnected) trigger.focus({ preventScroll: true });
  });

  function renderOrder(order) {
    if (!dialog.isConnected) return;
    const meta = orderStatusInfo(order.status);
    titleEl.textContent = `订单号 ${order.orderNo}`;
    const totalCount = order.items.reduce((sum, it) => sum + (Number(it.quantity) || 1), 0);
    const steps = order.logistics || [];

    bodyEl.innerHTML = `
      <div class="order-status-banner is-${esc(meta.tone)}">
        <div class="order-status-banner-main">
          <strong>${icon(order.status === "shipped" ? "truck" : order.status === "completed" ? "check" : "packageBox", { size: 20 })} ${esc(meta.label)}</strong>
          <p>${esc(meta.desc)}</p>
        </div>
        ${order.trackingNo ? `<div class="order-tracking-pill">
          <span>${esc(order.carrier || "顺丰速运")} · ${esc(order.trackingNo)}</span>
          <button type="button" class="text-link" data-copy-text="${esc(order.trackingNo)}">${icon("copy", { size: 13 })} 复制</button>
        </div>` : ""}
      </div>

      <section class="order-detail-section">
        <h3>${icon("truck", { size: 16 })} 物流动态</h3>
        <ol class="order-timeline">
          ${steps.map((step, idx) => `
            <li class="${step.done ? "is-done" : "is-active"}${idx === steps.length - 1 ? " is-latest" : ""}">
              <span class="order-timeline-dot" aria-hidden="true"></span>
              <div class="order-timeline-copy">
                <strong>${esc(step.title)}</strong>
                <p>${esc(step.desc)}</p>
                ${step.time ? `<time datetime="${esc(step.time)}">${esc(displayDate(step.time))}</time>` : ""}
              </div>
            </li>
          `).join("")}
        </ol>
      </section>

      <section class="order-detail-section tb-envelope-card">
        <h3>${icon("mapPin", { size: 16 })} 收货信息</h3>
        <div class="order-addr-snapshot">
          <div class="order-addr-who">
            <strong>${esc(order.address?.recipient || "")}</strong>
            <span>${esc(maskPhone(order.address?.phone || ""))}</span>
            ${order.address?.tag ? `<span class="addr-badge-tag">${esc(order.address.tag)}</span>` : ""}
          </div>
          <p>${esc(formatAddressFull(order.address))}</p>
        </div>
      </section>

      <section class="order-detail-section">
        <h3>${icon("store", { size: 16 })} 商品清单（共 ${totalCount} 件）</h3>
        <ul class="order-detail-items">
          ${order.items.map(it => `
            <li>
              <a class="order-item-thumb" href="#buy/${esc(it.productId)}">
                ${productArtwork(it, byId)}
              </a>
              <div class="order-item-info">
                <a class="order-item-title" href="#buy/${esc(it.productId)}">${esc(it.title)}</a>
                <p class="order-item-sku"><span>${esc(it.skuName)}</span>${it.specNote ? ` · ${esc(it.specNote)}` : ""}</p>
                ${it.dishId ? `<a class="small text-link" href="#dish/${esc(it.dishId)}">查看对应非遗档案 ${icon("chevronRight", { size: 12 })}</a>` : ""}
              </div>
              <div class="order-item-price">
                <strong>¥${formatMoney(it.unitPrice)}</strong>
                <span>× ${it.quantity}</span>
              </div>
            </li>
          `).join("")}
        </ul>
      </section>

      <section class="order-detail-section order-summary-box">
        <dl class="order-price-breakdown">
          <div><dt>商品总额</dt><dd>¥${formatMoney(order.subtotal)}</dd></div>
          <div><dt>运费</dt><dd>${order.shippingFee > 0 ? `¥${formatMoney(order.shippingFee)}` : "免运费"}</dd></div>
          ${order.discount > 0 ? `<div class="is-discount"><dt>优惠抵扣${order.couponLabel ? `（${esc(order.couponLabel)}）` : ""}</dt><dd>-¥${formatMoney(order.discount)}</dd></div>` : ""}
          <div class="is-total"><dt>实付款（${esc(paymentLabel(order.paymentMethod))}）</dt><dd>${priceHtml(order.total)}</dd></div>
        </dl>
        <div class="order-meta-lines small muted">
          <p>订单编号：${esc(order.orderNo)} <button type="button" class="text-link" data-copy-text="${esc(order.orderNo)}">复制</button></p>
          <p>下单时间：${esc(displayDate(order.createdAt))}</p>
          ${order.buyerNote ? `<p>买家留言：${esc(order.buyerNote)}</p>` : ""}
        </div>
      </section>

      <div class="actions order-detail-actions">
        ${order.status === "pending_ship" ? `
          <button type="button" class="button destructive-subtle" data-detail-action="cancel">取消订单</button>
          <button type="button" class="button" data-detail-action="ship">${icon("truck", { size: 15 })} 模拟商家发货</button>
        ` : ""}
        ${order.status === "shipped" ? `
          <button type="button" class="button primary tb-btn-orange" data-detail-action="confirm">${icon("check", { size: 15 })} 确认收货</button>
        ` : ""}
        ${order.items[0] ? `<a class="button" href="#buy/${esc(order.items[0].productId)}" data-close-nav>再来一单</a>` : ""}
        <button type="button" class="button" data-close-order-foot>关闭</button>
      </div>
    `;
  }

  bodyEl.addEventListener("click", async event => {
    const copyBtn = event.target.closest("[data-copy-text]");
    if (copyBtn) {
      try {
        await navigator.clipboard.writeText(copyBtn.dataset.copyText);
        toast("已复制到剪贴板");
      } catch {
        toast("复制失败，请手动选择复制");
      }
      return;
    }
    if (event.target.closest("[data-close-order-foot]") || event.target.closest("[data-close-nav]")) {
      close();
      return;
    }
    const actionBtn = event.target.closest("[data-detail-action]");
    if (!actionBtn) return;
    const action = actionBtn.dataset.detailAction;
    if (action === "cancel") {
      if (!await confirmAction({
        title: "取消这笔订单？",
        message: "取消后订单将变为已取消状态，如需购买可重新下单。",
        action: "确认取消",
        trigger: actionBtn,
      })) return;
    }
    actionBtn.disabled = true;
    try {
      const res = await changeOrderStatus(user, orderNo, action);
      renderOrder(res.order);
      onUpdated?.(res);
      toast(action === "ship" ? "已模拟发货，生成物流单号" : action === "confirm" ? "已确认收货，感谢支持！" : "订单已取消");
    } catch (error) {
      toast(error.message);
    } finally {
      if (actionBtn.isConnected) actionBtn.disabled = false;
    }
  });

  dialog.showModal();
  fetchOrderDetail(user, orderNo)
    .then(res => renderOrder(res.order))
    .catch(err => {
      if (bodyEl.isConnected) bodyEl.innerHTML = `<p class="small form-message">${esc(err.message || "订单加载失败")}</p>`;
    });
}

export function mountAccountOrders(host, user, byId, { onCountChange } = {}) {
  let activeStatus = "all";
  let currentPage = 1;
  let counts = { all: 0, pending_ship: 0, shipped: 0, completed: 0, cancelled: 0 };

  host.innerHTML = `
    ${!user ? `<p class="addr-guest-tip small">当前以游客模式查看本机订单；<a class="text-link" href="#login?return=%23account%3Ftab%3Dorders">登录账号</a>后下单可同步至个人云端订单库。</p>` : ""}
    <div class="order-filter-tabs" role="tablist" aria-label="订单状态筛选">
      ${STATUS_TABS.map(tab => `
        <button type="button" role="tab" class="order-filter-tab" data-order-status="${tab.key}" aria-selected="${tab.key === "all"}">
          <span>${esc(tab.label)}</span>
          <em data-status-count="${tab.key}">0</em>
        </button>
      `).join("")}
    </div>
    <div class="order-list-body" data-order-list role="region" aria-live="polite">
      <p class="small muted">正在加载购买订单…</p>
    </div>
  `;

  const listEl = host.querySelector("[data-order-list]");

  function syncTabCounts() {
    for (const tab of STATUS_TABS) {
      const badge = host.querySelector(`[data-status-count="${tab.key}"]`);
      const count = counts[tab.key] || 0;
      if (badge) {
        badge.textContent = String(count);
        badge.hidden = tab.key !== "all" && count === 0;
      }
    }
    onCountChange?.(counts.all || 0);
  }

  function renderCards(data) {
    if (!listEl.isConnected) return;
    counts = data.counts || counts;
    syncTabCounts();
    const rows = data.rows || [];
    if (!rows.length) {
      listEl.innerHTML = `
        <div class="order-empty-state">
          <div class="order-empty-icon" aria-hidden="true">${icon("shoppingBag", { size: 32 })}</div>
          <div>
            <strong>${activeStatus === "all" ? "还没有购买订单" : `暂无「${STATUS_TABS.find(t => t.key === activeStatus)?.label || ""}」订单`}</strong>
            <p class="small muted">去好物市集挑选地道非遗特产，或逛逛美食图谱发现风味好物推荐。</p>
          </div>
          <div class="actions">
            <a class="button primary tb-btn-orange" href="#shop">${icon("shoppingBag", { size: 15 })} 去逛非遗好物</a>
            <a class="button" href="#settings?section=addresses">${icon("mapPin", { size: 15 })} 设置收货地址</a>
          </div>
        </div>
      `;
      return;
    }

    listEl.innerHTML = `
      <div class="order-cards">
        ${rows.map(order => {
          const meta = orderStatusInfo(order.status);
          const firstShop = order.items[0]?.shopName || "寻味非遗严选馆";
          const totalQty = order.items.reduce((sum, it) => sum + (Number(it.quantity) || 1), 0);
          return `
            <article class="order-card" data-order-no="${esc(order.orderNo)}">
              <header class="order-card-head">
                <div class="order-card-shop">
                  ${icon("store", { size: 16 })}
                  <strong>${esc(firstShop)}</strong>
                  <span class="order-card-no small muted">订单号：${esc(order.orderNo)}</span>
                </div>
                <span class="order-status-pill is-${esc(meta.tone)}">${esc(meta.label)}</span>
              </header>
              <ul class="order-card-items">
                ${order.items.map(it => `
                  <li class="order-card-item">
                    <a class="order-item-thumb" href="#buy/${esc(it.productId)}">${productArtwork(it, byId)}</a>
                    <div class="order-item-info">
                      <a class="order-item-title" href="#buy/${esc(it.productId)}">${esc(it.title)}</a>
                      <p class="order-item-sku"><span>${esc(it.skuName)}</span>${it.specNote ? ` · ${esc(it.specNote)}` : ""}</p>
                      <div class="order-item-tags">
                        <span>7天无理由</span>
                        <span>产地直发</span>
                      </div>
                    </div>
                    <div class="order-item-price">
                      <strong>¥${formatMoney(it.unitPrice)}</strong>
                      <span>× ${it.quantity}</span>
                    </div>
                  </li>
                `).join("")}
              </ul>
              <div class="order-card-addr">
                ${icon("mapPin", { size: 14 })}
                <span>${esc(order.address?.recipient || "")} ${esc(maskPhone(order.address?.phone || ""))} · ${esc(formatAddressFull(order.address))}</span>
              </div>
              <footer class="order-card-foot">
                <div class="order-card-summary">
                  <time class="small muted" datetime="${esc(order.createdAt)}">${esc(displayDate(order.createdAt))}</time>
                  <span class="order-card-total">
                    共 ${totalQty} 件，实付 ${priceHtml(order.total)}
                    ${order.discount > 0 ? `<small class="order-saved-note">已省 ¥${formatMoney(order.discount)}</small>` : ""}
                  </span>
                </div>
                <div class="order-card-actions">
                  <button type="button" class="button" data-order-detail="${esc(order.orderNo)}">查看详情</button>
                  ${order.status === "pending_ship" ? `
                    <button type="button" class="button destructive-subtle" data-order-action="cancel" data-order-target="${esc(order.orderNo)}">取消订单</button>
                    <button type="button" class="button" data-order-action="ship" data-order-target="${esc(order.orderNo)}">模拟发货</button>
                  ` : ""}
                  ${order.status === "shipped" ? `
                    <button type="button" class="button primary tb-btn-orange" data-order-action="confirm" data-order-target="${esc(order.orderNo)}">确认收货</button>
                  ` : ""}
                  ${(order.status === "completed" || order.status === "cancelled") && order.items[0] ? `
                    <a class="button" href="#buy/${esc(order.items[0].productId)}">再来一单</a>
                  ` : ""}
                </div>
              </footer>
            </article>
          `;
        }).join("")}
      </div>
      ${pagination(data)}
    `;
  }

  async function refresh(page = 1) {
    currentPage = page;
    listEl.setAttribute("aria-busy", "true");
    try {
      const data = await loadOrders(user, { status: activeStatus, page });
      renderCards(data);
    } catch (error) {
      if (listEl.isConnected) {
        listEl.innerHTML = `<p class="small form-message">${esc(error.message || "订单加载失败")}</p>`;
      }
    } finally {
      listEl.removeAttribute("aria-busy");
    }
  }

  host.addEventListener("click", async event => {
    const tabBtn = event.target.closest("[data-order-status]");
    if (tabBtn) {
      activeStatus = tabBtn.dataset.orderStatus;
      for (const b of host.querySelectorAll("[data-order-status]")) {
        b.setAttribute("aria-selected", String(b === tabBtn));
      }
      refresh(1);
      return;
    }
    const pageBtn = event.target.closest("[data-page]");
    if (pageBtn) {
      refresh(Number(pageBtn.dataset.page));
      return;
    }
    const detailBtn = event.target.closest("[data-order-detail]");
    if (detailBtn) {
      openOrderDetailDialog(user, detailBtn.dataset.orderDetail, byId, {
        trigger: detailBtn,
        onUpdated: () => refresh(currentPage),
      });
      return;
    }
    const actionBtn = event.target.closest("[data-order-action]");
    if (actionBtn) {
      const action = actionBtn.dataset.orderAction;
      const orderNo = actionBtn.dataset.orderTarget;
      if (action === "cancel") {
        if (!await confirmAction({
          title: "取消这笔订单？",
          message: `确定要取消订单 ${orderNo} 吗？`,
          action: "确认取消",
          trigger: actionBtn,
        })) return;
      }
      actionBtn.disabled = true;
      try {
        await changeOrderStatus(user, orderNo, action);
        toast(action === "ship" ? "已模拟发货，可在详情查看物流" : action === "confirm" ? "已确认收货，感谢支持！" : "订单已取消");
        refresh(currentPage);
      } catch (error) {
        toast(error.message);
      } finally {
        if (actionBtn.isConnected) actionBtn.disabled = false;
      }
    }
  });

  refresh(1);
}
