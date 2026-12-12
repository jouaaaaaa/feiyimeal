import { api, displayDate, esc, formatBytes, pagination, toast, uploadFile } from "./common.js";
import { loginLink } from "./account.js";
import { highlightFlaggedText, mountAiChatsAdmin, mountAiModerationAdmin, mountDanmakuAdmin, mountUploadsAdmin, renderModerationInlineBadge } from "./admin-danmaku.js";
import { mountArchiveModeration } from "./archive-editor.js";
import { mountDashboard } from "./admin-dashboard.js";
import { mountDanmakuPlayer } from "./danmaku-player.js";
import { icon } from "./icons.js";
import { mountRichEditor } from "./rich-editor.js";
import { safeUrl } from "./rich-render.js";
import { confirmAction } from "./ui-dialog.js";
import { methods, stationNames } from "./workshop-tools.js";

const tabs = {
  overview: "数据总览", dish: "美食图谱", submissions: "档案审核", moderation: "AI 内容审核", workshop: "烹饪工坊",
  danmaku: "弹幕管理", uploads: "上传配置", users: "用户", reviews: "评分与评论", chats: "AI 对话记录", assistant: "笼笼 · AI 设置",
};
const uploadSubLinks = [
  ["general", "上传设置", "sliders"],
  ["cos", "COS模式", "grid"],
  ["oss", "OSS模式", "compass"],
  ["qiniu", "七牛模式", "sparkles"],
  ["ftp", "FTP模式", "folder"],
  ["files", "文件管理", "fileText"],
];
const menuGroups = [
  ["运营分析", [["overview", "grid"]]],
  ["内容管理", [["dish", "book"], ["submissions", "shieldCheck"], ["moderation", "flag"], ["workshop", "flame"]]],
  ["多媒体与互动", [["danmaku", "danmaku"], ["uploads", "upload"]]],
  ["社区与设置", [["users", "user"], ["reviews", "star"], ["chats", "messageCircle"], ["assistant", "sparkles"]]],
];
const levels = ["国家级", "省级", "市级", "县级", "相关示例"];
const catalogEndpoint = "/api/admin/catalog";
const options = (values, current) => values.map(([value, label]) =>
  `<option value="${esc(value)}" ${value === current ? "selected" : ""}>${esc(label)}</option>`).join("");
const input = (name, label, value = "", attributes = "required") =>
  `<label>${label}<input class="input" name="${name}" value="${esc(value)}" ${attributes}></label>`;
const area = (name, label, value = "", attributes = "") =>
  `<label>${label}<textarea class="input" name="${name}" rows="3" ${attributes}>${esc(value)}</textarea></label>`;
const lines = value => value.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
const json = (value, label) => {
  try {
    return JSON.parse(value);
  } catch {
    throw new Error(`${label}的 JSON 格式有误。`);
  }
};
const commitButtons = create => `<div class="actions">
  <button class="button primary" type="submit">${create ? "新增条目" : "保存修改"}</button>
  <button class="button" type="button" data-close-editor>关闭编辑</button>
  <p class="small form-message" role="status"></p>
</div>`;

function dishFields(record = {}) {
  const { position = [], ingredients = [], techniques = [], archive = {} } = record;
  const people = (archive.people ?? []).map(({ name, ethnicity, url, detail }) =>
    [name, ethnicity, url, detail].map(value => value ?? "").join("｜")).join("\n");
  const references = (archive.references ?? []).map(({ title, url }) => `${title}｜${url}`).join("\n");
  return `<div class="admin-fields">
    ${input("name", "档案名称", record.name, "required maxlength=120")}
    ${input("category", "分类", record.category, "required maxlength=60")}
    ${input("province", "省级地区", record.province, "required maxlength=60")}
    ${input("city", "地点", record.city, "required maxlength=60")}
    ${input("region", "地域", record.region, "required maxlength=60")}
    <label>非遗级别<select class="input" name="level">${options(levels.map(level => [level, level]), record.level)}</select></label>
    ${input("longitude", "经度", position[0], "type=number required step=any min=-180 max=180")}
    ${input("latitude", "纬度", position[1], "type=number required step=any min=-90 max=90")}
    ${input("title", "来源标题", record.title, "required maxlength=240")}
    ${input("source", "来源链接", record.source, "type=url required maxlength=500")}
    ${area("ingredients", "档案用料（每行一项）", ingredients.join("\n"))}
    ${area("techniques", "相关工序（每行一项）", techniques.join("\n"))}
  </div>
  ${area("summary", "简介", record.summary, "required maxlength=1500")}
  ${area("introduction", "详情介绍（选填）", record.introduction, "maxlength=3000")}
  ${area("note", "技艺说明（选填）", record.note, "maxlength=2000")}
  <details class="admin-rules" open>
    <summary>视频播放地址与封面上传（填入视频地址即在档案启用弹幕播放器）</summary>
    <div class="admin-fields">
      <label>视频播放地址<input class="input" name="archiveVideoUrl" value="${esc(archive.videoUrl ?? "")}" maxlength="1000" placeholder="https:// 或点击下方上传视频文件"></label>
      <label>视频标题（选填）<input class="input" name="archiveVideoTitle" value="${esc(archive.videoTitle ?? "")}" maxlength="160" placeholder="留空默认使用档案名称"></label>
    </div>
    <div class="actions" style="margin-top:.55rem">
      <button type="button" class="button" data-admin-upload-video>${icon("upload", { size: 15 })} 上传视频文件</button>
      <button type="button" class="button" data-admin-preview-video>${icon("play", { size: 15 })} 预览弹幕播放器</button>
      <input type="file" hidden data-admin-video-file accept="video/mp4,video/webm,video/ogg,video/quicktime,audio/mpeg,audio/wav,.mp4,.webm,.ogg,.mov,.mp3,.m3u8">
      <span class="small muted" data-admin-video-status></span>
    </div>
    <div class="submission-video-preview" data-admin-video-preview hidden style="margin-top:.75rem"></div>
    <label style="margin-top:.85rem">自定义封面配图（选填）
      <div class="actions" style="gap:.5rem;flex-wrap:nowrap">
        <input class="input" name="archiveCoverUrl" value="${esc(archive.coverUrl ?? "")}" maxlength="1000" placeholder="上传图片或保持现有图谱配图">
        <button type="button" class="button" data-admin-upload-cover>${icon("upload", { size: 15 })} 上传封面</button>
        <input type="file" hidden data-admin-cover-file accept="image/jpeg,image/png,image/webp,image/gif">
      </div>
    </label>
  </details>
  <details class="admin-rules" open>
    <summary>图文详述（知乎风格富文本编辑器 · 支持 Markdown、公式、表格、目录、附件）</summary>
    <div data-admin-rich-host style="margin-top:.65rem"></div>
  </details>
  <details class="admin-rules">
    <summary>项目概况、传承信息和相关资料</summary>
    <div class="admin-fields">
      ${input("archiveCategory", "名录类别", archive.category, "maxlength=60 placeholder=传统技艺")}
      ${input("archiveDistribution", "分布区域", archive.distribution, "maxlength=500")}
      ${area("archiveGroups", "涉及民族或社群（每行一项）", archive.ethnicGroups?.join("\n"))}
      ${area("archiveModes", "传承类型（每行一项）", archive.modes?.join("\n"))}
    </div>
    ${area("archiveOverview", "项目概况", archive.overview, "maxlength=1500")}
    ${area("archiveCraft", "制作技艺或习俗基本内容", archive.craft, "maxlength=2000")}
    ${area("archiveCulture", "文化轶事与习俗", archive.culture, "maxlength=2000")}
    ${area("archiveSteps", "详细工序（按顺序每行一步）", archive.steps?.join("\n"))}
    ${area("archivePeople", "代表性传承人（每行姓名｜民族｜资料链接｜简介，姓名必填）", people)}
    ${area("archiveReferences", "补充资料（每行名称｜链接）", references)}
  </details>`;
}

function dishPayload(fields, richEditor) {
  const { longitude, latitude, ingredients, techniques, archiveCategory, archiveDistribution,
    archiveGroups, archiveModes, archiveOverview, archiveCraft, archiveCulture, archiveSteps,
    archivePeople, archiveReferences, archiveVideoUrl, archiveVideoTitle, archiveCoverUrl, ...rest } = fields;
  const columns = line => line.split("｜").map(cell => cell.trim());
  const people = lines(archivePeople).map(line => {
    const [name, ethnicity = "", url = "", detail = ""] = columns(line);
    return { name, ethnicity, url, detail };
  });
  const references = lines(archiveReferences).map(line => {
    const [title, url] = columns(line);
    return { title, url: url ?? "" };
  });
  const rich = richEditor ? richEditor.getValue() : { html: "", tocEnabled: false };
  return { ...rest, position: [Number(longitude), Number(latitude)],
    ingredients: lines(ingredients), techniques: lines(techniques), archive: {
      category: archiveCategory, distribution: archiveDistribution, ethnicGroups: lines(archiveGroups),
      modes: lines(archiveModes), overview: archiveOverview, craft: archiveCraft, culture: archiveCulture,
      steps: lines(archiveSteps), people, references,
      videoUrl: archiveVideoUrl?.trim() || "",
      videoTitle: archiveVideoTitle?.trim() || "",
      coverUrl: archiveCoverUrl?.trim() || "",
      richContent: rich.html || "",
      richToc: Boolean(rich.html && rich.tocEnabled),
    } };
}

function workshopFields(record, dishes, create) {
  return `<div class="admin-fields">
    ${input("label", "关卡名称", record.label ?? dishes.find(dish => dish.id === record.dishId)?.name, "required maxlength=120")}
    ${input("difficulty", "关卡标签", record.difficulty, "required maxlength=60")}
    ${create ? `<label>关联档案<select class="input" name="dishId" required>
      <option value="">请选择档案</option>${options(dishes.map(dish => [dish.id, `${dish.name} · ${dish.city}`]), record.dishId)}
      </select></label>` : ""}
    ${input("referenceTitle", "资料来源名称（选填）", record.reference?.title, "maxlength=240")}
    ${input("referenceUrl", "资料来源链接（选填）", record.reference?.url, "type=url maxlength=500")}
  </div>
  ${area("summary", "关卡简介（选填）", record.summary, "maxlength=2500")}
  <details class="admin-rules"><summary>参考菜谱与 3D 工序</summary>
    <p class="small muted">编辑下列 JSON 可调整称量、原料和工序。每项的 id 须唯一。参考菜谱可留空。</p>
    ${area("lesson", "参考菜谱", record.lesson ? JSON.stringify(record.lesson, null, 2) : "", "spellcheck=false")}
    ${area("amounts", "称量材料", JSON.stringify(record.amounts, null, 2), "required spellcheck=false")}
    ${area("workshop", "3D 工序", JSON.stringify(record.workshop, null, 2), "required spellcheck=false")}
    <details><summary>可用的用具与手法标识</summary>
      <p class="small">${Object.entries(stationNames).map(([key, label]) => `${label}（${key}）`).join("、")}</p>
      <p class="small">${["put", ...Object.keys(methods)].join("、")}</p>
    </details>
  </details>`;
}

function workshopPayload(fields, row, template) {
  const { lesson, amounts, workshop, ...rest } = fields;
  return { ...rest, template, dishId: fields.dishId ?? row?.dishId,
    lesson: lesson.trim() ? json(lesson, "参考菜谱") : null,
    amounts: json(amounts, "称量材料"), workshop: json(workshop, "3D 工序") };
}

function mountCatalog(root, kind, refreshPublic) {
  const workshop = kind === "workshop";
  const endpoint = `${catalogEndpoint}/${kind}`;
  const list = root.querySelector("[data-admin-list]");
  const editor = root.querySelector("[data-admin-editor]");
  const search = root.querySelector("input[type=search]");
  const status = root.querySelector("[data-admin-status]");
  const add = root.querySelector("[data-admin-add]");
  let catalog;
  let page = 1;
  let editing = 0;
  let saving = false;
  let activeRichEditor = null;
  let activeVideoPreview = null;

  function cleanupEditorWidgets() {
    activeRichEditor?.destroy();
    activeRichEditor = null;
    activeVideoPreview?.();
    activeVideoPreview = null;
  }

  function drawList() {
    const term = search.value.trim().toLocaleLowerCase();
    const items = (workshop ? catalog.workshops : catalog.dishes).filter(row =>
      [row.name, row.id, row.city, row.dishId].some(value => value?.toLocaleLowerCase().includes(term)));
    page = Math.min(page, Math.max(1, Math.ceil(items.length / 20)));
    const rows = items.slice((page - 1) * 20, page * 20);
    list.innerHTML = rows.length ? `<div class="admin-table-wrap"><table class="admin-table">
      <thead><tr><th>名称</th><th>状态</th><th>操作</th></tr></thead>
      <tbody>${rows.map(row => `<tr>
        <th scope="row">${esc(row.name)}<small>${esc(row.id)}${row.city ? ` · ${esc(row.city)}` : ""}</small></th>
        <td>${row.hidden ? "已下架" : row.parentHidden ? "关联档案已下架" : "已发布"}</td>
        <td class="admin-row-actions"><button type="button" class="button" data-edit="${esc(row.id)}">编辑</button>
          <button type="button" class="button" data-visibility="${esc(row.id)}" data-hide="${!row.hidden}">${row.hidden ? "发布" : "下架"}</button></td>
      </tr>`).join("")}</tbody></table></div>${pagination({ page, more: items.length > page * 20 })}` :
      '<p class="muted">没有符合条件的条目。</p>';
  }

  async function load() {
    catalog = await api(catalogEndpoint);
    if (!root.isConnected) return;
    add.disabled = false;
    drawList();
  }

  function editForm(row, record, template = undefined) {
    cleanupEditorWidgets();
    const create = !row;
    const form = document.createElement("form");
    form.className = "site-form";
    form.innerHTML = `${create ? input("id", "条目标识", "", 'required maxlength=60 pattern="[a-z0-9]+(?:-[a-z0-9]+)*" placeholder="例如 food-101"') : ""}
      ${workshop ? workshopFields(record, catalog.dishes, create) : dishFields(record)}
      ${create ? `<label class="check-label"><input type="checkbox" name="draft" ${workshop ? "checked" : ""}> 保存为草稿</label>` : ""}
      ${commitButtons(create)}`;
    if (!workshop) {
      const richHost = form.querySelector("[data-admin-rich-host]");
      if (richHost) {
        activeRichEditor = mountRichEditor(richHost, {
          initialHtml: record.archive?.richContent ?? "",
          initialToc: Boolean(record.archive?.richToc),
          onVideoPicked(url, title) {
            form.elements.archiveVideoUrl.value = url;
            if (title && !form.elements.archiveVideoTitle.value.trim()) form.elements.archiveVideoTitle.value = title;
          },
        });
      }
      const vidFile = form.querySelector("[data-admin-video-file]");
      const vidStatus = form.querySelector("[data-admin-video-status]");
      const vidPreview = form.querySelector("[data-admin-video-preview]");
      form.querySelector("[data-admin-upload-video]")?.addEventListener("click", () => vidFile.click());
      vidFile?.addEventListener("change", async () => {
        const f = vidFile.files?.[0];
        vidFile.value = "";
        if (!f) return;
        vidStatus.className = "small muted";
        vidStatus.textContent = `正在上传视频：${f.name} (${formatBytes(f.size)})…`;
        try {
          const saved = await uploadFile(f, {
            scope: "video",
            onProgress: (p, info) => { vidStatus.textContent = info?.text || `上传 ${p}%`; },
          });
          form.elements.archiveVideoUrl.value = saved.url;
          if (!form.elements.archiveVideoTitle.value.trim()) form.elements.archiveVideoTitle.value = saved.filename.replace(/\.[^.]+$/, "");
          vidStatus.textContent = `已上传：${saved.filename} (${formatBytes(saved.size)})`;
          toast("视频已上传并填入视频播放地址");
        } catch (error) {
          vidStatus.className = "small form-message";
          vidStatus.textContent = `上传失败：${error.message}`;
          toast(`视频上传失败：${error.message}`);
        }
      });
      form.querySelector("[data-admin-preview-video]")?.addEventListener("click", () => {
        const url = safeUrl(form.elements.archiveVideoUrl.value);
        if (!url) { toast("请先填入有效的视频播放地址或上传视频"); return; }
        if (!vidPreview.hidden && activeVideoPreview) {
          activeVideoPreview(); activeVideoPreview = null; vidPreview.innerHTML = ""; vidPreview.hidden = true;
          return;
        }
        activeVideoPreview?.();
        vidPreview.hidden = false;
        activeVideoPreview = mountDanmakuPlayer(vidPreview, {
          poolId: row?.id || "admin-preview",
          videoUrl: url,
          title: form.elements.archiveVideoTitle.value.trim() || form.elements.name.value.trim() || "视频预览",
          previewOnly: true,
        });
      });
      const covFile = form.querySelector("[data-admin-cover-file]");
      form.querySelector("[data-admin-upload-cover]")?.addEventListener("click", () => covFile.click());
      covFile?.addEventListener("change", async () => {
        const f = covFile.files?.[0];
        covFile.value = "";
        if (!f) return;
        const covBtn = form.querySelector("[data-admin-upload-cover]");
        const origText = covBtn?.textContent;
        if (covBtn) { covBtn.disabled = true; covBtn.textContent = "上传中…"; }
        try {
          const saved = await uploadFile(f, {
            scope: "image",
            onProgress: (p, info) => {
              if (covBtn) covBtn.textContent = info?.phase === "transfer" ? `转存 ${info.phasePct}%` : `上传 ${p}%`;
            },
          });
          form.elements.archiveCoverUrl.value = saved.url;
          toast("封面图片已上传");
        } catch (error) {
          vidStatus.className = "small form-message";
          vidStatus.textContent = `封面上传失败：${error.message}`;
          toast(`封面上传失败：${error.message}`);
        } finally {
          if (covBtn) { covBtn.disabled = false; covBtn.textContent = origText; }
        }
      });
    }
    form.addEventListener("submit", async event => {
      event.preventDefault();
      if (saving) return;
      const output = form.querySelector("[role=status]");
      const submit = form.querySelector("[type=submit]");
      const { draft, ...fields } = Object.fromEntries(new FormData(form));
      saving = true;
      submit.disabled = true;
      output.textContent = "";
      try {
        const data = workshop ? workshopPayload(fields, row, template) : dishPayload(fields, activeRichEditor);
        if (create) data.hidden = Boolean(draft);
        await api(create ? endpoint : `${endpoint}/${row.id}`, data);
        await refreshPublic();
        if (root.isConnected) {
          if (form.isConnected) { cleanupEditorWidgets(); editor.hidden = true; editor.innerHTML = ""; }
          await load();
          toast("条目已保存");
        }
      } catch (error) {
        if (output.isConnected) output.textContent = error.message;
        else if (status.isConnected) status.textContent = error.message;
      } finally {
        saving = false;
        submit.disabled = false;
      }
    });
    editor.querySelector("[data-entry-form]").replaceChildren(form);
    form.querySelector("input")?.focus({ preventScroll: true });
  }

  async function openEditor(row) {
    const code = ++editing;
    editor.hidden = false;
    editor.innerHTML = `<h2>${row ? "编辑" : "新增"}${workshop ? "关卡" : "档案"}</h2><div data-entry-form></div>`;
    editor.scrollIntoView({ block: "nearest" });
    const content = editor.querySelector("[data-entry-form]");
    if (row) {
      content.textContent = "正在读取条目…";
      try {
        const record = await api(`${endpoint}/${row.id}`);
        if (code === editing && root.isConnected) {
          editForm(row, workshop ? { ...record, label: record.label ?? row.name } : record);
        }
      } catch (error) {
        if (content.isConnected) content.textContent = error.message;
      }
    } else if (!workshop) {
      editForm(null, {});
    } else {
      content.innerHTML = `<label class="site-form">从现有工坊关卡复制配置
        <select class="input"><option value="">请选择模板</option>
          ${options(catalog.workshops.map(item => [item.id, `${item.name} · ${item.id}`]))}
        </select></label><p class="small form-message" role="status"></p>`;
      const select = content.querySelector("select");
      const output = content.querySelector("[role=status]");
      select.focus();
      select.addEventListener("change", async () => {
        const template = select.value;
        if (!template) return;
        output.textContent = "正在读取模板…";
        try {
          const record = await api(`${endpoint}/${template}`);
          if (select.value === template && code === editing && root.isConnected) {
            editForm(null, { ...record, dishId: "", label: "", summary: "" }, template);
          }
        } catch (error) {
          if (output.isConnected) output.textContent = error.message;
        }
      });
    }
  }

  add.addEventListener("click", () => openEditor(null));
  search.addEventListener("input", () => { if (catalog) { page = 1; drawList(); } });
  editor.addEventListener("click", event => {
    if (!event.target.closest("[data-close-editor]")) return;
    ++editing;
    cleanupEditorWidgets();
    editor.innerHTML = "";
    editor.hidden = true;
    add.focus({ preventScroll: true });
  });
  list.addEventListener("click", async event => {
    const button = event.target.closest("button");
    if (!button) return;
    if (button.dataset.page) {
      page = Number(button.dataset.page);
      drawList();
    } else if (button.dataset.edit) {
      const item = (workshop ? catalog.workshops : catalog.dishes).find(row => row.id === button.dataset.edit);
      openEditor(item);
    } else if (button.dataset.visibility) {
      const hidden = button.dataset.hide === "true";
      if (hidden && !await confirmAction({
        title: workshop ? "下架此关卡？" : "下架此档案？",
        message: workshop ? "关卡将从公开工坊隐藏，已有练习记录会保留。" : "档案及关联关卡将从公开页面隐藏。",
        action: "下架", trigger: button,
      })) return;
      button.disabled = true;
      try {
        await api(`${endpoint}/${button.dataset.visibility}`, { hidden });
        await refreshPublic();
        await load();
        toast(hidden ? "条目已下架" : "条目已发布");
      } catch (error) {
        if (status.isConnected) status.textContent = error.message;
      } finally {
        button.disabled = false;
      }
    }
  });
  load().catch(error => { if (status.isConnected) status.textContent = error.message; });
  return cleanupEditorWidgets;
}

function mountModeration(root, tab, refreshPublic) {
  const users = tab === "users";
  const endpoint = `/api/admin/${tab}`;
  const list = root.querySelector("[data-admin-list]");
  const status = root.querySelector("[data-admin-status]");
  const form = root.querySelector(".admin-search");
  let generation = 0;
  let page = 1;
  let term = "";

  const userRow = row => `<tr><th scope="row">${esc(row.username)}<small>${esc(displayDate(row.created_at))} 注册</small></th>
    <td>${row.role === "admin" ? "管理员" : row.active ? "正常" : "已停用"}</td><td class="admin-row-actions">
    ${row.role === "user" ? `<button type="button" class="button" data-id="${row.id}" data-action="${row.active ? "disable" : "enable"}">${row.active ? "停用" : "恢复"}</button>` : ""}
    </td></tr>`;
  const reviewRow = row => `<tr><th scope="row">${esc(row.username)}<small>
    ${row.kind === "dish" ? "美食图谱" : "烹饪工坊"} · ${esc(row.item)}</small></th>
    <td>${row.rating ? `<strong>${row.rating} / 5</strong>` : ""}<p class="admin-comment">${highlightFlaggedText(row.comment, row.moderation?.highlights)}</p>
    ${renderModerationInlineBadge(row.moderation)}
    <small>${esc(displayDate(row.updated_at))}</small></td><td class="admin-row-actions">
    ${row.rating ? `<button type="button" class="button" data-id="${row.id}" data-action="rating">移除评分</button>` : ""}
    ${row.comment ? `<button type="button" class="button" data-id="${row.id}" data-action="comment">删除评论</button>` : ""}
    </td></tr>`;

  async function load(nextPage = 1) {
    const request = ++generation;
    status.textContent = "正在加载…";
    try {
      const data = await api(`${endpoint}?page=${nextPage}&q=${encodeURIComponent(term)}`);
      if (!root.isConnected || request !== generation) return;
      if (!data.rows.length && nextPage > 1) return load(nextPage - 1);
      const items = data.rows;
      page = nextPage;
      status.textContent = "";
      list.innerHTML = items.length ? `<div class="admin-table-wrap"><table class="admin-table">
        <thead><tr><th>用户</th><th>${users ? "状态" : "评价"}</th><th>操作</th></tr></thead>
        <tbody>${items.map(users ? userRow : reviewRow).join("")}</tbody></table></div>${pagination(data)}` :
        '<p class="muted">没有符合条件的记录。</p>';
    } catch (error) {
      if (status.isConnected && request === generation) status.textContent = error.message;
    }
  }
  form.addEventListener("submit", event => {
    event.preventDefault();
    term = form.elements.q.value;
    load();
  });
  list.addEventListener("click", async event => {
    const button = event.target.closest("button");
    if (!button) return;
    if (button.dataset.page) { load(Number(button.dataset.page)); return; }
    const { id, action } = button.dataset;
    if (!id) return;
    const label = button.textContent.trim();
    if (action !== "enable" && !await confirmAction({
      title: `${label}？`,
      message: users ? "此用户会退出当前会话，恢复后可重新登录。" :
        action === "rating" ? "此评分将从条目的平均分中移除。" : "此评论将从公开页面移除。",
      action: label, trigger: button,
    })) return;
    button.disabled = true;
    try {
      await api(`${endpoint}/${id}`, users ? { active: action === "enable" } : { action });
      if (!users) await refreshPublic();
      await load(page);
      toast(`${button.textContent.trim()}成功`);
    } catch (error) {
      if (status.isConnected) status.textContent = error.message;
    } finally {
      button.disabled = false;
    }
  });
  load();
}

async function mountAssistantSettings(root) {
  const endpoint = "/api/admin/assistant-settings";
  root.innerHTML = `<section class="panel admin-ai" aria-labelledby="admin-ai-title">
    <h2 id="admin-ai-title">对话模型配置</h2>
    <p class="muted">配置 DeepSeek 或兼容对话模型后，将同时驱动<strong>笼笼深度思考美食问答（已开启 Max 深度推理与路线标志性店铺推荐）</strong>以及<strong>用户评论 / 视频弹幕 / 档案投稿的 AI 违禁审核</strong>。<a class="text-link" href="#admin?tab=chats">查看 AI 对话记录 ↗</a> · <a class="text-link" href="#admin?tab=moderation">前往 AI 内容审核 ↗</a></p>
    <div data-ai-form></div><p class="form-message small" role="status">正在读取设置…</p>
  </section>`;
  const slot = root.querySelector("[data-ai-form]");
  const status = root.querySelector("[role=status]");
  let saved;
  try {
    saved = await api(endpoint);
  } catch (error) {
    if (root.isConnected) {
      status.textContent = error.message;
      slot.innerHTML = '<button type="button" class="button">重新读取</button>';
      slot.firstElementChild.onclick = () => mountAssistantSettings(root);
    }
    return;
  }
  if (!root.isConnected) return;
  status.textContent = "";
  slot.innerHTML = `<form class="site-form" autocomplete="off">
    <div>
      <p class="small muted">每轮最多发起一次 DeepSeek 网页搜索，与对话模型使用同一个 Key。按官方计费，有结果的搜索每千次 0.75 美元，另计模型用量。</p>
      <button class="button" type="button" data-deepseek-preset>填入 DeepSeek 官方地址和模型</button>
    </div>
    <label>API 完整地址<input class="input" name="endpoint" type="url" maxlength="1024"
      placeholder="https://api.deepseek.com/chat/completions" value="${esc(saved.endpoint)}"
      dir="ltr" spellcheck="false" autocapitalize="none" aria-describedby="ai-endpoint-help"></label>
    <p class="small muted" id="ai-endpoint-help">联网搜索使用 DeepSeek 官方 Chat Completions 地址。已有第三方配置不会自动替换。</p>
    <div class="admin-fields">
      <label>模型标识<input class="input" name="model" maxlength="200" value="${esc(saved.model)}"
        dir="ltr" spellcheck="false" autocapitalize="none" placeholder="填写服务商提供的模型 ID"></label>
      <label>全站每日请求上限（次）<input class="input" type="number" name="dailyLimit" value="${esc(saved.dailyLimit)}"
        required min="1" max="10000" step="1" inputmode="numeric" aria-describedby="ai-limit-help"></label>
    </div>
    <div class="actions" aria-label="快捷填写每日上限">
      <button class="button" type="button" data-limit="500">填入 500 次</button>
      <button class="button" type="button" data-limit="2000">填入 2,000 次</button>
      <span class="small" data-usage></span>
    </div>
    <p class="small muted" id="ai-limit-help">可填 1 至 10,000，保存后生效。游客与登录用户共享额度，失败的模型请求也占用一次。北京时间零点重置；达到上限后仍可查站内档案。</p>
    <label>API Key<input class="input" type="password" name="apiKey" autocomplete="new-password"
      dir="ltr" autocapitalize="none" spellcheck="false" maxlength="4096" aria-describedby="ai-key-help"></label>
    <p class="small muted" id="ai-key-help"></p>
    <label class="check-label" data-clear-wrap><input type="checkbox" name="clearApiKey"> 保存时清除原密钥，并关闭外部模型</label>
    <details class="admin-rules"><summary>哪些内容会发给服务商？</summary>
      <p class="small muted">文字问答会把搜索关键词发送给 DeepSeek，再用问题、公开档案摘录和搜索摘要生成回答。请勿输入密码或个人联系方式。保存设置不会发起搜索或模型请求。</p>
    </details>
    <div class="actions"><button class="button primary" type="submit">保存设置</button></div>
  </form>`;
  const form = slot.querySelector("form");
  const { apiKey, clearApiKey } = form.elements;
  const clearWrap = form.querySelector("[data-clear-wrap]");
  const keyHelp = form.querySelector("#ai-key-help");
  const submit = form.querySelector("button[type=submit]");
  const usage = form.querySelector("[data-usage]");
  for (const button of form.querySelectorAll("[data-limit]")) {
    button.onclick = () => { form.elements.dailyLimit.value = button.dataset.limit; };
  }
  form.querySelector("[data-deepseek-preset]").onclick = () => {
    // Keep an existing official address exactly as written so a bound key is not invalidated.
    const input = form.elements.endpoint;
    let url;
    try { url = new URL(input.value.trim()); } catch { /* An empty address is fine here. */ }
    if (url?.origin !== "https://api.deepseek.com" || url.username || url.password || url.search || url.hash ||
        !["/chat/completions", "/v1/chat/completions"].includes(url.pathname)) {
      input.value = "https://api.deepseek.com/chat/completions";
    }
    form.elements.model.value = "deepseek-flash";
    updateFields();
  };
  function updateFields() {
    const clear = clearApiKey.checked;
    if (clear) apiKey.value = "";
    apiKey.disabled = clear;
    clearWrap.hidden = !saved.hasApiKey;
    usage.textContent = `今日已用 ${saved.dailyUsed} / ${saved.dailyLimit} 次`;
    form.elements.endpoint.required = form.elements.model.required = !clear && (saved.hasApiKey || Boolean(apiKey.value));
    const changed = form.elements.endpoint.value.trim() !== saved.endpoint && saved.hasApiKey;
    apiKey.required = !clear && (changed || (!saved.hasApiKey && Boolean(form.elements.endpoint.value.trim() || form.elements.model.value.trim())));
    apiKey.placeholder = saved.hasApiKey ? "留空保留原密钥" : "仅在服务器端保存";
    keyHelp.textContent = changed && !clear ? "地址已更改。为避免把原密钥发给其他服务，请填写此地址的密钥，或选择清除原密钥。" : saved.hasApiKey
      ? "已有密钥，不会回显。留空保留，填写即可替换；更换 API 地址时请重新填写。"
      : "尚未保存密钥。建议使用专用的限额密钥，并妥善保护服务器数据库及备份。";
  }
  apiKey.addEventListener("input", updateFields);
  form.elements.model.addEventListener("input", updateFields);
  form.elements.endpoint.addEventListener("input", updateFields);
  clearApiKey.addEventListener("change", updateFields);
  updateFields();
  form.addEventListener("submit", async event => {
    event.preventDefault();
    if (submit.disabled) return;
    const fields = form.elements;
    const payload = { enabled: !clearApiKey.checked && (saved.hasApiKey || Boolean(apiKey.value)), webEnabled: false, endpoint: fields.endpoint.value.trim(),
      model: fields.model.value.trim(), dailyLimit: fields.dailyLimit.valueAsNumber,
      apiKey: apiKey.value, clearApiKey: clearApiKey.checked };
    submit.disabled = true;
    status.textContent = "正在保存…";
    try {
      saved = await api(endpoint, payload);
      if (!root.isConnected) return;
      form.elements.endpoint.value = saved.endpoint;
      form.elements.model.value = saved.model;
      form.elements.dailyLimit.value = saved.dailyLimit;
      apiKey.value = "";
      clearApiKey.checked = false;
      updateFields();
      status.textContent = saved.enabled ? "已保存。DeepSeek 官方配置会对每条文字提问先联网搜索。"
        : "已保存。未配置 API 时，仅查站内档案。";
    } catch (error) {
      if (root.isConnected) status.textContent = error.message;
    } finally {
      submit.disabled = false;
    }
  });
}

export function mountAdmin(main, user, params, refreshPublic) {
  const selected = params.get("tab");
  const tab = Object.hasOwn(tabs, selected) ? selected : "overview";
  if (user?.role !== "admin") {
    main.innerHTML = `<div class="wrap page"><div class="page-head"><span class="dragon-corner" data-dragon="book" aria-hidden="true"></span><h1>管理员后台</h1></div>
      <p class="panel">请使用管理员账号进入。${user ? "" : `<a class="text-link" href="${esc(loginLink("#admin"))}">登录</a>`}</p></div>`;
    return;
  }
  const editingCatalog = tab === "dish" || tab === "workshop";
  const placeholder = tab === "users" ? "搜索用户名" : tab === "reviews" ? "搜索用户名、条目标识或评论" : "搜索名称、地区或条目标识";
  main.innerHTML = `<div class="admin-page ops-shell">
    <aside class="ops-rail" aria-label="后台导航">
      <div class="ops-rail-brand"><span class="ops-seal" aria-hidden="true"><img src="/assets/logo.svg" alt=""></span>
        <div><small>寻味非遗</small><strong>管理工作台</strong></div>
        <button class="ops-menu-toggle" type="button" aria-expanded="false" aria-controls="ops-nav">菜单 ${icon("chevronDown", {size:14})}</button>
      </div>
      <nav id="ops-nav" class="ops-nav admin-tabs" aria-label="后台菜单">${menuGroups.map(([group, links]) =>
        `<div class="ops-nav-group"><p>${group}</p>${links.map(([key, glyph]) => {
          if (key === "uploads") {
            const activeSub = tab === "uploads" ? (params.get("sub") || "general") : "";
            return `<details class="ops-nav-sub"${tab === "uploads" ? " open" : ""}>
              <summary class="ops-nav-parent${tab === "uploads" ? " is-active" : ""}">
                ${icon(glyph, { size: 17 })}<span>${tabs[key]}</span>${icon("chevronDown", { size: 14, className: "ops-sub-caret" })}
              </summary>
              <div class="ops-nav-children">${uploadSubLinks.map(([subKey, subLabel, subGlyph]) =>
                `<a href="#admin?tab=uploads&sub=${subKey}" ${tab === "uploads" && activeSub === subKey ? 'aria-current="page"' : ""}>
                  ${icon(subGlyph, { size: 15 })}<span>${subLabel}</span></a>`).join("")}</div>
            </details>`;
          }
          return `<a href="${key === "overview" ? "#admin" : `#admin?tab=${key}`}" ${key === tab ? 'aria-current="page"' : ""}>
            ${icon(glyph, { size: 17 })}<span>${tabs[key]}</span>${key === "moderation" ? '<span class="ops-nav-badge" data-mod-badge hidden>0</span>' : ""}</a>`;
        }).join("")}</div>`).join("")}</nav>
      <div class="ops-rail-note">${icon("shieldCheck", {size:15})} 管理员工作区</div>
    </aside>
    <div class="ops-main"><header class="ops-head"><div class="dragon-row">
        <span class="dragon-mini" data-dragon="${tab === "reviews" || tab === "chats" ? "listen" : tab === "overview" ? "abacus" : "book"}" aria-hidden="true"></span><div><p class="ops-kicker">运营工作台 <span aria-hidden="true">/</span> ${tab === "overview" ? "数据分析" : "后台管理"}</p>
        <h1>${tabs[tab]}</h1></div></div>${tab === "overview" ? '<div data-period-control></div>' : ""}</header>
    <div class="ops-mod-live-banner" data-mod-live-banner hidden role="alert"></div>
    <div data-admin-content>${["overview", "submissions", "moderation", "chats", "assistant", "danmaku", "uploads"].includes(tab) ? "" : `<section class="panel admin-section">
      <div class="admin-toolbar">
        ${editingCatalog ? `<input class="input" type="search" aria-label="${placeholder}" placeholder="${placeholder}">
          <button class="button primary" type="button" data-admin-add disabled>新增${tab === "dish" ? "档案" : "关卡"}</button>` :
          `<form class="admin-search"><input class="input" type="search" name="q" maxlength="100" aria-label="${placeholder}" placeholder="${placeholder}">
            <button type="submit" class="button">搜索</button></form>`}
      </div>
      <p class="small form-message" data-admin-status role="status"></p>
      <div data-admin-editor class="admin-editor" hidden></div>
      <div data-admin-list></div>
    </section>`}</div></div>
  </div>`;
  const menu = main.querySelector(".ops-menu-toggle");
  menu.addEventListener("click", () => menu.setAttribute("aria-expanded", String(menu.getAttribute("aria-expanded") !== "true")));

  const badgeEl = main.querySelector("[data-mod-badge]");
  const liveBannerEl = main.querySelector("[data-mod-live-banner]");
  let prevPending = null;
  let prevTopId = null;
  let pollTimer = 0;

  function applyModerationSummary(summary) {
    if (!summary || !main.isConnected) return;
    const total = Number(summary.pendingTotal) || 0;
    if (badgeEl) {
      badgeEl.hidden = total <= 0;
      badgeEl.textContent = total > 99 ? "99+" : String(total);
    }
    const top = summary.latest?.[0];
    if (prevPending !== null && (total > prevPending || (top && top.id !== prevTopId && total > 0))) {
      toast(`⚠ AI 审核发现新的疑似违禁内容（待复核 ${total} 条）`);
    }
    prevPending = total;
    prevTopId = top?.id ?? null;

    if (!liveBannerEl) return;
    if (total <= 0) {
      liveBannerEl.hidden = true;
      liveBannerEl.innerHTML = "";
      return;
    }
    const bt = summary.byType || {};
    const parts = [
      bt.review ? `评论 ${bt.review}` : "",
      bt.danmaku ? `弹幕 ${bt.danmaku}` : "",
      bt.submission ? `档案 ${bt.submission}` : "",
    ].filter(Boolean).join(" · ");
    const snippet = top ? highlightFlaggedText(String(top.content || "").slice(0, 72), top.highlights) : "";
    liveBannerEl.hidden = false;
    liveBannerEl.className = `ops-mod-live-banner${summary.highCount > 0 ? " is-high" : ""}`;
    liveBannerEl.innerHTML = `<div class="ops-mod-live-text">
        <span class="ops-live-pulse" aria-hidden="true"></span>
        <div>
          <strong>AI 实时审核提醒：发现 ${total} 条疑似违禁内容待人工复核</strong>
          <span class="small">${parts ? `（${parts}）` : ""}${top ? ` · 最新命中：${snippet}` : ""}</span>
        </div>
      </div>
      ${tab === "moderation" ? "" : '<a class="button primary" href="#admin?tab=moderation">立即人工复核 →</a>'}`;
  }

  async function pollModerationSummary() {
    if (!main.isConnected) return;
    try {
      const summary = await api("/api/admin/moderation/summary");
      applyModerationSummary(summary);
    } catch { /* Silent background poll retry on next tick. */ }
  }
  pollModerationSummary();
  pollTimer = setInterval(pollModerationSummary, 15000);

  let tabCleanup = () => {};
  if (tab === "overview") {
    mountDashboard(main.querySelector("[data-admin-content]"), main.querySelector("[data-period-control]"));
  } else if (tab === "chats") {
    mountAiChatsAdmin(main.querySelector("[data-admin-content]"), params);
  } else if (tab === "assistant") {
    mountAssistantSettings(main.querySelector("[data-admin-content]"));
  } else if (tab === "danmaku") {
    mountDanmakuAdmin(main.querySelector("[data-admin-content]"), params);
  } else if (tab === "uploads") {
    mountUploadsAdmin(main.querySelector("[data-admin-content]"), params);
  } else if (tab === "moderation") {
    mountAiModerationAdmin(main.querySelector("[data-admin-content]"), params, {
      onSummaryChange: applyModerationSummary,
      refreshPublic,
    });
  } else if (tab === "submissions") {
    tabCleanup = mountArchiveModeration(main.querySelector("[data-admin-content]"), params, refreshPublic) || (() => {});
  } else {
    const root = main.querySelector(".admin-section");
    if (editingCatalog) tabCleanup = mountCatalog(root, tab, refreshPublic) || (() => {});
    else mountModeration(root, tab, refreshPublic);
  }
  return () => {
    clearInterval(pollTimer);
    tabCleanup?.();
  };
}
