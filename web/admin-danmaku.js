import { api, displayDate, esc, formatBytes, pagination, toast, uploadFile } from "./common.js";
import { icon } from "./icons.js";
import { confirmAction } from "./ui-dialog.js";

const dmTypes = { right: "滚动", top: "顶部", bottom: "底部" };
const dmSizes = { "16px": "较小", "22px": "标准", "28px": "较大", "34px": "超大", small: "较小", normal: "标准", large: "较大", xlarge: "超大" };
const uploadCats = { "": "全部文件", image: "图片", video: "视频", audio: "音频", document: "文档附件" };
const uploadModes = [
  ["local", "本地存储"],
  ["cos", "腾讯云 COS"],
  ["oss", "阿里云 OSS"],
  ["qiniu", "七牛云存储"],
  ["ftp", "远程 FTP"],
];
const uploadModeLabels = Object.fromEntries(uploadModes);
const typeLimits = [
  ["all", "不限制类型（图片、音视频与常用文档）"],
  ["image", "仅允许图片"],
  ["media", "仅允许图片与音视频"],
  ["document", "仅允许文档附件"],
  ["image_doc", "仅允许图片与文档"],
];
const qiniuRegions = [
  ["https://up.qiniup.com", "华东-浙江 (up.qiniup.com)"],
  ["https://up-cn-east-2.qiniup.com", "华东-浙江2 (up-cn-east-2.qiniup.com)"],
  ["https://up-z1.qiniup.com", "华北-河北 (up-z1.qiniup.com)"],
  ["https://up-z2.qiniup.com", "华南-广东 (up-z2.qiniup.com)"],
  ["https://up-na0.qiniup.com", "北美 (up-na0.qiniup.com)"],
  ["https://up-as0.qiniup.com", "亚太-新加坡 (up-as0.qiniup.com)"],
];
const uploadSubTabs = {
  general: "上传设置",
  cos: "COS模式",
  oss: "OSS模式",
  qiniu: "七牛模式",
  ftp: "FTP模式",
  files: "文件管理",
};

const modTypeLabels = { review: "用户评论", danmaku: "视频弹幕", submission: "非遗档案投稿" };
const modRiskLabels = { high: "高风险违禁", suspect: "疑似风险", safe: "安全通过" };
const modStatusLabels = { pending: "待人工复核", approved: "已放行", removed: "已违规处理" };
const modSourceLabels = { ai: "AI 语义审核", hybrid: "AI + 规则", rules: "规则预检" };

export function highlightFlaggedText(text, highlights = []) {
  const raw = String(text ?? "");
  if (!raw) return "";
  const terms = [...new Set((Array.isArray(highlights) ? highlights : []).map(t => String(t || "").trim()).filter(t => t.length >= 2))]
    .sort((a, b) => b.length - a.length);
  if (!terms.length) return esc(raw);
  const lower = raw.toLowerCase();
  const ranges = [];
  for (const term of terms) {
    const tLow = term.toLowerCase();
    let idx = 0;
    while (idx < lower.length) {
      const hit = lower.indexOf(tLow, idx);
      if (hit === -1) break;
      ranges.push([hit, hit + tLow.length]);
      idx = hit + tLow.length;
    }
  }
  if (!ranges.length) return esc(raw);
  ranges.sort((a, b) => a[0] - b[0] || (b[1] - b[0]) - (a[1] - a[0]));
  const merged = [];
  for (const [s, e] of ranges) {
    if (!merged.length || s >= merged[merged.length - 1][1]) merged.push([s, e]);
  }
  let out = "";
  let cursor = 0;
  for (const [s, e] of merged) {
    if (s > cursor) out += esc(raw.slice(cursor, s));
    out += `<mark class="ai-hl-risk">${esc(raw.slice(s, e))}</mark>`;
    cursor = e;
  }
  if (cursor < raw.length) out += esc(raw.slice(cursor));
  return out;
}

export function renderModerationInlineBadge(mod) {
  if (!mod || mod.riskLevel === "safe") return "";
  const isPending = mod.reviewStatus === "pending";
  const cats = (mod.categories || []).map(c => `<span class="ops-risk-cat">${esc(c)}</span>`).join("");
  return `<div class="ops-mod-inline-note is-${esc(mod.riskLevel)}${isPending ? "" : " is-resolved"}">
    <span class="ops-risk-pill is-${esc(mod.riskLevel)}">${esc(modRiskLabels[mod.riskLevel] || mod.riskLevel)}</span>
    ${cats}
    <span>${esc(mod.reason || "检测到疑似违禁内容")}</span>
    ${isPending ? '<a class="text-link" href="#admin?tab=moderation">去复核 ↗</a>'
      : `<small class="muted">（${esc(modStatusLabels[mod.reviewStatus] || mod.reviewStatus)}）</small>`}
  </div>`;
}

function fmtTime(sec) {
  const s = Math.max(0, Math.floor(Number(sec) || 0));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${String(m).padStart(2, "0")}:${String(r).padStart(2, "0")}`;
}

function openEditDanmakuDialog(row) {
  return new Promise(resolve => {
    const dialog = document.createElement("dialog");
    dialog.className = "re-dialog";
    const hexColor = /^#[0-9a-fA-F]{6}$/.test(row.color) ? row.color : "#ffffff";
    dialog.innerHTML = `<form>
      <header class="re-dialog-head"><h3>编辑弹幕 #${row.id}</h3>
        <button type="button" class="icon-button" data-close aria-label="关闭">${icon("close", { size: 16 })}</button>
      </header>
      <div class="re-dialog-body">
        <p class="small muted">关联档案：${esc(row.dishName ? `${row.dishName} (${row.poolId})` : row.poolId)} · 时间点 ${fmtTime(row.time)}</p>
        <label>弹幕内容<textarea class="input" name="text" rows="3" maxlength="120" required>${esc(row.text)}</textarea></label>
        <div class="admin-fields">
          <label>弹幕模式<select class="input" name="type">
            ${Object.entries(dmTypes).map(([k, l]) => `<option value="${k}" ${row.type === k ? "selected" : ""}>${l}</option>`).join("")}
          </select></label>
          <label>弹幕字号<select class="input" name="size">
            ${[["16px", "较小 (16px)"], ["22px", "标准 (22px)"], ["28px", "较大 (28px)"], ["34px", "超大 (34px)"]].map(([k, l]) =>
              `<option value="${k}" ${row.size === k ? "selected" : ""}>${l}</option>`).join("")}
          </select></label>
          <label>弹幕颜色<div class="actions" style="gap:.45rem">
            <input type="color" data-color-pick value="${esc(hexColor)}" style="width:2.8rem;height:2.4rem;padding:2px">
            <input class="input" name="color" value="${esc(row.color)}" maxlength="30" required>
          </div></label>
        </div>
        <p class="small form-message" data-err role="status"></p>
      </div>
      <footer class="re-dialog-foot">
        <button type="button" class="button" data-close>取消</button>
        <button type="submit" class="button primary">保存修改</button>
      </footer>
    </form>`;
    document.body.append(dialog);
    const form = dialog.querySelector("form");
    const picker = dialog.querySelector("[data-color-pick]");
    picker.addEventListener("input", () => { form.elements.color.value = picker.value; });
    let settled = false;
    const finish = val => {
      if (settled) return;
      settled = true;
      if (dialog.open) dialog.close();
      dialog.remove();
      resolve(val);
    };
    dialog.addEventListener("click", e => { if (e.target === dialog || e.target.closest("[data-close]")) finish(null); });
    dialog.addEventListener("cancel", e => { e.preventDefault(); finish(null); });
    form.addEventListener("submit", async e => {
      e.preventDefault();
      const err = dialog.querySelector("[data-err]");
      err.textContent = "";
      try {
        const res = await api(`/api/admin/danmaku/${row.id}`, {
          text: form.elements.text.value.trim(),
          color: form.elements.color.value.trim(),
          type: form.elements.type.value,
          size: form.elements.size.value,
        });
        finish(res.item);
      } catch (error) {
        err.textContent = error.message;
      }
    });
    dialog.showModal();
  });
}

function wireInlineUpload(container, inputName, scope) {
  const btn = container.querySelector(`[data-upload-for="${inputName}"]`);
  const fileEl = container.querySelector(`[data-file-for="${inputName}"]`);
  if (!btn || !fileEl) return;
  btn.addEventListener("click", () => fileEl.click());
  fileEl.addEventListener("change", async () => {
    const file = fileEl.files?.[0];
    fileEl.value = "";
    if (!file) return;
    btn.disabled = true;
    const orig = btn.textContent;
    btn.textContent = "上传中…";
    try {
      const saved = await uploadFile(file, {
        scope,
        onProgress: (p, info) => { btn.textContent = info?.phase === "transfer" ? `转存 ${info.phasePct}%` : `上传 ${p}%`; },
      });
      const target = container.querySelector(`[name="${inputName}"]`);
      if (target) target.value = saved.url;
      toast(`已上传：${saved.filename}`);
    } catch (error) {
      toast(error.message);
    } finally {
      btn.disabled = false;
      btn.textContent = orig;
    }
  });
}

export function mountDanmakuAdmin(root, params) {
  const subTabs = { list: "弹幕列表", reports: "举报列表", settings: "基本设置", ads: "贴片设置" };
  const initialSub = Object.hasOwn(subTabs, params?.get("sub")) ? params.get("sub") : "list";
  let currentSub = initialSub;
  let page = 1;
  let q = "";
  let cachedSettings = null;
  let cachedStats = { total: 0, pools: 0, reports: 0 };

  root.innerHTML = `<div class="ops-danmaku-wrap">
    <dl class="ops-metrics" data-dm-stats>
      <div class="ops-metric ops-blue"><dt><span class="ops-icon-tile">${icon("danmaku", { size: 19 })}</span>累计弹幕</dt><dd><strong data-st-total>-</strong> <span>条</span></dd></div>
      <div class="ops-metric ops-jade"><dt><span class="ops-icon-tile">${icon("video", { size: 19 })}</span>弹幕视频</dt><dd><strong data-st-pools>-</strong> <span>个档案</span></dd></div>
      <div class="ops-metric ops-amber"><dt><span class="ops-icon-tile">${icon("flag", { size: 19 })}</span>待处理举报</dt><dd><strong data-st-reports>-</strong> <span>条</span></dd></div>
      <div class="ops-metric ops-violet"><dt><span class="ops-icon-tile">${icon("settings", { size: 19 })}</span>弹幕总开关</dt><dd><strong data-st-on>-</strong></dd></div>
    </dl>
    <section class="panel admin-section">
      <div class="actions" style="margin-bottom:1rem" role="tablist" aria-label="弹幕后台子栏目" data-dm-subtabs>
        ${Object.entries(subTabs).map(([key, label]) =>
          `<button type="button" class="button${key === currentSub ? " primary" : ""}" data-sub="${key}" role="tab" aria-selected="${key === currentSub}">${label}</button>`
        ).join("")}
      </div>
      <p class="small form-message" data-dm-status role="status"></p>
      <div data-dm-body></div>
    </section>
  </div>`;

  const body = root.querySelector("[data-dm-body]");
  const statusEl = root.querySelector("[data-dm-status]");
  const subBar = root.querySelector("[data-dm-subtabs]");

  function paintStats() {
    root.querySelector("[data-st-total]").textContent = String(cachedStats.total ?? 0);
    root.querySelector("[data-st-pools]").textContent = String(cachedStats.pools ?? 0);
    root.querySelector("[data-st-reports]").textContent = String(cachedStats.reports ?? 0);
    root.querySelector("[data-st-on]").textContent = cachedSettings ? (cachedSettings.danmuon ? "已开启" : "已关闭") : "-";
  }

  async function refreshSettings() {
    cachedSettings = await api("/api/admin/danmaku/settings");
    if (root.isConnected) paintStats();
  }

  async function renderList() {
    statusEl.textContent = "正在加载弹幕列表…";
    try {
      const data = await api(`/api/admin/danmaku/list?page=${page}&q=${encodeURIComponent(q)}`);
      if (!root.isConnected || currentSub !== "list") return;
      cachedStats = data.stats || cachedStats;
      paintStats();
      statusEl.textContent = "";
      body.innerHTML = `<div class="admin-toolbar">
        <form class="admin-search" data-dm-search>
          <input class="input" type="search" name="q" value="${esc(q)}" placeholder="搜索档案ID、弹幕内容、用户或IP">
          <button type="submit" class="button">搜索</button>
        </form>
        <button type="button" class="button" data-dm-batch-del style="margin-left:auto">${icon("trash", { size: 15 })} 批量删除选中</button>
      </div>
      ${data.rows.length ? `<div class="admin-table-wrap"><table class="admin-table">
        <thead><tr>
          <th style="width:2.2rem"><input type="checkbox" data-dm-check-all aria-label="全选"></th>
          <th>ID / 关联档案</th><th>弹幕内容</th><th>样式</th><th>时间点</th><th>发送者 / IP</th><th>操作</th>
        </tr></thead>
        <tbody>${data.rows.map(r => `<tr>
          <td><input type="checkbox" data-dm-check="${r.id}" aria-label="选择弹幕 ${r.id}"></td>
          <th scope="row">#${r.id}<small>${esc(r.dishName ? `${r.dishName} (${r.poolId})` : r.poolId)}</small></th>
          <td><p class="admin-comment" style="margin:0">${highlightFlaggedText(r.text, r.moderation?.highlights)}</p>
            ${renderModerationInlineBadge(r.moderation)}
            <small>${esc(displayDate(r.createdAt))}</small></td>
          <td><span class="tag">${esc(dmTypes[r.type] || r.type)}</span>
            <small><span class="ops-color-dot" style="background:${esc(r.color)}"></span>${esc(r.color)} · ${esc(dmSizes[r.size] || r.size)}</small></td>
          <td>${fmtTime(r.time)}</td>
          <td>${esc(r.author)}<small>${esc(r.ip)}</small></td>
          <td class="admin-row-actions">
            <button type="button" class="button" data-dm-edit="${r.id}">编辑</button>
            <button type="button" class="button" data-dm-del="${r.id}">删除</button>
          </td>
        </tr>`).join("")}</tbody></table></div>${pagination(data)}` : '<p class="muted">暂无弹幕记录。</p>'}`;

      body.querySelector("[data-dm-search]").addEventListener("submit", e => {
        e.preventDefault();
        q = e.currentTarget.elements.q.value.trim();
        page = 1;
        renderList();
      });
      body.querySelector("[data-dm-check-all]")?.addEventListener("change", e => {
        for (const cb of body.querySelectorAll("[data-dm-check]")) cb.checked = e.target.checked;
      });
      body.onclick = async e => {
        const btn = e.target.closest("button");
        if (!btn) return;
        if (btn.dataset.page) { page = Number(btn.dataset.page); renderList(); return; }
        if (btn.dataset.dmEdit) {
          const row = data.rows.find(r => r.id === Number(btn.dataset.dmEdit));
          if (!row) return;
          const updated = await openEditDanmakuDialog(row);
          if (updated) { toast("弹幕已更新"); renderList(); }
        } else if (btn.dataset.dmDel) {
          const id = Number(btn.dataset.dmDel);
          if (!await confirmAction({ title: `删除弹幕 #${id}？`, message: "删除后将无法恢复，相关举报也会一并清除。", action: "删除", trigger: btn })) return;
          await api("/api/admin/danmaku/delete", { ids: [id] });
          toast("弹幕已删除");
          renderList();
        } else if (btn.hasAttribute("data-dm-batch-del")) {
          const ids = [...body.querySelectorAll("[data-dm-check]:checked")].map(cb => Number(cb.dataset.dmCheck));
          if (!ids.length) { toast("请先勾选要删除的弹幕"); return; }
          if (!await confirmAction({ title: `批量删除 ${ids.length} 条弹幕？`, message: "所选弹幕将被永久删除。", action: "删除", trigger: btn })) return;
          await api("/api/admin/danmaku/delete", { ids });
          toast(`已删除 ${ids.length} 条弹幕`);
          renderList();
        }
      };
    } catch (error) {
      if (statusEl.isConnected) statusEl.textContent = error.message;
    }
  }

  async function renderReports() {
    statusEl.textContent = "正在加载举报列表…";
    try {
      const data = await api(`/api/admin/danmaku/reports?page=${page}&q=${encodeURIComponent(q)}`);
      if (!root.isConnected || currentSub !== "reports") return;
      statusEl.textContent = "";
      body.innerHTML = `<div class="admin-toolbar">
        <form class="admin-search" data-rep-search>
          <input class="input" type="search" name="q" value="${esc(q)}" placeholder="搜索档案ID、弹幕内容或举报类型">
          <button type="submit" class="button">搜索</button>
        </form>
      </div>
      ${data.rows.length ? `<div class="admin-table-wrap"><table class="admin-table">
        <thead><tr><th>举报ID / 档案</th><th>被举报弹幕</th><th>举报类型</th><th>发送者 / 举报IP</th><th>操作</th></tr></thead>
        <tbody>${data.rows.map(r => `<tr>
          <th scope="row">#${r.id}<small>${esc(r.dishName ? `${r.dishName} (${r.poolId})` : r.poolId)} · ${fmtTime(r.time)}</small></th>
          <td><p class="admin-comment" style="margin:0">${highlightFlaggedText(r.text, r.moderation?.highlights)}</p>
            ${renderModerationInlineBadge(r.moderation)}
            <small>${esc(displayDate(r.createdAt))}</small></td>
          <td><span class="tag">${esc(r.reason)}</span></td>
          <td>${esc(r.author)}<small>举报IP：${esc(r.reporterIp)}</small></td>
          <td class="admin-row-actions">
            <button type="button" class="button" data-rep-act="dismiss" data-rep-id="${r.id}">误报</button>
            <button type="button" class="button primary" data-rep-act="delete" data-rep-id="${r.id}">删弹幕</button>
          </td>
        </tr>`).join("")}</tbody></table></div>${pagination(data)}` : '<p class="muted">当前没有待处理的弹幕举报。</p>'}`;

      body.querySelector("[data-rep-search]").addEventListener("submit", e => {
        e.preventDefault();
        q = e.currentTarget.elements.q.value.trim();
        page = 1;
        renderReports();
      });
      body.onclick = async e => {
        const btn = e.target.closest("button");
        if (!btn) return;
        if (btn.dataset.page) { page = Number(btn.dataset.page); renderReports(); return; }
        if (btn.dataset.repAct) {
          const id = Number(btn.dataset.repId);
          const action = btn.dataset.repAct;
          if (!await confirmAction({
            title: action === "delete" ? "确认违规并删除该弹幕？" : "标记为误报并移除举报？",
            message: action === "delete" ? "该条弹幕及其全部举报记录将被永久删除。" : "原弹幕将保留，仅移除此条举报记录。",
            action: action === "delete" ? "删除弹幕" : "移除举报",
            trigger: btn,
          })) return;
          await api(`/api/admin/danmaku/reports/${id}`, { action });
          toast(action === "delete" ? "已删除违规弹幕" : "已移除举报记录");
          cachedStats.reports = Math.max(0, (cachedStats.reports || 1) - 1);
          paintStats();
          renderReports();
        }
      };
    } catch (error) {
      if (statusEl.isConnected) statusEl.textContent = error.message;
    }
  }

  async function renderSettings(adsMode = false) {
    statusEl.textContent = "正在读取播放器配置…";
    try {
      await refreshSettings();
      if (!root.isConnected) return;
      statusEl.textContent = "";
      const s = cachedSettings;
      const ads = s.ads || {};
      if (!adsMode) {
        body.innerHTML = `<form class="site-form" data-dm-cfg-form>
          <div class="admin-fields">
            <label class="check-label"><input type="checkbox" name="danmuon" ${s.danmuon ? "checked" : ""}> 全局开启弹幕功能</label>
            <label class="check-label"><input type="checkbox" name="requireLogin" ${s.requireLogin ? "checked" : ""}> 仅允许登录用户发送弹幕</label>
            <label>播放器主题颜色<div class="actions" style="gap:.45rem">
              <input type="color" data-theme-pick value="${esc(s.color)}" style="width:2.8rem;height:2.4rem;padding:2px">
              <input class="input" name="color" value="${esc(s.color)}" maxlength="12" required placeholder="#00a1d6">
            </div></label>
            <label>加载等待时间（秒）<input class="input" type="number" name="waittime" min="0" max="30" value="${s.waittime}" required></label>
            <label>弹幕发送间隔（秒）<input class="input" type="number" name="sendtime" min="0" max="120" value="${s.sendtime}" required></label>
            <label>弹幕礼仪链接（留空则弹出内置弹幕礼仪）<input class="input" name="dmrule" value="${esc(s.dmrule)}" maxlength="500" placeholder="https:// 或留空"></label>
          </div>
          <label>播放器 LOGO 地址<div class="actions" style="gap:.5rem;flex-wrap:nowrap">
            <input class="input" name="logo" value="${esc(s.logo)}" maxlength="500" placeholder="/assets/logo.svg 或上传图片">
            <button type="button" class="button" data-upload-for="logo">${icon("upload", { size: 15 })} 上传LOGO</button>
            <input type="file" hidden data-file-for="logo" accept="image/jpeg,image/png,image/webp,image/gif">
          </div></label>
          <label>弹幕违禁关键字（以英文逗号 , 隔开）
            <textarea class="input" name="pbgjz" rows="3" maxlength="2000" placeholder="例如：广告,网址,微信">${esc(s.pbgjz)}</textarea>
          </label>
          <div class="actions">
            <button type="submit" class="button primary">保存基本设置</button>
            <button type="button" class="button" data-dm-reset>还原默认设置</button>
          </div>
        </form>`;
        const form = body.querySelector("[data-dm-cfg-form]");
        body.querySelector("[data-theme-pick]").addEventListener("input", e => { form.elements.color.value = e.target.value; });
        wireInlineUpload(body, "logo", "image");
        form.addEventListener("submit", async e => {
          e.preventDefault();
          statusEl.textContent = "正在保存…";
          try {
            cachedSettings = await api("/api/admin/danmaku/settings", {
              danmuon: form.elements.danmuon.checked,
              requireLogin: form.elements.requireLogin.checked,
              color: form.elements.color.value.trim(),
              logo: form.elements.logo.value.trim(),
              waittime: Number(form.elements.waittime.value),
              sendtime: Number(form.elements.sendtime.value),
              dmrule: form.elements.dmrule.value.trim(),
              pbgjz: form.elements.pbgjz.value,
            });
            paintStats();
            statusEl.textContent = "播放器基本设置已保存并立即生效。";
            toast("已保存弹幕基本设置");
          } catch (error) { statusEl.textContent = error.message; }
        });
      } else {
        body.innerHTML = `<form class="site-form" data-dm-ads-form>
          <div class="admin-fields">
            <label class="check-label"><input type="checkbox" name="adsState" ${ads.state ? "checked" : ""}> 启用开播前贴片提示</label>
            <label>开播贴片类型<select class="input" name="adsType">
              <option value="pic" ${ads.type === "pic" ? "selected" : ""}>图片贴片</option>
              <option value="vod" ${ads.type === "vod" ? "selected" : ""}>视频贴片</option>
            </select></label>
            <label>图片贴片展示时长（秒）<input class="input" type="number" name="picTime" min="1" max="30" value="${ads.picTime ?? 3}" required></label>
          </div>
          <label>图片贴片地址<div class="actions" style="gap:.5rem;flex-wrap:nowrap">
            <input class="input" name="picImg" value="${esc(ads.picImg || "")}" maxlength="500" placeholder="图片链接或点击上传">
            <button type="button" class="button" data-upload-for="picImg">${icon("upload", { size: 15 })} 上传图片</button>
            <input type="file" hidden data-file-for="picImg" accept="image/jpeg,image/png,image/webp,image/gif">
          </div></label>
          <label>图片贴片点击跳转链接<input class="input" name="picLink" value="${esc(ads.picLink || "")}" maxlength="500" placeholder="https://"></label>
          <label>视频贴片地址<div class="actions" style="gap:.5rem;flex-wrap:nowrap">
            <input class="input" name="vodUrl" value="${esc(ads.vodUrl || "")}" maxlength="500" placeholder="视频链接或点击上传">
            <button type="button" class="button" data-upload-for="vodUrl">${icon("upload", { size: 15 })} 上传视频</button>
            <input type="file" hidden data-file-for="vodUrl" accept="video/mp4,video/webm,video/ogg,.mp4,.webm">
          </div></label>
          <label>视频贴片点击跳转链接<input class="input" name="vodLink" value="${esc(ads.vodLink || "")}" maxlength="500" placeholder="https://"></label>
          <hr style="border:0;border-top:1px solid var(--line);margin:.5rem 0">
          <label class="check-label"><input type="checkbox" name="pauseState" ${ads.pauseState ? "checked" : ""}> 启用暂停画面提示图</label>
          <label>暂停提示图片地址<div class="actions" style="gap:.5rem;flex-wrap:nowrap">
            <input class="input" name="pausePic" value="${esc(ads.pausePic || "")}" maxlength="500" placeholder="图片链接或点击上传">
            <button type="button" class="button" data-upload-for="pausePic">${icon("upload", { size: 15 })} 上传图片</button>
            <input type="file" hidden data-file-for="pausePic" accept="image/jpeg,image/png,image/webp,image/gif">
          </div></label>
          <label>暂停图片点击跳转链接<input class="input" name="pauseLink" value="${esc(ads.pauseLink || "")}" maxlength="500" placeholder="https://"></label>
          <div class="actions">
            <button type="submit" class="button primary">保存贴片设置</button>
            <button type="button" class="button" data-dm-reset>还原默认设置</button>
          </div>
        </form>`;
        wireInlineUpload(body, "picImg", "image");
        wireInlineUpload(body, "vodUrl", "video");
        wireInlineUpload(body, "pausePic", "image");
        const form = body.querySelector("[data-dm-ads-form]");
        form.addEventListener("submit", async e => {
          e.preventDefault();
          statusEl.textContent = "正在保存…";
          try {
            cachedSettings = await api("/api/admin/danmaku/settings", {
              ads: {
                state: form.elements.adsState.checked,
                type: form.elements.adsType.value,
                picTime: Number(form.elements.picTime.value),
                picImg: form.elements.picImg.value.trim(),
                picLink: form.elements.picLink.value.trim(),
                vodUrl: form.elements.vodUrl.value.trim(),
                vodLink: form.elements.vodLink.value.trim(),
                pauseState: form.elements.pauseState.checked,
                pausePic: form.elements.pausePic.value.trim(),
                pauseLink: form.elements.pauseLink.value.trim(),
              },
            });
            statusEl.textContent = "贴片提示设置已保存。";
            toast("已保存贴片设置");
          } catch (error) { statusEl.textContent = error.message; }
        });
      }
      body.querySelector("[data-dm-reset]")?.addEventListener("click", async e => {
        if (!await confirmAction({ title: "还原播放器默认设置？", message: "基本参数与贴片设置将恢复为系统默认值，已有弹幕数据不受影响。", action: "还原", trigger: e.currentTarget })) return;
        cachedSettings = await api("/api/admin/danmaku/settings", { reset: true });
        paintStats();
        toast("已还原默认设置");
        renderSettings(adsMode);
      });
    } catch (error) {
      if (statusEl.isConnected) statusEl.textContent = error.message;
    }
  }

  function showSub(next) {
    currentSub = next;
    page = 1;
    q = "";
    for (const b of subBar.querySelectorAll("[data-sub]")) {
      const active = b.dataset.sub === next;
      b.classList.toggle("primary", active);
      b.setAttribute("aria-selected", String(active));
    }
    if (next === "list") renderList();
    else if (next === "reports") renderReports();
    else if (next === "settings") renderSettings(false);
    else if (next === "ads") renderSettings(true);
  }

  subBar.addEventListener("click", e => {
    const btn = e.target.closest("[data-sub]");
    if (btn && btn.dataset.sub !== currentSub) showSub(btn.dataset.sub);
  });

  refreshSettings().catch(() => {});
  showSub(currentSub);
}

export function mountUploadsAdmin(root, params) {
  const requested = params?.get("sub");
  let currentSub = Object.hasOwn(uploadSubTabs, requested) ? requested : "general";
  let settings = null;
  let page = 1;
  let q = "";
  let category = "";

  root.innerHTML = `<div class="ops-uploads-wrap">
    <nav class="actions ops-upload-subtabs" aria-label="上传配置切换" data-up-subtabs>
      ${Object.entries(uploadSubTabs).map(([key, label]) =>
        `<a class="button${key === currentSub ? " primary" : ""}" href="#admin?tab=uploads&sub=${key}" data-up-sub="${key}" ${key === currentSub ? 'aria-current="page"' : ""}>${label}</a>`
      ).join("")}
    </nav>
    <p class="small form-message" data-up-global-status role="status"></p>
    <div data-up-panel></div>
  </div>`;

  const panel = root.querySelector("[data-up-panel]");
  const globalStatus = root.querySelector("[data-up-global-status]");

  const fieldRow = (label, hint, controlHtml, { narrow = false } = {}) =>
    `<div class="ops-cfg-field${narrow ? " is-narrow" : ""}">
      <div class="ops-cfg-label"><strong>${esc(label)}</strong>${hint ? `<span>${esc(hint)}</span>` : ""}</div>
      ${controlHtml}
    </div>`;

  async function ensureSettings() {
    settings = await api("/api/admin/upload-settings");
    return settings;
  }

  function previewFtpUrl(baseUrl, rootDir, appendRootDir) {
    const cleanBase = String(baseUrl || "").trim().replace(/\/+$/, "");
    if (!cleanBase) return "";
    if (appendRootDir) {
      const rel = String(rootDir || "").trim().split("/").filter(Boolean).join("/");
      if (rel && !(cleanBase.endsWith("/" + rel) || cleanBase === rel)) {
        return `${cleanBase}/${rel}/example.jpg`;
      }
    }
    return `${cleanBase}/example.jpg`;
  }

  function renderDiagnosticBox(container, res, { onApplySuggestions } = {}) {
    const items = Array.isArray(res?.checks) ? res.checks : [];
    const badge = { ok: "✓", warn: "!", error: "✕" };
    const hasSuggestions = res && (res.suggestTls || res.suggestAppendRootDir !== null && res.suggestAppendRootDir !== undefined);
    container.hidden = false;
    container.className = `ops-diag-box ${res?.ok ? "is-ok" : "is-error"}`;
    container.innerHTML = `<div class="ops-diag-head">
        <span>${res?.ok ? "✓ " : "✕ "}${esc(res?.summary || (res?.ok ? "检测通过" : "检测未通过"))}</span>
        ${hasSuggestions ? '<button type="button" class="button primary" data-diag-apply>按检测建议自动修正并保存</button>' : ""}
      </div>
      <ul class="ops-diag-list">${items.map(c => `<li class="ops-diag-item is-${esc(c.level || "ok")}">
        <span class="ops-diag-dot">${badge[c.level] || "•"}</span>
        <div><strong>${esc(c.step || "")}：</strong>${esc(c.detail || "")}</div>
      </li>`).join("")}</ul>`;
    if (hasSuggestions && typeof onApplySuggestions === "function") {
      container.querySelector("[data-diag-apply]")?.addEventListener("click", () => onApplySuggestions(res));
    }
  }

  async function renderConfigForm(sub) {
    globalStatus.textContent = "正在读取上传配置…";
    try {
      const cfg = await ensureSettings();
      if (!root.isConnected) return;
      globalStatus.textContent = "";
      let title = "上传设置";
      let intro = "";
      let fieldsHtml = "";

      if (sub === "general") {
        title = "上传设置";
        fieldsHtml = `
          ${fieldRow("上传模式", "除选择的外，其它模式都将关闭",
            `<select class="input" name="mode">${uploadModes.map(([k, l]) => `<option value="${k}" ${cfg.mode === k ? "selected" : ""}>${l}</option>`).join("")}</select>`, { narrow: true })}
          ${fieldRow("文件类型上传限制", "控制全站允许上传的文件类别",
            `<select class="input" name="typeLimit">${typeLimits.map(([k, l]) => `<option value="${k}" ${cfg.typeLimit === k ? "selected" : ""}>${l}</option>`).join("")}</select>`, { narrow: true })}
          ${fieldRow("本地或 FTP 访问地址", "例如：https://img.example.com/（记得加 \"/\"），留空则使用本站 /api/uploads/；HTTPS 站点建议使用 https://",
            `<input class="input" name="publicBaseUrl" value="${esc(cfg.publicBaseUrl)}" maxlength="500" placeholder="https://img.example.com/">`)}
          ${fieldRow("本地存储地址", "可不填，不填为默认路径（站点数据目录 uploads）；Linux systemd 服务仅允许写入数据目录，一般留空即可",
            `<input class="input" name="localDir" value="${esc(cfg.localDir)}" maxlength="400" placeholder="留空使用默认目录 uploads">`)}
          ${fieldRow("图片最大上传大小", "单位 MB，只允许整数（1–500）",
            `<input class="input" type="number" name="maxImageMb" min="1" max="500" step="1" value="${cfg.maxImageMb}" required>`, { narrow: true })}
          ${fieldRow("媒体最大上传大小", "单位 MB，只允许整数（1–2048，视频/音频）",
            `<input class="input" type="number" name="maxMediaMb" min="1" max="2048" step="1" value="${cfg.maxMediaMb}" required>`, { narrow: true })}
          ${fieldRow("其他文件最大上传大小", "单位 MB，只允许整数（1–2048，办公文档/压缩包等）",
            `<input class="input" type="number" name="maxOtherMb" min="1" max="2048" step="1" value="${cfg.maxOtherMb}" required>`, { narrow: true })}`;
      } else if (sub === "cos") {
        const c = cfg.cos;
        title = "COS 上传配置";
        intro = 'COS 为腾讯云对象存储，和其它上传方式五选一配置即可。<a class="text-link" href="https://cloud.tencent.com/document/product/436" target="_blank" rel="noopener noreferrer">官方文档 ↗</a>';
        fieldsHtml = `
          ${fieldRow("AccessKey", "腾讯云 SecretId",
            `<input class="input" name="accessKey" value="${esc(c.accessKey)}" maxlength="256" placeholder="请输入 AccessKey" autocomplete="off">`)}
          ${fieldRow("SecretKey", c.hasSecretKey ? "已保存密钥，留空保留原值，重新输入将替换" : "仅在服务器端保存，不会回显",
            `<input class="input" type="password" name="secretKey" value="" maxlength="256" placeholder="${c.hasSecretKey ? "留空保留已保存的 SecretKey" : "请输入 SecretKey"}" autocomplete="new-password">
             ${c.hasSecretKey ? '<label class="check-label ops-clear-secret"><input type="checkbox" name="clearSecretKey"> 清除已保存的 SecretKey</label>' : ""}`)}
          ${fieldRow("地域节点 Region", "地域节点：如 ap-guangzhou",
            `<input class="input" name="region" value="${esc(c.region)}" maxlength="128" placeholder="请输入地域节点，如 ap-guangzhou">`)}
          ${fieldRow("存储桶名称 BucketName", "格式如 bucketname-1250000000",
            `<input class="input" name="bucket" value="${esc(c.bucket)}" maxlength="128" placeholder="请输入存储桶名称 BucketName">`)}
          ${fieldRow("访问地址 Path", "对象存储外网访问地址，格式为 https://外网域名，末尾不要加斜杠",
            `<input class="input" name="domain" value="${esc(c.domain)}" maxlength="500" placeholder="请输入访问地址 Path">`, { narrow: true })}
          ${fieldRow("文件夹名称", "直接输入名称，不要加斜杠",
            `<input class="input" name="folder" value="${esc(c.folder)}" maxlength="120" placeholder="请输入文件夹名称">`, { narrow: true })}`;
      } else if (sub === "oss") {
        const o = cfg.oss;
        title = "OSS 上传配置";
        intro = 'OSS 为阿里云对象存储，和其它上传方式五选一配置即可。<a class="text-link" href="https://help.aliyun.com/product/31815.html" target="_blank" rel="noopener noreferrer">官方文档 ↗</a>';
        fieldsHtml = `
          ${fieldRow("地域节点 Endpoint", "地域节点域名：如 oss-cn-beijing.aliyuncs.com",
            `<input class="input" name="endpoint" value="${esc(o.endpoint)}" maxlength="253" placeholder="请输入地域节点 Endpoint">`)}
          ${fieldRow("AccessKeyId", "",
            `<input class="input" name="accessKeyId" value="${esc(o.accessKeyId)}" maxlength="256" placeholder="请输入 AccessKeyId" autocomplete="off">`)}
          ${fieldRow("AccessKeySecret", o.hasAccessKeySecret ? "已保存密钥，留空保留原值，重新输入将替换" : "仅在服务器端保存，不会回显",
            `<input class="input" type="password" name="accessKeySecret" value="" maxlength="256" placeholder="${o.hasAccessKeySecret ? "留空保留已保存的 AccessKeySecret" : "请输入 AccessKeySecret"}" autocomplete="new-password">
             ${o.hasAccessKeySecret ? '<label class="check-label ops-clear-secret"><input type="checkbox" name="clearAccessKeySecret"> 清除已保存的 AccessKeySecret</label>' : ""}`)}
          ${fieldRow("存储桶名称 BucketName", "",
            `<input class="input" name="bucket" value="${esc(o.bucket)}" maxlength="128" placeholder="请输入存储桶名称 BucketName">`)}
          ${fieldRow("访问地址", "对象存储外网访问地址，格式为 https://外网域名/，末尾记得加斜杠",
            `<input class="input" name="domain" value="${esc(o.domain)}" maxlength="500" placeholder="请输入访问地址">`, { narrow: true })}
          ${fieldRow("文件夹名称", "直接输入名称，不要加斜杠",
            `<input class="input" name="folder" value="${esc(o.folder)}" maxlength="120" placeholder="请输入文件夹名称">`, { narrow: true })}`;
      } else if (sub === "qiniu") {
        const qn = cfg.qiniu;
        title = "七牛云上传配置";
        intro = '七牛云对象存储，和其它上传方式五选一配置即可。<a class="text-link" href="https://developer.qiniu.com/kodo" target="_blank" rel="noopener noreferrer">官方文档 ↗</a>';
        fieldsHtml = `
          ${fieldRow("七牛云访问域名", "如 https://cdn.example.com",
            `<input class="input" name="domain" value="${esc(qn.domain)}" maxlength="500" placeholder="请输入七牛云访问域名">`)}
          ${fieldRow("七牛云 AccessKey", "",
            `<input class="input" name="accessKey" value="${esc(qn.accessKey)}" maxlength="256" placeholder="请输入七牛云 AccessKey" autocomplete="off">`)}
          ${fieldRow("七牛云 SecretKey", qn.hasSecretKey ? "已保存密钥，留空保留原值，重新输入将替换" : "仅在服务器端保存，不会回显",
            `<input class="input" type="password" name="secretKey" value="" maxlength="256" placeholder="${qn.hasSecretKey ? "留空保留已保存的 SecretKey" : "请输入七牛云 SecretKey"}" autocomplete="new-password">
             ${qn.hasSecretKey ? '<label class="check-label ops-clear-secret"><input type="checkbox" name="clearSecretKey"> 清除已保存的 SecretKey</label>' : ""}`)}
          ${fieldRow("存储桶名称", "",
            `<input class="input" name="bucket" value="${esc(qn.bucket)}" maxlength="128" placeholder="请输入存储桶名称">`)}
          ${fieldRow("上传机房区域", "请选择与存储桶一致的七牛上传区域",
            `<select class="input" name="uploadHost">${qiniuRegions.map(([u, l]) => `<option value="${u}" ${qn.uploadHost === u ? "selected" : ""}>${l}</option>`).join("")}</select>`, { narrow: true })}`;
      } else if (sub === "ftp") {
        const f = cfg.ftp;
        title = "FTP 上传配置";
        intro = "配置远程 FTP / FTPS 上传。支持自动兼容强制 TLS 的主机与 TLS 会话复用，填写后可点击「测试 FTP 连接」实时校验连接、目录、上传与外链映射。";
        fieldsHtml = `
          ${fieldRow("FTP 地址", "填写域名或者 IP 地址，不要带 ftp:// 请求头或端口号",
            `<input class="input" name="host" value="${esc(f.host)}" maxlength="253" placeholder="例如 ftp.example.com">`)}
          ${fieldRow("FTP 端口号", "默认 21（隐式 FTPS 通常为 990）",
            `<input class="input" type="number" name="port" min="1" max="65535" step="1" value="${f.port}" required>`, { narrow: true })}
          ${fieldRow("FTP 用户名", "部分虚拟主机 FTP 用户名需带 @域名",
            `<input class="input" name="username" value="${esc(f.username)}" maxlength="160" placeholder="请输入 FTP 用户名" autocomplete="off">`)}
          ${fieldRow("FTP 密码", f.hasPassword ? "已保存密码，留空保留原值，重新输入将替换" : "仅在服务器端保存，不会回显",
            `<input class="input" type="password" name="password" value="" maxlength="256" placeholder="${f.hasPassword ? "留空保留已保存的 FTP 密码" : "请输入 FTP 密码"}" autocomplete="new-password">
             ${f.hasPassword ? '<label class="check-label ops-clear-secret"><input type="checkbox" name="clearPassword"> 清除已保存的 FTP 密码</label>' : ""}`)}
          ${fieldRow("FTP 根目录", "例如 /app 或 /uploads（支持自动切换已有目录或逐级创建）",
            `<input class="input" name="rootDir" value="${esc(f.rootDir)}" maxlength="200" placeholder="/uploads">`)}
          ${fieldRow("FTP 外链访问地址", "与「上传设置 → 本地或 FTP 访问地址」保持同步；HTTPS 站点建议使用 https://",
            `<input class="input" name="publicBaseUrl" value="${esc(cfg.publicBaseUrl)}" maxlength="500" placeholder="https://img.example.com/uploads/">`)}
          <div class="ops-cfg-checks">
            <label class="check-label"><input type="checkbox" name="passive" ${f.passive ? "checked" : ""}> 启用被动模式 (PASV)</label>
            <label class="check-label"><input type="checkbox" name="useTls" ${f.useTls ? "checked" : ""}> 启用加密传输 (FTPS / TLS)</label>
            <label class="check-label"><input type="checkbox" name="appendRootDir" ${f.appendRootDir ? "checked" : ""}> 访问地址自动拼接 FTP 根目录</label>
          </div>
          <div class="ops-url-preview" data-ftp-url-preview></div>`;
      }

      const modeMismatch = sub !== "general" && cfg.mode !== sub;
      const bannerHtml = modeMismatch
        ? `<div class="ops-cfg-banner" role="note">
            <span>当前全站生效模式为「<strong>${esc(uploadModeLabels[cfg.mode] || cfg.mode)}</strong>」，仅保存此处配置不会自动切换生效模式。</span>
            <button type="button" class="button primary" data-activate-mode>保存并切换为${esc(uploadModeLabels[sub])}</button>
          </div>`
        : "";

      panel.innerHTML = `<section class="ops-box ops-cfg-card">
        <header class="ops-cfg-head">
          <h2>${esc(title)}</h2>
          <span class="tag">当前生效模式：${esc(uploadModeLabels[cfg.mode] || cfg.mode)}</span>
        </header>
        ${intro ? `<p class="small muted ops-cfg-intro">${intro}</p>` : ""}
        ${bannerHtml}
        <form class="ops-cfg-form" data-up-cfg-form autocomplete="off">
          ${fieldsHtml}
          <div class="ops-cfg-submit">
            <button type="submit" class="ops-cfg-save">保存修改</button>
            ${sub === "ftp" ? '<button type="button" class="button" data-up-test>测试 FTP 连接</button>' : ""}
            ${sub === "general" ? '<button type="button" class="button" data-up-test>检测当前存储</button><button type="button" class="button" data-up-reset>还原默认设置</button>' : ""}
          </div>
          <p class="small form-message" data-cfg-msg role="status"></p>
          <div data-cfg-diag hidden></div>
        </form>
      </section>`;

      const form = panel.querySelector("[data-up-cfg-form]");
      const msg = panel.querySelector("[data-cfg-msg]");
      const diagBox = panel.querySelector("[data-cfg-diag]");

      function buildPayload({ activateMode = false } = {}) {
        const el = form.elements;
        if (sub === "general") {
          return {
            section: "general",
            mode: el.mode.value,
            typeLimit: el.typeLimit.value,
            publicBaseUrl: el.publicBaseUrl.value.trim(),
            localDir: el.localDir.value.trim(),
            maxImageMb: Number(el.maxImageMb.value),
            maxMediaMb: Number(el.maxMediaMb.value),
            maxOtherMb: Number(el.maxOtherMb.value),
          };
        }
        if (sub === "cos") {
          return {
            section: "cos",
            activateMode,
            cos: {
              accessKey: el.accessKey.value.trim(),
              secretKey: el.secretKey.value,
              clearSecretKey: Boolean(el.clearSecretKey?.checked),
              region: el.region.value.trim(),
              bucket: el.bucket.value.trim(),
              domain: el.domain.value.trim(),
              folder: el.folder.value.trim(),
            },
          };
        }
        if (sub === "oss") {
          return {
            section: "oss",
            activateMode,
            oss: {
              endpoint: el.endpoint.value.trim(),
              accessKeyId: el.accessKeyId.value.trim(),
              accessKeySecret: el.accessKeySecret.value,
              clearAccessKeySecret: Boolean(el.clearAccessKeySecret?.checked),
              bucket: el.bucket.value.trim(),
              domain: el.domain.value.trim(),
              folder: el.folder.value.trim(),
            },
          };
        }
        if (sub === "qiniu") {
          return {
            section: "qiniu",
            activateMode,
            qiniu: {
              domain: el.domain.value.trim(),
              accessKey: el.accessKey.value.trim(),
              secretKey: el.secretKey.value,
              clearSecretKey: Boolean(el.clearSecretKey?.checked),
              bucket: el.bucket.value.trim(),
              uploadHost: el.uploadHost.value,
            },
          };
        }
        return {
          section: "ftp",
          activateMode,
          publicBaseUrl: el.publicBaseUrl.value.trim(),
          ftp: {
            host: el.host.value.trim(),
            port: Number(el.port.value),
            username: el.username.value.trim(),
            password: el.password.value,
            clearPassword: Boolean(el.clearPassword?.checked),
            rootDir: el.rootDir.value.trim(),
            passive: el.passive.checked,
            useTls: el.useTls.checked,
            appendRootDir: el.appendRootDir.checked,
          },
        };
      }

      if (sub === "ftp") {
        const previewEl = panel.querySelector("[data-ftp-url-preview]");
        const updatePreview = () => {
          const el = form.elements;
          const base = el.publicBaseUrl.value.trim();
          const rootVal = el.rootDir.value.trim();
          const append = el.appendRootDir.checked;
          const sample = previewFtpUrl(base, rootVal, append);
          const mixedWarn = location.protocol === "https:" && /^http:\/\//i.test(base);
          previewEl.innerHTML = sample
            ? `<span>上传后文件访问链接预览：</span><code>${esc(sample)}</code>
               ${mixedWarn ? '<span class="ops-url-warn">提示：当前站点使用 HTTPS，若图片/视频外链为 http:// 可能被浏览器混合内容策略拦截或加载失败，建议改用 https://。</span>' : ""}`
            : '<span class="ops-url-warn">尚未填写「FTP 外链访问地址」，实际上传将会被拦截，请先填写该地址。</span>';
        };
        updatePreview();
        for (const name of ["publicBaseUrl", "rootDir", "appendRootDir"]) {
          form.elements[name]?.addEventListener("input", updatePreview);
          form.elements[name]?.addEventListener("change", updatePreview);
        }
      }

      async function saveForm({ activateMode = false } = {}) {
        const btn = form.querySelector('button[type="submit"]');
        btn.disabled = true;
        msg.textContent = "正在保存…";
        try {
          settings = await api("/api/admin/upload-settings", buildPayload({ activateMode }));
          toast(activateMode ? `${title}已保存并设为当前生效模式` : `${title}已保存`);
          renderConfigForm(sub);
        } catch (error) {
          msg.textContent = error.message;
          btn.disabled = false;
        }
      }

      form.addEventListener("submit", event => {
        event.preventDefault();
        saveForm({ activateMode: false });
      });

      panel.querySelector("[data-activate-mode]")?.addEventListener("click", () => {
        saveForm({ activateMode: true });
      });

      panel.querySelector("[data-up-test]")?.addEventListener("click", async event => {
        const testBtn = event.currentTarget;
        const orig = testBtn.textContent;
        testBtn.disabled = true;
        testBtn.textContent = "正在检测…";
        msg.textContent = "正在执行实时连接与写入检测（最多约 15 秒）…";
        diagBox.hidden = true;
        try {
          const payload = buildPayload();
          const testBody = sub === "general"
            ? { section: payload.mode, publicBaseUrl: payload.publicBaseUrl, localDir: payload.localDir }
            : payload;
          const res = await api("/api/admin/upload-settings/test", testBody, { timeout: 35000 });
          msg.textContent = "";
          renderDiagnosticBox(diagBox, res, {
            onApplySuggestions: async result => {
              if (sub === "ftp") {
                if (result.suggestTls) form.elements.useTls.checked = true;
                if (typeof result.suggestAppendRootDir === "boolean") {
                  form.elements.appendRootDir.checked = result.suggestAppendRootDir;
                }
                await saveForm({ activateMode: !result.modeActive });
              }
            },
          });
        } catch (error) {
          msg.textContent = error.message;
        } finally {
          testBtn.disabled = false;
          testBtn.textContent = orig;
        }
      });

      panel.querySelector("[data-up-reset]")?.addEventListener("click", async e => {
        if (!await confirmAction({
          title: "还原全部上传配置为默认值？",
          message: "将切回本地默认存储并清空已保存的云存储/FTP 凭据，不会删除已上传的文件。",
          action: "还原",
          trigger: e.currentTarget,
        })) return;
        settings = await api("/api/admin/upload-settings", { reset: true });
        toast("上传配置已还原为默认值");
        renderConfigForm("general");
      });
    } catch (error) {
      if (globalStatus.isConnected) globalStatus.textContent = error.message;
    }
  }

  async function renderFiles() {
    globalStatus.textContent = "";
    const cfg = settings || await ensureSettings().catch(() => ({ mode: "local", maxImageMb: 12, maxMediaMb: 100, maxOtherMb: 20 }));
    if (!root.isConnected) return;
    panel.innerHTML = `<dl class="ops-metrics" data-up-stats>
      <div class="ops-metric ops-blue"><dt><span class="ops-icon-tile">${icon("folder", { size: 19 })}</span>文件总数</dt><dd><strong data-up-total>-</strong> <span>个</span></dd></div>
      <div class="ops-metric ops-jade"><dt><span class="ops-icon-tile">${icon("upload", { size: 19 })}</span>已用空间</dt><dd><strong data-up-bytes>-</strong></dd></div>
      <div class="ops-metric ops-amber"><dt><span class="ops-icon-tile">${icon("image", { size: 19 })}</span>图片 / 视频</dt><dd><strong data-up-media>-</strong></dd></div>
      <div class="ops-metric ops-violet"><dt><span class="ops-icon-tile">${icon("settings", { size: 19 })}</span>当前存储模式</dt><dd><strong>${esc(uploadModeLabels[cfg.mode] || cfg.mode)}</strong></dd></div>
    </dl>
    <section class="panel admin-section">
      <div class="ops-dropzone" data-dropzone tabindex="0" role="button" aria-label="点击或拖拽文件到此上传">
        ${icon("upload", { size: 28 })}
        <div>
          <strong>点击选择文件，或将图片、视频、音频、文档拖拽到此处上传</strong>
          <p class="small muted">当前生效模式：${esc(uploadModeLabels[cfg.mode] || cfg.mode)} · 限制：图片 ≤${cfg.maxImageMb}MB、媒体 ≤${cfg.maxMediaMb}MB、其他文件 ≤${cfg.maxOtherMb}MB。</p>
        </div>
        <input type="file" hidden multiple data-up-input>
      </div>
      <div class="re-upload-bar" data-up-bar hidden style="border-radius:.6rem;margin-bottom:1rem">
        <span data-up-label>正在上传…</span>
        <progress max="100" value="0" data-up-prog></progress>
      </div>
      <div class="ops-upload-alert" data-up-alert hidden role="alert"></div>
      <div class="admin-toolbar">
        <div class="actions" data-up-cats>${Object.entries(uploadCats).map(([k, l]) =>
          `<button type="button" class="button${k === category ? " primary" : ""}" data-cat="${k}">${l}</button>`
        ).join("")}</div>
        <form class="admin-search" data-up-search style="margin-left:auto">
          <input class="input" type="search" name="q" value="${esc(q)}" placeholder="搜索文件名或上传者">
          <button type="submit" class="button">搜索</button>
        </form>
      </div>
      <p class="small form-message" data-up-status role="status"></p>
      <div data-up-list></div>
    </section>`;

    const dropzone = panel.querySelector("[data-dropzone]");
    const fileInput = panel.querySelector("[data-up-input]");
    const upBar = panel.querySelector("[data-up-bar]");
    const upLabel = panel.querySelector("[data-up-label]");
    const upProg = panel.querySelector("[data-up-prog]");
    const alertEl = panel.querySelector("[data-up-alert]");
    const statusEl = panel.querySelector("[data-up-status]");
    const listEl = panel.querySelector("[data-up-list]");

    async function load() {
      statusEl.textContent = "正在加载文件列表…";
      try {
        const data = await api(`/api/admin/uploads?page=${page}&q=${encodeURIComponent(q)}&category=${encodeURIComponent(category)}`);
        if (!panel.isConnected) return;
        statusEl.textContent = "";
        const st = data.stats || {};
        panel.querySelector("[data-up-total]").textContent = String(st.total ?? 0);
        panel.querySelector("[data-up-bytes]").textContent = formatBytes(st.totalBytes || 0);
        panel.querySelector("[data-up-media]").textContent = `${st.image ?? 0} / ${st.video ?? 0}`;

        listEl.innerHTML = data.rows.length ? `<div class="admin-table-wrap"><table class="admin-table">
          <thead><tr><th>文件预览与名称</th><th>类型 / 存储</th><th>访问地址</th><th>上传者 / 时间</th><th>操作</th></tr></thead>
          <tbody>${data.rows.map(row => `<tr>
            <th scope="row"><div class="ops-file-cell">
              ${row.category === "image" ? `<img class="ops-file-thumb" src="${esc(row.url)}" alt="" loading="lazy">`
                : `<span class="ops-file-icon">${icon(row.category === "video" ? "video" : "fileText", { size: 20 })}</span>`}
              <div>${esc(row.filename)}<small>${esc(row.ext.toUpperCase())} · ${formatBytes(row.size)}</small></div>
            </div></th>
            <td><span class="tag">${esc(uploadCats[row.category] || row.category)}</span><small>${esc(uploadModeLabels[row.storageMode] || row.storageMode || "本地存储")}</small></td>
            <td><code class="ops-url-code">${esc(row.url)}</code></td>
            <td>${esc(row.uploader || "-")}<small>${esc(displayDate(row.createdAt))}</small></td>
            <td class="admin-row-actions">
              <button type="button" class="button" data-copy-url="${esc(row.url)}">复制链接</button>
              <a class="button" href="${esc(row.url)}" target="_blank" rel="noopener noreferrer">${row.category === "document" ? "下载" : "查看"}</a>
              <button type="button" class="button" data-del-file="${esc(row.id)}" data-file-name="${esc(row.filename)}">删除</button>
            </td>
          </tr>`).join("")}</tbody></table></div>${pagination(data)}` : '<p class="muted">暂时还没有上传的文件。</p>';
      } catch (error) {
        if (statusEl.isConnected) statusEl.textContent = error.message;
      }
    }

    async function handleFiles(fileList) {
      const files = [...(fileList || [])];
      if (!files.length) return;
      upBar.hidden = false;
      alertEl.hidden = true;
      alertEl.textContent = "";
      let ok = 0;
      const errors = [];
      for (let i = 0; i < files.length; i++) {
        const f = files[i];
        upLabel.textContent = `正在上传 (${i + 1}/${files.length})：${f.name} (${formatBytes(f.size)})`;
        upProg.value = 1;
        try {
          await uploadFile(f, {
            onProgress: (p, info) => {
              upProg.value = p;
              upLabel.textContent = `(${i + 1}/${files.length}) ${f.name} · ${info?.text || `${p}%`}`;
            },
          });
          ok++;
        } catch (error) {
          errors.push(`${f.name}：${error.message}`);
        }
      }
      upBar.hidden = true;
      if (errors.length) {
        alertEl.hidden = false;
        alertEl.textContent = errors.join("；");
        toast(errors[0]);
      }
      if (ok) {
        toast(`成功上传 ${ok} 个文件`);
        page = 1;
        load();
      }
    }

    dropzone.addEventListener("click", () => fileInput.click());
    dropzone.addEventListener("keydown", e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); fileInput.click(); } });
    dropzone.addEventListener("dragover", e => { e.preventDefault(); dropzone.classList.add("is-over"); });
    dropzone.addEventListener("dragleave", () => dropzone.classList.remove("is-over"));
    dropzone.addEventListener("drop", e => {
      e.preventDefault();
      dropzone.classList.remove("is-over");
      handleFiles([...(e.dataTransfer?.files || [])]);
    });
    fileInput.addEventListener("change", () => {
      const files = [...(fileInput.files || [])];
      fileInput.value = "";
      handleFiles(files);
    });
    panel.querySelector("[data-up-cats]").addEventListener("click", e => {
      const btn = e.target.closest("[data-cat]");
      if (!btn) return;
      category = btn.dataset.cat;
      page = 1;
      for (const b of panel.querySelectorAll("[data-cat]")) b.classList.toggle("primary", b.dataset.cat === category);
      load();
    });
    panel.querySelector("[data-up-search]").addEventListener("submit", e => {
      e.preventDefault();
      q = e.currentTarget.elements.q.value.trim();
      page = 1;
      load();
    });
    listEl.addEventListener("click", async e => {
      const btn = e.target.closest("button");
      if (!btn) return;
      if (btn.dataset.page) { page = Number(btn.dataset.page); load(); return; }
      if (btn.dataset.copyUrl) {
        const full = btn.dataset.copyUrl;
        try { await navigator.clipboard.writeText(full); toast("已复制文件链接"); }
        catch { toast(`文件链接：${full}`); }
      } else if (btn.dataset.delFile) {
        if (!await confirmAction({
          title: `删除文件「${btn.dataset.fileName}」？`,
          message: "删除后，引用该地址的档案配图、视频或附件将无法访问。",
          action: "删除文件",
          trigger: btn,
        })) return;
        try {
          await api(`/api/admin/uploads/${encodeURIComponent(btn.dataset.delFile)}`, { action: "delete" });
          toast("文件已删除");
          load();
        } catch (error) { statusEl.textContent = error.message; }
      }
    });
    load();
  }

  if (currentSub === "files") renderFiles();
  else renderConfigForm(currentSub);
}

export function mountAiModerationAdmin(root, params, { onSummaryChange, refreshPublic } = {}) {
  let statusFilter = ["pending", "all", "approved", "removed"].includes(params?.get("status")) ? params.get("status") : "pending";
  let typeFilter = ["", "review", "danmaku", "submission"].includes(params?.get("type")) ? params.get("type") : "";
  let riskFilter = ["", "high", "suspect", "safe"].includes(params?.get("risk")) ? params.get("risk") : "";
  let q = "";
  let page = 1;
  let latestSummary = null;

  root.innerHTML = `<div class="ops-mod-wrap">
    <dl class="ops-metrics" data-mod-stats>
      <div class="ops-metric ops-rose"><dt><span class="ops-icon-tile">${icon("flag", { size: 19 })}</span>待人工复核</dt><dd><strong data-ms-pending>-</strong> <span>条</span></dd></div>
      <div class="ops-metric ops-amber"><dt><span class="ops-icon-tile">${icon("shieldCheck", { size: 19 })}</span>高风险 / 疑似</dt><dd><strong data-ms-split>-</strong></dd></div>
      <div class="ops-metric ops-blue"><dt><span class="ops-icon-tile">${icon("danmaku", { size: 19 })}</span>评论 / 弹幕 / 档案</dt><dd><strong data-ms-types>-</strong></dd></div>
      <div class="ops-metric ops-jade"><dt><span class="ops-icon-tile">${icon("sparkles", { size: 19 })}</span>AI 引擎状态</dt><dd><strong data-ms-ai>-</strong></dd></div>
    </dl>

    <section class="panel admin-section">
      <div class="ops-mod-head-bar">
        <div class="actions" role="tablist" aria-label="审核状态筛选" data-mod-status-tabs>
          ${[["pending", "待人工复核"], ["all", "全部记录"], ["approved", "已放行"], ["removed", "已违规处理"]].map(([k, l]) =>
            `<button type="button" class="button${k === statusFilter ? " primary" : ""}" data-mstatus="${k}" role="tab" aria-selected="${k === statusFilter}">${l}</button>`
          ).join("")}
        </div>
        <div class="actions">
          <button type="button" class="button primary" data-mod-scan>${icon("sparkles", { size: 15 })} AI 扫描近期未审内容</button>
          <a class="button" href="#admin?tab=assistant">AI 模型配置</a>
        </div>
      </div>

      <details class="admin-rules ops-mod-settings-box" data-mod-cfg-box>
        <summary>自动审核范围与自定义敏感词设置</summary>
        <form class="site-form" data-mod-cfg-form style="margin-top:.75rem">
          <div class="ops-cfg-checks">
            <label class="check-label"><input type="checkbox" name="enabled"> 启用内容安全自动审核</label>
            <label class="check-label"><input type="checkbox" name="auditReviews"> 审核用户评论</label>
            <label class="check-label"><input type="checkbox" name="auditDanmaku"> 审核视频弹幕</label>
            <label class="check-label"><input type="checkbox" name="auditSubmissions"> 审核非遗档案投稿</label>
          </div>
          <label>自定义违禁词 / 高亮敏感词（以英文逗号或换行隔开，命中即高亮提醒）
            <textarea class="input" name="extraKeywords" rows="2" maxlength="2000" placeholder="例如：代刷,外挂,广告链接"></textarea>
          </label>
          <div class="actions">
            <button type="submit" class="button primary">保存审核规则</button>
            <span class="small muted" data-mod-cfg-msg role="status"></span>
          </div>
        </form>
      </details>

      <div class="admin-toolbar" style="margin-top:.9rem">
        <div class="actions">
          <select class="input" data-mod-type aria-label="按内容类型筛选">
            <option value="">全部类型</option>
            <option value="review" ${typeFilter === "review" ? "selected" : ""}>用户评论</option>
            <option value="danmaku" ${typeFilter === "danmaku" ? "selected" : ""}>视频弹幕</option>
            <option value="submission" ${typeFilter === "submission" ? "selected" : ""}>非遗档案投稿</option>
          </select>
          <select class="input" data-mod-risk aria-label="按风险等级筛选">
            <option value="">全部风险</option>
            <option value="high" ${riskFilter === "high" ? "selected" : ""}>高风险违禁</option>
            <option value="suspect" ${riskFilter === "suspect" ? "selected" : ""}>疑似风险</option>
            <option value="safe" ${riskFilter === "safe" ? "selected" : ""}>安全通过</option>
          </select>
        </div>
        <form class="admin-search" data-mod-search style="margin-left:auto">
          <input class="input" type="search" name="q" value="${esc(q)}" placeholder="搜索正文、作者、条目或理由">
          <button type="submit" class="button">搜索</button>
        </form>
      </div>
      <p class="small form-message" data-mod-status role="status"></p>
      <div data-mod-list></div>
    </section>
  </div>`;

  const listEl = root.querySelector("[data-mod-list]");
  const statusEl = root.querySelector("[data-mod-status]");
  const cfgForm = root.querySelector("[data-mod-cfg-form]");
  const cfgMsg = root.querySelector("[data-mod-cfg-msg]");
  const scanBtn = root.querySelector("[data-mod-scan]");

  function paintSummary(summary) {
    if (!summary) return;
    latestSummary = summary;
    root.querySelector("[data-ms-pending]").textContent = String(summary.pendingTotal ?? 0);
    root.querySelector("[data-ms-split]").textContent = `${summary.highCount ?? 0} / ${summary.suspectCount ?? 0}`;
    const bt = summary.byType || {};
    root.querySelector("[data-ms-types]").textContent = `${bt.review ?? 0} / ${bt.danmaku ?? 0} / ${bt.submission ?? 0}`;
    root.querySelector("[data-ms-ai]").textContent = summary.aiReady ? (summary.aiModel || "已接入") : "仅规则预检";
    const s = summary.settings || {};
    cfgForm.elements.enabled.checked = s.enabled !== false;
    cfgForm.elements.auditReviews.checked = s.auditReviews !== false;
    cfgForm.elements.auditDanmaku.checked = s.auditDanmaku !== false;
    cfgForm.elements.auditSubmissions.checked = s.auditSubmissions !== false;
    if (document.activeElement !== cfgForm.elements.extraKeywords) {
      cfgForm.elements.extraKeywords.value = s.extraKeywords || "";
    }
    if (typeof onSummaryChange === "function") onSummaryChange(summary);
  }

  function renderCard(row) {
    const isPending = row.reviewStatus === "pending";
    const cats = (row.categories || []).map(c => `<span class="ops-risk-cat">${esc(c)}</span>`).join("");
    const hlTerms = (row.highlights || []).map(t => `<mark class="ai-hl-risk">${esc(t)}</mark>`).join(" ");
    const removeLabel = row.targetType === "submission" ? "退回违规稿件" : (row.targetType === "danmaku" ? "删除违规弹幕" : "删除违规评论");
    const subLink = row.targetType === "submission"
      ? `<a class="button" href="#admin?tab=submissions&status=pending&submission=${encodeURIComponent(row.targetId)}">打开完整稿件 ↗</a>`
      : "";
    return `<article class="ops-mod-card is-${esc(row.riskLevel)}${isPending ? " is-pending" : ""}">
      <header class="ops-mod-card-head">
        <div class="ops-mod-badges">
          <span class="ops-risk-pill is-${esc(row.riskLevel)}">${esc(modRiskLabels[row.riskLevel] || row.riskLevel)}</span>
          <span class="tag">${esc(modTypeLabels[row.targetType] || row.targetType)}</span>
          ${cats}
          <span class="small muted">${esc(modSourceLabels[row.source] || row.source)}${row.model ? ` (${esc(row.model)})` : ""}</span>
        </div>
        <span class="small muted">${esc(modStatusLabels[row.reviewStatus] || row.reviewStatus)}${row.reviewedBy ? ` · 复核人 ${esc(row.reviewedBy)}` : ""}</span>
      </header>
      <div class="ops-mod-meta small muted">
        <strong>${esc(row.author || "匿名用户")}</strong> · ${esc(row.subject || `${row.targetType}#${row.targetId}`)} · ${esc(displayDate(row.updatedAt))}
      </div>
      <div class="ops-mod-excerpt">${highlightFlaggedText(row.content, row.highlights)}</div>
      <div class="ops-mod-reason small">
        <strong>审核提示：</strong>${esc(row.reason || "未检出明显违禁词")}
        ${hlTerms ? `<span class="ops-mod-hl-terms">命中片段：${hlTerms}</span>` : ""}
      </div>
      <footer class="ops-mod-actions">
        ${isPending ? `<button type="button" class="button" data-mod-act="approve" data-mod-id="${row.id}">放行 / 误报</button>
          <button type="button" class="button primary" data-mod-act="remove" data-mod-id="${row.id}" data-mod-type="${esc(row.targetType)}">${removeLabel}</button>` : ""}
        <button type="button" class="button" data-mod-act="rescan" data-mod-id="${row.id}">重新 AI 复检</button>
        ${subLink}
      </footer>
    </article>`;
  }

  async function load() {
    statusEl.textContent = "正在加载 AI 审核队列…";
    try {
      const qs = new URLSearchParams({
        page: String(page), status: statusFilter, type: typeFilter, risk: riskFilter, q,
      });
      const data = await api(`/api/admin/moderation?${qs}`);
      if (!root.isConnected) return;
      statusEl.textContent = "";
      paintSummary(data.summary);
      listEl.innerHTML = data.rows.length
        ? `<div class="ops-mod-list">${data.rows.map(renderCard).join("")}</div>${pagination(data)}`
        : `<p class="muted">${statusFilter === "pending" ? "当前没有待人工复核的疑似违禁内容。" : "没有符合筛选条件的审核记录。"}</p>`;
    } catch (error) {
      if (statusEl.isConnected) statusEl.textContent = error.message;
    }
  }

  root.querySelector("[data-mod-status-tabs]").addEventListener("click", e => {
    const btn = e.target.closest("[data-mstatus]");
    if (!btn) return;
    statusFilter = btn.dataset.mstatus;
    page = 1;
    for (const b of root.querySelectorAll("[data-mstatus]")) {
      const active = b.dataset.mstatus === statusFilter;
      b.classList.toggle("primary", active);
      b.setAttribute("aria-selected", String(active));
    }
    load();
  });
  root.querySelector("[data-mod-type]").addEventListener("change", e => { typeFilter = e.target.value; page = 1; load(); });
  root.querySelector("[data-mod-risk]").addEventListener("change", e => { riskFilter = e.target.value; page = 1; load(); });
  root.querySelector("[data-mod-search]").addEventListener("submit", e => {
    e.preventDefault();
    q = e.currentTarget.elements.q.value.trim();
    page = 1;
    load();
  });

  cfgForm.addEventListener("submit", async e => {
    e.preventDefault();
    cfgMsg.textContent = "正在保存…";
    try {
      const saved = await api("/api/admin/moderation/settings", {
        enabled: cfgForm.elements.enabled.checked,
        auditReviews: cfgForm.elements.auditReviews.checked,
        auditDanmaku: cfgForm.elements.auditDanmaku.checked,
        auditSubmissions: cfgForm.elements.auditSubmissions.checked,
        extraKeywords: cfgForm.elements.extraKeywords.value,
      });
      if (latestSummary) latestSummary.settings = saved;
      cfgMsg.textContent = "审核规则已保存并立即生效。";
      toast("AI 审核规则已保存");
    } catch (error) {
      cfgMsg.textContent = error.message;
    }
  });

  scanBtn.addEventListener("click", async () => {
    const orig = scanBtn.innerHTML;
    scanBtn.disabled = true;
    scanBtn.textContent = "正在扫描分析…";
    statusEl.textContent = "正在调用 AI 与违禁规则批量检测近期评论、弹幕与待审档案…";
    try {
      const res = await api("/api/admin/moderation/scan", {}, { timeout: 60000 });
      if (!root.isConnected) return;
      paintSummary(res.summary);
      toast(`已扫描 ${res.scanned} 条内容，检出 ${res.flagged} 条风险项`);
      await load();
    } catch (error) {
      if (statusEl.isConnected) statusEl.textContent = error.message;
    } finally {
      scanBtn.disabled = false;
      scanBtn.innerHTML = orig;
    }
  });

  listEl.addEventListener("click", async e => {
    const btn = e.target.closest("button");
    if (!btn) return;
    if (btn.dataset.page) { page = Number(btn.dataset.page); load(); return; }
    const act = btn.dataset.modAct;
    const id = Number(btn.dataset.modId);
    if (!act || !id) return;
    if (act === "remove") {
      const targetType = btn.dataset.modType;
      const msg = targetType === "submission"
        ? "确认违规后将把该档案投稿退回修改，并附上 AI 审核说明。"
        : "确认违规后将立即从公开页面永久删除该条内容。";
      if (!await confirmAction({ title: "确认人工复核为违规并处理？", message: msg, action: "确认处理", trigger: btn })) return;
    }
    btn.disabled = true;
    try {
      const res = await api(`/api/admin/moderation/${id}`, { action: act }, { timeout: 30000 });
      if (res.summary) paintSummary(res.summary);
      if (act === "remove" && typeof refreshPublic === "function") {
        try { await refreshPublic(); } catch { /* ignore */ }
      }
      toast(act === "approve" ? "已人工放行" : (act === "remove" ? "已处理违规内容" : "已完成重新 AI 复检"));
      await load();
    } catch (error) {
      statusEl.textContent = error.message;
      btn.disabled = false;
    }
  });

  load();
}

const chatModeLabels = { ai: "AI 深度回答", archive: "站内档案", vision: "看图识菜" };
const chatWebStatusLabels = {
  disabled: "未启用模型",
  unconfigured: "未配置模型",
  unsupported: "第三方接口未联网",
  privacy: "隐私保护未联网",
  not_called: "未触发联网",
  no_sources: "无可用网页结果",
  search_failed: "搜索请求失败",
  model_failed: "模型回复异常",
  model_truncated: "模型输出截断",
  no_verified_answer: "回答未匹配引用",
  busy: "并发繁忙降级",
  quota: "今日额度已满",
};

function safeExternalHref(raw) {
  if (typeof raw !== "string") return "";
  try {
    const u = new URL(raw);
    return (u.protocol === "https:" || u.protocol === "http:") && !u.username && !u.password ? u.href : "";
  } catch { return ""; }
}

export function mountAiChatsAdmin(root, params) {
  let modeFilter = ["", "ai", "archive", "vision"].includes(params?.get("mode")) ? params.get("mode") : "";
  let audienceFilter = ["", "user", "guest"].includes(params?.get("audience")) ? params.get("audience") : "";
  let statusFilter = ["", "active", "deleted"].includes(params?.get("status")) ? params.get("status") : "";
  let q = "";
  let page = 1;
  let activeDetailId = params?.get("session") || "";
  const selectedIds = new Set();

  root.innerHTML = `<div class="ops-chat-wrap">
    <dl class="ops-metrics" data-chat-stats>
      <div class="ops-metric ops-blue"><dt><span class="ops-icon-tile">${icon("messageCircle", { size: 19 })}</span>累计对话会话</dt><dd><strong data-cs-sessions>-</strong> <span>个</span></dd><dd class="ops-metric-note" data-cs-sessions-note>-</dd></div>
      <div class="ops-metric ops-jade"><dt><span class="ops-icon-tile">${icon("sparkles", { size: 19 })}</span>累计问答轮次</dt><dd><strong data-cs-turns>-</strong> <span>轮</span></dd><dd class="ops-metric-note" data-cs-today>-</dd></div>
      <div class="ops-metric ops-violet"><dt><span class="ops-icon-tile">${icon("user", { size: 19 })}</span>参与访客数</dt><dd><strong data-cs-visitors>-</strong> <span>位</span></dd><dd class="ops-metric-note" data-cs-audience>-</dd></div>
      <div class="ops-metric ops-amber"><dt><span class="ops-icon-tile">${icon("compass", { size: 19 })}</span>AI / 档案 / 识图</dt><dd><strong data-cs-modes>-</strong></dd><dd class="ops-metric-note" data-cs-model>-</dd></div>
    </dl>

    <section class="panel admin-section">
      <div class="ops-mod-head-bar">
        <div class="actions">
          <select class="input" data-chat-mode aria-label="按回复模式筛选">
            <option value="">全部模式</option>
            <option value="ai" ${modeFilter === "ai" ? "selected" : ""}>AI 深度回答</option>
            <option value="archive" ${modeFilter === "archive" ? "selected" : ""}>仅站内档案</option>
            <option value="vision" ${modeFilter === "vision" ? "selected" : ""}>看图识菜</option>
          </select>
          <select class="input" data-chat-audience aria-label="按访客类型筛选">
            <option value="">全部访客</option>
            <option value="user" ${audienceFilter === "user" ? "selected" : ""}>已登录账号</option>
            <option value="guest" ${audienceFilter === "guest" ? "selected" : ""}>匿名游客</option>
          </select>
          <select class="input" data-chat-status aria-label="按用户保留状态筛选">
            <option value="">全部状态</option>
            <option value="active" ${statusFilter === "active" ? "selected" : ""}>用户保留中</option>
            <option value="deleted" ${statusFilter === "deleted" ? "selected" : ""}>用户已删除</option>
          </select>
        </div>
        <div class="actions">
          <button type="button" class="button" data-chat-batch-del hidden>删除选中 (<span data-chat-sel-count>0</span>)</button>
          <button type="button" class="button" data-chat-refresh>刷新记录</button>
          <a class="button" href="#admin?tab=assistant">AI 模型配置</a>
        </div>
      </div>

      <div class="admin-toolbar" style="margin-top:.65rem">
        <form class="admin-search" data-chat-search style="flex:1;max-width:30rem">
          <input class="input" type="search" name="q" value="${esc(q)}" maxlength="100" placeholder="搜索对话标题、提问用户或对话正文">
          <button type="submit" class="button">搜索</button>
        </form>
      </div>

      <p class="small form-message" data-chat-status-msg role="status"></p>
      <div class="ops-chat-detail" data-chat-detail hidden></div>
      <div data-chat-list></div>
    </section>
  </div>`;

  const listEl = root.querySelector("[data-chat-list]");
  const detailEl = root.querySelector("[data-chat-detail]");
  const statusEl = root.querySelector("[data-chat-status-msg]");
  const batchDelBtn = root.querySelector("[data-chat-batch-del]");
  const selCountEl = root.querySelector("[data-chat-sel-count]");

  function updateBatchBtn() {
    selCountEl.textContent = String(selectedIds.size);
    batchDelBtn.hidden = selectedIds.size === 0;
  }

  function paintSummary(s) {
    if (!s) return;
    root.querySelector("[data-cs-sessions]").textContent = String(s.totalSessions ?? 0);
    root.querySelector("[data-cs-sessions-note]").textContent = `保留中 ${s.activeSessions ?? 0} · 已删 ${Math.max(0, (s.totalSessions ?? 0) - (s.activeSessions ?? 0))}`;
    root.querySelector("[data-cs-turns]").textContent = String(s.totalTurns ?? 0);
    root.querySelector("[data-cs-today]").innerHTML = `今日新增 <b>${esc(s.todayTurns ?? 0)}</b> 轮`;
    root.querySelector("[data-cs-visitors]").textContent = String(s.uniqueVisitors ?? 0);
    root.querySelector("[data-cs-audience]").textContent = `账号会话 ${s.memberSessions ?? 0} · 游客会话 ${s.guestSessions ?? 0}`;
    const bm = s.byMode || {};
    root.querySelector("[data-cs-modes]").textContent = `${bm.ai ?? 0} / ${bm.archive ?? 0} / ${bm.vision ?? 0}`;
    root.querySelector("[data-cs-model]").textContent = s.aiModel ? `当前模型：${s.aiModel}` : "当前仅站内档案模式";
  }

  function modePill(mode) {
    const cls = mode === "ai" ? "is-safe" : (mode === "vision" ? "is-suspect" : "");
    return `<span class="ops-risk-pill ${cls}">${esc(chatModeLabels[mode] || mode || "未知")}</span>`;
  }

  function renderDetailMessage(msg) {
    const isUser = msg.role === "user";
    const metaTags = [];
    if (!isUser) {
      metaTags.push(modePill(msg.mode));
      if (msg.model) metaTags.push(`<span class="ops-risk-cat">${esc(msg.model)}</span>`);
      if (msg.webStatus) metaTags.push(`<span class="ops-risk-cat">${esc(chatWebStatusLabels[msg.webStatus] || msg.webStatus)}</span>`);
    }
    const shopsHtml = (!isUser && Array.isArray(msg.shops) && msg.shops.length)
      ? `<div class="ops-chat-extra">
          <strong>推荐标志性店铺（${msg.shops.length}）</strong>
          <ul>${msg.shops.map(s => `<li><b>第${esc(s.day)}天 · ${esc(s.area)}</b> · ${esc(s.name)}${s.note ? ` — <span class="muted">${esc(s.note)}</span>` : ""}</li>`).join("")}</ul>
        </div>`
      : "";
    const sourcesHtml = (!isUser && Array.isArray(msg.sources) && msg.sources.length)
      ? `<div class="ops-chat-extra">
          <strong>关联站内档案（${msg.sources.length}）</strong>
          <div class="ops-chat-tags">${msg.sources.map(src =>
            `<a class="tag" href="#dish/${encodeURIComponent(src.id)}">${esc(src.name)}${src.city ? ` · ${esc(src.city)}` : ""}</a>`
          ).join("")}</div>
        </div>`
      : "";
    const webHtml = (!isUser && Array.isArray(msg.webSources) && msg.webSources.length)
      ? `<div class="ops-chat-extra">
          <strong>联网参考来源（${msg.webSources.length}）</strong>
          <ul>${msg.webSources.map(w => {
            const href = safeExternalHref(w.url);
            return href ? `<li><a class="text-link" href="${esc(href)}" target="_blank" rel="noopener noreferrer">${esc(w.title || href)} ↗</a></li>` : "";
          }).join("")}</ul>
        </div>`
      : "";
    return `<div class="ops-chat-msg ${isUser ? "is-user" : "is-ai"}">
      <div class="ops-chat-msg-head">
        <strong>${isUser ? "提问者" : "笼笼"}</strong>
        <div class="ops-mod-badges">${metaTags.join("")}</div>
        <small class="muted">${esc(displayDate(msg.createdAt))}</small>
      </div>
      <div class="ops-chat-msg-body">${esc(msg.content || "")}</div>
      ${shopsHtml}${sourcesHtml}${webHtml}
    </div>`;
  }

  async function openDetail(sessionId) {
    activeDetailId = sessionId;
    for (const tr of listEl.querySelectorAll("tbody tr")) {
      tr.classList.toggle("is-selected", tr.querySelector("[data-chat-view]")?.dataset.chatView === sessionId);
    }
    detailEl.hidden = false;
    detailEl.innerHTML = '<p class="small muted">正在读取完整对话记录…</p>';
    detailEl.scrollIntoView({ block: "nearest" });
    try {
      const data = await api(`/api/admin/assistant-chats/${encodeURIComponent(sessionId)}`);
      if (!root.isConnected || activeDetailId !== sessionId) return;
      const s = data.session;
      const msgs = Array.isArray(data.messages) ? data.messages : [];
      detailEl.innerHTML = `<header class="ops-chat-detail-head">
        <div>
          <h3>${esc(s.title)}</h3>
          <p class="small muted">
            访客：<strong>${esc(s.userLabel)}</strong>${s.username ? `（@${esc(s.username)}）` : ""} · ${esc(s.ownerTag)}
            · 共 ${esc(s.turnCount)} 轮对话 · 创建于 ${esc(displayDate(s.createdAt))} · 更新于 ${esc(displayDate(s.updatedAt))}
            ${s.userDeleted ? ' · <span class="ops-risk-pill is-suspect">用户已删除</span>' : ""}
          </p>
        </div>
        <div class="actions">
          <button type="button" class="button" data-chat-del-one="${esc(s.id)}">永久删除</button>
          <button type="button" class="button" data-chat-close-detail>关闭详情</button>
        </div>
      </header>
      <div class="ops-chat-thread">${msgs.length ? msgs.map(renderDetailMessage).join("") : '<p class="muted">该会话暂无消息记录。</p>'}</div>`;
    } catch (error) {
      if (detailEl.isConnected) detailEl.innerHTML = `<p class="form-message small">${esc(error.message)}</p>`;
    }
  }

  async function load() {
    statusEl.textContent = "正在加载 AI 对话记录…";
    try {
      const qs = new URLSearchParams({
        page: String(page), mode: modeFilter, audience: audienceFilter, status: statusFilter, q,
      });
      const data = await api(`/api/admin/assistant-chats?${qs}`);
      if (!root.isConnected) return;
      statusEl.textContent = "";
      paintSummary(data.summary);
      const rows = data.rows || [];
      if (!rows.length && page > 1) { page -= 1; return load(); }
      const pageIds = new Set(rows.map(r => r.id));
      for (const id of [...selectedIds]) { if (!pageIds.has(id)) selectedIds.delete(id); }
      updateBatchBtn();

      listEl.innerHTML = rows.length ? `<div class="admin-table-wrap"><table class="admin-table">
        <thead><tr>
          <th style="width:2.2rem"><input type="checkbox" data-chat-check-all aria-label="全选本页"></th>
          <th>对话主题与最新提问</th>
          <th>提问访客</th>
          <th>轮次 / 模式</th>
          <th>最近时间</th>
          <th>操作</th>
        </tr></thead>
        <tbody>${rows.map(row => `<tr class="${row.id === activeDetailId ? "is-selected" : ""}">
          <td><input type="checkbox" data-chat-check="${esc(row.id)}" ${selectedIds.has(row.id) ? "checked" : ""} aria-label="选择 ${esc(row.title)}"></td>
          <th scope="row">
            <div class="ops-chat-title-cell">
              <strong>${esc(row.title)}</strong>
              ${row.userDeleted ? '<span class="ops-risk-cat">用户已删</span>' : ""}
            </div>
            <small>${esc(row.lastPreview || "暂无摘要")}</small>
          </th>
          <td>
            <strong>${esc(row.userLabel)}</strong>
            <small>${row.isGuest ? "匿名游客" : "已登录账号"} · ${esc(row.ownerTag)}</small>
          </td>
          <td>
            <div class="ops-mod-badges">
              <span class="tag">${esc(row.turnCount)} 轮</span>
              ${modePill(row.lastMode)}
            </div>
            ${row.lastModel ? `<small>${esc(row.lastModel)}</small>` : ""}
          </td>
          <td><small>${esc(displayDate(row.updatedAt))}</small></td>
          <td class="admin-row-actions">
            <button type="button" class="button primary" data-chat-view="${esc(row.id)}">查看详情</button>
            <button type="button" class="button" data-chat-del-one="${esc(row.id)}">删除</button>
          </td>
        </tr>`).join("")}</tbody></table></div>${pagination(data)}` : '<p class="muted">暂无符合条件的 AI 对话记录。</p>';

      if (activeDetailId && rows.some(r => r.id === activeDetailId) && detailEl.hidden) {
        openDetail(activeDetailId);
      }
    } catch (error) {
      if (statusEl.isConnected) statusEl.textContent = error.message;
    }
  }

  async function deleteSessions(ids, trigger) {
    if (!ids.length) return;
    if (!await confirmAction({
      title: ids.length === 1 ? "永久删除这条 AI 对话记录？" : `永久删除选中的 ${ids.length} 条 AI 对话记录？`,
      message: "删除后管理员和用户侧都将无法再查看该对话记录，此操作不可撤销。",
      action: "确认删除",
      trigger,
    })) return;
    try {
      const res = await api("/api/admin/assistant-chats/delete", { ids });
      for (const id of ids) {
        selectedIds.delete(id);
        if (activeDetailId === id) {
          activeDetailId = "";
          detailEl.hidden = true;
          detailEl.innerHTML = "";
        }
      }
      if (res.summary) paintSummary(res.summary);
      toast(`已删除 ${res.deleted ?? ids.length} 条对话记录`);
      await load();
    } catch (error) {
      statusEl.textContent = error.message;
    }
  }

  root.querySelector("[data-chat-mode]").addEventListener("change", e => { modeFilter = e.target.value; page = 1; load(); });
  root.querySelector("[data-chat-audience]").addEventListener("change", e => { audienceFilter = e.target.value; page = 1; load(); });
  root.querySelector("[data-chat-status]").addEventListener("change", e => { statusFilter = e.target.value; page = 1; load(); });
  root.querySelector("[data-chat-search]").addEventListener("submit", e => {
    e.preventDefault();
    q = e.currentTarget.elements.q.value.trim();
    page = 1;
    load();
  });
  root.querySelector("[data-chat-refresh]").addEventListener("click", () => {
    load();
    if (activeDetailId && !detailEl.hidden) openDetail(activeDetailId);
  });
  batchDelBtn.addEventListener("click", () => deleteSessions([...selectedIds], batchDelBtn));

  detailEl.addEventListener("click", e => {
    const closeBtn = e.target.closest("[data-chat-close-detail]");
    if (closeBtn) {
      activeDetailId = "";
      detailEl.hidden = true;
      detailEl.innerHTML = "";
      for (const tr of listEl.querySelectorAll("tbody tr.is-selected")) tr.classList.remove("is-selected");
      return;
    }
    const delBtn = e.target.closest("[data-chat-del-one]");
    if (delBtn) deleteSessions([delBtn.dataset.chatDelOne], delBtn);
  });

  listEl.addEventListener("change", e => {
    if (e.target.matches("[data-chat-check-all]")) {
      const checked = e.target.checked;
      for (const box of listEl.querySelectorAll("[data-chat-check]")) {
        box.checked = checked;
        if (checked) selectedIds.add(box.dataset.chatCheck);
        else selectedIds.delete(box.dataset.chatCheck);
      }
      updateBatchBtn();
      return;
    }
    if (e.target.matches("[data-chat-check]")) {
      const id = e.target.dataset.chatCheck;
      if (e.target.checked) selectedIds.add(id);
      else selectedIds.delete(id);
      updateBatchBtn();
    }
  });

  listEl.addEventListener("click", e => {
    const btn = e.target.closest("button");
    if (!btn) return;
    if (btn.dataset.page) { page = Number(btn.dataset.page); load(); return; }
    if (btn.dataset.chatView) { openDetail(btn.dataset.chatView); return; }
    if (btn.dataset.chatDelOne) { deleteSessions([btn.dataset.chatDelOne], btn); }
  });

  load();
}
