import { esc, toast } from "./common.js";
import { icon } from "./icons.js";
import { confirmAction } from "./ui-dialog.js";
import {
  deleteAddress,
  formatAddressRegion,
  loadAddresses,
  loadChinaRegions,
  maskPhone,
  saveAddress,
  setDefaultAddress,
} from "./shop-data.js";

const TAG_OPTIONS = [
  { value: "", label: "无标签" },
  { value: "家", label: "家" },
  { value: "公司", label: "公司" },
  { value: "学校", label: "学校" },
  { value: "其他", label: "其他" },
];

export function openAddressDialog({ user, editing = null, onSaved, trigger = null } = {}) {
  const dialog = document.createElement("dialog");
  dialog.className = "action-dialog addr-dialog";
  dialog.setAttribute("aria-labelledby", "addr-dialog-title");
  const isEdit = Boolean(editing?.id);

  dialog.innerHTML = `
    <header class="addr-dialog-head">
      <div>
        <h2 id="addr-dialog-title">${isEdit ? "编辑收货地址" : "新增收货地址"}</h2>
        <p class="small muted">${user ? "收货地址将随账号云端保存，下单时自动填入。" : "当前为游客模式，地址保存在本机浏览器，登录后可跨设备同步。"}</p>
      </div>
      <button type="button" class="icon-button" data-addr-cancel aria-label="关闭">${icon("close", { size: 18 })}</button>
    </header>
    <form class="site-form addr-form" novalidate>
      <div class="addr-form-grid">
        <label>
          <span>收货人 <em>*</em></span>
          <input class="input" name="recipient" required maxlength="32" autocomplete="name"
            placeholder="请填写收货人姓名" value="${esc(editing?.recipient || "")}">
        </label>
        <label>
          <span>手机号码 <em>*</em></span>
          <input class="input" name="phone" type="tel" required maxlength="18" autocomplete="tel"
            placeholder="请输入 11 位手机号" value="${esc(editing?.phone || "")}">
        </label>
      </div>
      <fieldset class="addr-region-fieldset">
        <legend>所在地区 <em>*</em></legend>
        <div class="addr-region-selects">
          <select class="input" name="province" aria-label="选择省份" required>
            <option value="">加载省/直辖市…</option>
          </select>
          <select class="input" name="city" aria-label="选择城市" required disabled>
            <option value="">请选择城市</option>
          </select>
          <select class="input" name="district" aria-label="选择区/县" disabled>
            <option value="">请选择区/县</option>
          </select>
        </div>
      </fieldset>
      <label>
        <span>详细地址 <em>*</em></span>
        <textarea class="input" name="detail" rows="2" required minlength="2" maxlength="120"
          placeholder="街道、小区、楼栋号、单元室等（如：天河路 385 号太古汇 1 座 1201）">${esc(editing?.detail || "")}</textarea>
      </label>
      <div class="addr-form-grid addr-form-extras">
        <label>
          <span>邮政编码（选填）</span>
          <input class="input" name="postalCode" maxlength="12" inputmode="numeric"
            placeholder="如 510620" value="${esc(editing?.postalCode || "")}">
        </label>
        <div class="addr-tag-picker">
          <span class="addr-field-label">地址标签</span>
          <div class="addr-tag-pills" role="radiogroup" aria-label="地址标签">
            ${TAG_OPTIONS.map(opt => `
              <label>
                <input type="radio" name="tag" value="${esc(opt.value)}"${(editing?.tag || "") === opt.value ? " checked" : ""}>
                <span>${esc(opt.label)}</span>
              </label>
            `).join("")}
          </div>
        </div>
      </div>
      <label class="addr-default-check">
        <input type="checkbox" name="isDefault"${editing?.isDefault ? " checked" : ""}>
        <span>设为默认收货地址</span>
      </label>
      <p class="small form-message" role="status" aria-live="polite"></p>
      <div class="actions addr-dialog-actions">
        <button class="button" type="button" data-addr-cancel>取消</button>
        <button class="button primary tb-btn-orange" type="submit">${isEdit ? "保存修改" : "保存地址"}</button>
      </div>
    </form>
  `;

  document.body.append(dialog);
  const form = dialog.querySelector("form");
  const provSel = form.elements.province;
  const citySel = form.elements.city;
  const distSel = form.elements.district;
  const statusEl = form.querySelector("[role=status]");
  const submitBtn = form.querySelector("[type=submit]");
  let regions;

  function fillSelect(select, items, placeholder, selectedName = "") {
    select.innerHTML = `<option value="">${esc(placeholder)}</option>${items.map(it =>
      `<option value="${esc(it.name)}" data-code="${esc(it.code)}">${esc(it.name)}</option>`).join("")}`;
    select.disabled = items.length === 0;
    if (selectedName) {
      const matched = items.find(it => it.name === selectedName);
      if (matched) select.value = matched.name;
    }
  }

  function syncDistricts(selectedDistrict = "") {
    const cityOpt = citySel.selectedOptions[0];
    const cityCode = cityOpt?.dataset.code;
    if (!regions || !cityCode) {
      fillSelect(distSel, [], "请选择区/县");
      return;
    }
    const districts = regions.districtsFor(cityCode);
    fillSelect(distSel, districts, districts.length ? "请选择区/县" : "无下级区县", selectedDistrict);
  }

  function syncCities(selectedCity = "", selectedDistrict = "") {
    const provOpt = provSel.selectedOptions[0];
    const provCode = provOpt?.dataset.code;
    if (!regions || !provCode) {
      fillSelect(citySel, [], "请选择城市");
      fillSelect(distSel, [], "请选择区/县");
      return;
    }
    const cities = regions.citiesFor(provCode);
    fillSelect(citySel, cities, "请选择城市", selectedCity || (cities.length === 1 ? cities[0].name : ""));
    if (!citySel.value && cities.length === 1) citySel.value = cities[0].name;
    syncDistricts(selectedDistrict);
  }

  loadChinaRegions().then(data => {
    if (!dialog.isConnected) return;
    regions = data;
    const initProv = editing?.province ? (regions.findProvinceByName(editing.province)?.name || editing.province) : "";
    fillSelect(provSel, regions.provinces, "请选择省/直辖市", initProv);
    syncCities(editing?.city || "", editing?.district || "");
  }).catch(() => {
    if (!dialog.isConnected) return;
    // Graceful text fallback if static JSON fails
    provSel.outerHTML = `<input class="input" name="province" required placeholder="省份（如：广东省）" value="${esc(editing?.province || "")}">`;
    citySel.outerHTML = `<input class="input" name="city" required placeholder="城市（如：广州市）" value="${esc(editing?.city || "")}">`;
    distSel.outerHTML = `<input class="input" name="district" placeholder="区/县（选填）" value="${esc(editing?.district || "")}">`;
  });

  provSel.addEventListener("change", () => syncCities());
  citySel.addEventListener("change", () => syncDistricts());

  const close = () => {
    if (dialog.open) dialog.close();
  };
  for (const btn of dialog.querySelectorAll("[data-addr-cancel]")) {
    btn.addEventListener("click", close);
  }
  dialog.addEventListener("cancel", event => {
    if (submitBtn.disabled) event.preventDefault();
  });
  dialog.addEventListener("close", () => {
    dialog.remove();
    if (trigger?.isConnected) trigger.focus({ preventScroll: true });
  });

  form.addEventListener("submit", async event => {
    event.preventDefault();
    statusEl.textContent = "";
    const payload = {
      recipient: form.elements.recipient.value.trim(),
      phone: form.elements.phone.value.trim(),
      province: form.elements.province.value.trim(),
      city: form.elements.city.value.trim(),
      district: form.elements.district.value.trim(),
      detail: form.elements.detail.value.trim(),
      postalCode: form.elements.postalCode.value.trim(),
      tag: form.elements.tag.value || "",
      isDefault: form.elements.isDefault.checked,
    };
    if (!payload.recipient) {
      statusEl.textContent = "请填写收货人姓名";
      form.elements.recipient.focus();
      return;
    }
    if (!payload.phone) {
      statusEl.textContent = "请填写收货人手机号";
      form.elements.phone.focus();
      return;
    }
    if (!payload.province || !payload.city) {
      statusEl.textContent = "请选择完整的省/市地区";
      form.elements.province.focus();
      return;
    }
    if (payload.detail.length < 2) {
      statusEl.textContent = "请填写至少 2 个字的详细收货地址";
      form.elements.detail.focus();
      return;
    }

    submitBtn.disabled = true;
    try {
      const result = await saveAddress(user, payload, editing?.id ?? null);
      close();
      toast(isEdit ? "收货地址已更新" : "收货地址已保存");
      onSaved?.(result);
    } catch (error) {
      if (statusEl.isConnected) statusEl.textContent = error.message;
    } finally {
      if (submitBtn.isConnected) submitBtn.disabled = false;
    }
  });

  dialog.showModal();
  form.elements.recipient.focus({ preventScroll: true });
  return dialog;
}

export function mountAddressSettings(container, user, { highlight = false } = {}) {
  container.innerHTML = `
    <div class="addr-settings-head">
      <div>
        <h2 id="settings-address-title">${icon("mapPin", { size: 18 })} 用户地址设置</h2>
        <p class="small muted">管理收货地址与默认配送地，在非遗好物购买页和结算页自动生效。</p>
      </div>
      <button type="button" class="button primary tb-btn-orange" data-add-address aria-haspopup="dialog">
        ${icon("plus", { size: 15 })} 新增地址
      </button>
    </div>
    ${!user ? `<p class="addr-guest-tip small">当前未登录，地址仅保存在本机浏览器；<a class="text-link" href="#login?return=%23settings%3Fsection%3Daddresses">登录账号</a>后可在多设备同步。</p>` : ""}
    <div class="addr-list" data-address-list role="region" aria-label="已保存的收货地址">
      <p class="small muted">正在加载收货地址…</p>
    </div>
  `;

  if (highlight) {
    container.classList.add("is-highlighted");
    requestAnimationFrame(() => container.scrollIntoView({ behavior: "smooth", block: "start" }));
  }

  const listEl = container.querySelector("[data-address-list]");
  let addresses = [];

  function renderList() {
    if (!listEl.isConnected) return;
    if (!addresses.length) {
      listEl.innerHTML = `
        <div class="addr-empty">
          <div class="addr-empty-icon" aria-hidden="true">${icon("mapPin", { size: 28 })}</div>
          <div>
            <strong>还没有收货地址</strong>
            <p class="small muted">添加一个常用地址，购买非遗好物时即可一键填入配送信息。</p>
          </div>
          <button type="button" class="button" data-add-address>立即添加地址</button>
        </div>
      `;
      return;
    }
    listEl.innerHTML = addresses.map(addr => `
      <article class="addr-card${addr.isDefault ? " is-default" : ""}" data-addr-id="${esc(addr.id)}">
        <div class="addr-card-main">
          <div class="addr-card-top">
            <strong class="addr-recipient">${esc(addr.recipient)}</strong>
            <span class="addr-phone">${esc(maskPhone(addr.phone))}</span>
            ${addr.isDefault ? '<span class="addr-badge-default">默认</span>' : ""}
            ${addr.tag ? `<span class="addr-badge-tag">${esc(addr.tag)}</span>` : ""}
          </div>
          <p class="addr-card-region">${esc(formatAddressRegion(addr))}</p>
          <p class="addr-card-detail">${esc(addr.detail)}${addr.postalCode ? ` <span class="muted">(${esc(addr.postalCode)})</span>` : ""}</p>
        </div>
        <div class="addr-card-actions">
          ${addr.isDefault
            ? '<span class="addr-default-label">当前默认配送地址</span>'
            : `<button type="button" class="text-link" data-addr-default="${esc(addr.id)}">设为默认</button>`}
          <div class="addr-card-btns">
            <button type="button" class="button" data-addr-edit="${esc(addr.id)}">${icon("edit", { size: 14 })} 编辑</button>
            <button type="button" class="button destructive-subtle" data-addr-delete="${esc(addr.id)}">${icon("trash", { size: 14 })} 删除</button>
          </div>
        </div>
      </article>
    `).join("");
  }

  async function refresh() {
    try {
      addresses = await loadAddresses(user);
      renderList();
    } catch (error) {
      if (listEl.isConnected) {
        listEl.innerHTML = `<p class="small form-message">${esc(error.message || "地址加载失败")}</p>`;
      }
    }
  }

  container.addEventListener("click", async event => {
    const addBtn = event.target.closest("[data-add-address]");
    if (addBtn) {
      openAddressDialog({
        user,
        trigger: addBtn,
        onSaved: res => { addresses = res.addresses; renderList(); },
      });
      return;
    }
    const editBtn = event.target.closest("[data-addr-edit]");
    if (editBtn) {
      const id = Number(editBtn.dataset.addrEdit);
      const target = addresses.find(a => a.id === id);
      if (target) {
        openAddressDialog({
          user,
          editing: target,
          trigger: editBtn,
          onSaved: res => { addresses = res.addresses; renderList(); },
        });
      }
      return;
    }
    const defBtn = event.target.closest("[data-addr-default]");
    if (defBtn) {
      const id = Number(defBtn.dataset.addrDefault);
      defBtn.disabled = true;
      try {
        const res = await setDefaultAddress(user, id);
        addresses = res.addresses;
        renderList();
        toast("已设为默认收货地址");
      } catch (error) {
        toast(error.message);
      } finally {
        if (defBtn.isConnected) defBtn.disabled = false;
      }
      return;
    }
    const delBtn = event.target.closest("[data-addr-delete]");
    if (delBtn) {
      const id = Number(delBtn.dataset.addrDelete);
      const target = addresses.find(a => a.id === id);
      if (!target) return;
      if (!await confirmAction({
        title: `删除「${target.recipient}」的收货地址？`,
        message: `${formatAddressRegion(target)} ${target.detail}`,
        action: "删除地址",
        trigger: delBtn,
      })) return;
      delBtn.disabled = true;
      try {
        const res = await deleteAddress(user, id);
        addresses = res.addresses;
        renderList();
        toast("收货地址已删除");
      } catch (error) {
        toast(error.message);
      } finally {
        if (delBtn.isConnected) delBtn.disabled = false;
      }
    }
  });

  refresh();
}
