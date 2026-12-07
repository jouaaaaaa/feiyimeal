import { loginLink } from "./account.js";
import { api, displayDate, esc, pagination, toast, uuid } from "./common.js";
import { icon } from "./icons.js";
import { confirmAction } from "./ui-dialog.js";

const endpoint = "/api/archive-submissions";
const adminEndpoint = "/api/admin/archive-submissions";
const states = { draft: "草稿", pending: "待审核", returned: "需修改", approved: "已发布" };
const fields = {
  name: ["档案名称", 120], projectTitle: ["名录项目名称", 240], city: ["市、县或区", 60],
  summary: ["项目简介", 1500], sourceTitle: ["认定出处名称", 240], source: ["认定出处链接", 500],
  code: ["项目编号", 80], batch: ["公布批次", 120], applicant: ["申报地区或单位", 160],
  protectionUnit: ["保护单位", 160], archiveCategory: ["官方名录类别", 60],
  distribution: ["流传地区", 500], craft: ["传承与制作技艺", 2000], culture: ["食俗与文化", 2000],
  photoCredit: ["配图署名与出处", 200], changeNote: ["投稿说明", 400],
};
const categories = ["菜肴", "面点", "米粉", "粉丝", "糕点", "糖与蜜饯", "茶饮", "酿酒", "乳制品", "豆制品",
  "腌制与酿造", "醋与酱油", "食用油", "制盐", "饮食习俗", "传统工艺"];
const archiveCategories = ["传统技艺", "民俗", "传统美术", "传统医药", "其他"];
const keys = ["code", "batch", "applicant", "protectionUnit"];
const list = text => text.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
const shownDate = value => value ? displayDate(value) : "";
const draftLink = id => `#contribute?draft=${encodeURIComponent(id)}`;
const photoLink = id => `/api/archive-photos/${encodeURIComponent(id)}`;
const status = state => `<span class="submission-status" data-state="${esc(state)}">${esc(states[state] ?? state)}</span>`;

function layout(main, title, subtitle, content) {
  main.innerHTML = `<div class="wrap page submission-page">
    <div class="page-head"><h1>${esc(title)}</h1><p class="subtitle">${esc(subtitle)}</p></div>
    ${content}</div>`;
  return main.firstElementChild;
}

function input(name, value = "", { required = false, placeholder = "", type = "text" } = {}) {
  const [label, max] = fields[name];
  return `<label>${label}<input class="input" name="${name}" value="${esc(value)}" maxlength="${max}"
    type="${type}" ${required ? "required" : ""} placeholder="${esc(placeholder)}"></label>`;
}

function textarea(name, value = "", { required = false, rows = 3, label = fields[name]?.[0], max = fields[name]?.[1] ?? 3400 } = {}) {
  return `<label>${label}<textarea class="input" name="${name}" rows="${rows}" maxlength="${max}"
    ${required ? "required" : ""}>${esc(value)}</textarea></label>`;
}

function select(name, label, values, current) {
  const choices = current && !values.includes(current) ? [...values, current] : values;
  return `<label>${label}<select class="input" name="${name}" required><option value="">请选择</option>
    ${choices.map(value => `<option ${value === current ? "selected" : ""}>${esc(value)}</option>`).join("")}</select></label>`;
}

function referenceRow(reference = {}) {
  return `<div class="submission-reference-row" data-reference>
    <label>资料标题<input class="input" data-ref-title maxlength="240" value="${esc(reference.title ?? "")}"></label>
    <label>资料链接<input class="input" data-ref-url type="url" maxlength="500" value="${esc(reference.url ?? "")}"></label>
    <button class="icon-button" type="button" data-remove-reference aria-label="移除这条参考资料">${icon("close", { size: 16 })}</button>
  </div>`;
}

function formMarkup(record, options, { changeNote = "", photoCredit = "" } = {}) {
  const archive = record.archive ?? {};
  const registry = record.registry ?? {};
  return `<details class="panel submission-section" open><summary>项目基本信息</summary>
    <div class="submission-fields">
      ${input("name", record.name, { required: true, placeholder: "例如 鼓浪屿馅饼" })}
      ${input("projectTitle", record.projectTitle, { required: true, placeholder: "填写官方名录中的完整名称" })}
      ${select("province", "省级地区", options.provinces, record.province)}
      ${input("city", record.city, { required: true, placeholder: "例如 厦门市思明区；已有档案请沿用标准地名" })}
      ${select("level", "非遗级别", options.levels, record.level)}
      ${select("category", "饮食分类", categories, record.category)}
      ${select("archiveCategory", "官方名录类别", archiveCategories, archive.category)}
      ${input("distribution", archive.distribution, { placeholder: "例如 福建厦门市思明区鼓浪屿" })}
      <div class="submission-full">${textarea("summary", record.summary, { required: true, rows: 5 })}</div>
    </div></details>
    <details class="panel submission-section" open><summary>认定出处与参考资料</summary>
      <p class="small muted">填写能核对项目名称、级别的政府公告或非遗机构名录。可补充传承、工序和文化介绍的出处。</p>
      <div class="submission-fields">
        ${input("sourceTitle", record.sourceTitle, { required: true, placeholder: "例如 福建省第七批省级非遗名录" })}
        ${input("source", record.source, { required: true, type: "url", placeholder: "https://" })}
        ${keys.map(key => input(key, registry[key])).join("")}
      </div>
      <div class="submission-ref-list" data-references>${(archive.references ?? []).map(referenceRow).join("")}</div>
      <button class="button" type="button" data-add-reference>添加参考资料</button>
    </details>
    <details class="panel submission-section"><summary>传承信息、工序与配图 <span class="muted small">选填</span></summary>
      <div class="submission-fields">
        ${textarea("craft", archive.craft)}
        ${textarea("culture", archive.culture)}
        ${textarea("ethnicGroups", (archive.ethnicGroups ?? []).join("\n"), { label: "涉及民族或社群（每行一项）", rows: 2 })}
        ${textarea("modes", (archive.modes ?? []).join("\n"), { label: "传承方式（每行一项）", rows: 2 })}
        ${textarea("ingredients", (record.ingredients ?? []).join("\n"), { label: "档案用料（每行一项）" })}
        ${textarea("techniques", (record.techniques ?? []).join("\n"), { label: "相关技法（每行一项）" })}
        <div class="submission-full">${textarea("steps", (archive.steps ?? []).join("\n"), { label: "详细制作工序（每行一步）", rows: 5 })}</div>
        <div class="submission-full">${textarea("people", (archive.people ?? []).map(person =>
          [person.name, person.ethnicity ?? "", person.url ?? "", person.detail ?? ""].join(" | ")).join("\n"),
        { label: "代表性传承人（每行一位，姓名 | 民族 | 公开链接 | 简介）", max: 24000 })}</div>
        <label>上传配图<input type="file" class="input" data-photo-file accept="image/jpeg,image/png,image/webp">
          <span class="small muted">上传自己的照片或获准发布的图片。支持 JPEG、PNG、WebP。</span></label>
        ${input("photoCredit", photoCredit, { placeholder: "添加照片时填写，例如 本人拍摄，摄影：张某" })}
        <div class="submission-full" data-photo-preview></div>
      </div>
    </details>
    <section class="panel submission-section">${textarea("changeNote", changeNote, { required: true, rows: 2 })}
      <p class="small muted">审核通过后，投稿说明会出现在档案的修订记录中。</p></section>`;
}

function readForm(form) {
  const data = new FormData(form);
  const value = key => (data.get(key) ?? "").trim();
  const archive = { category: value("archiveCategory"), distribution: value("distribution"),
    craft: value("craft"), culture: value("culture"),
    ethnicGroups: list(value("ethnicGroups")), modes: list(value("modes")), steps: list(value("steps")),
    people: list(value("people")).map(row => {
      const [name, ethnicity = "", url = "", ...words] = row.split("|").map(part => part.trim());
      return { name, ethnicity, url, detail: words.join(" | ") };
    }),
    references: [...form.querySelectorAll("[data-reference]")].map(row => ({
      title: row.querySelector("[data-ref-title]").value.trim(),
      url: row.querySelector("[data-ref-url]").value.trim(),
    })).filter(item => item.title || item.url),
  };
  for (const key of Object.keys(archive)) if (!archive[key]?.length) delete archive[key];
  archive.people = archive.people?.map(person => Object.fromEntries(Object.entries(person).filter(([, text]) => text)));
  return {
    ...Object.fromEntries(["name", "projectTitle", "province", "city", "category", "level", "summary", "sourceTitle", "source"]
      .map(key => [key, value(key)])),
    registry: Object.fromEntries(keys.map(key => [key, value(key)]).filter(([, text]) => text)),
    archive, ingredients: list(value("ingredients")), techniques: list(value("techniques")),
  };
}

function normalized(value) {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    return Object.fromEntries(Object.keys(value).filter(key => value[key] !== undefined).sort()
      .map(key => [key, normalized(value[key])]));
  }
  return Array.isArray(value) ? value.map(normalized) : value;
}

function same(a, b) {
  return JSON.stringify(normalized(a)) === JSON.stringify(normalized(b));
}

function fieldPairs(data) {
  return { ...data, ...data.archive, ...data.registry, archiveCategory: data.archive?.category,
    category: data.category };
}

const comparisonLabels = {
  ...Object.fromEntries(Object.entries(fields).map(([key, entry]) => [key, entry[0]])),
  province: "省级地区", level: "非遗级别", category: "饮食分类", ingredients: "档案用料", techniques: "相关技法",
  ethnicGroups: "涉及民族或社群", modes: "传承方式", steps: "详细制作工序", people: "代表性传承人", references: "参考资料",
};

function asLink(value, label = value) {
  let url;
  try { url = new URL(value); } catch { return esc(label || ""); }
  return ["https:", "http:"].includes(url.protocol)
    ? `<a class="text-link" href="${esc(url.href)}" target="_blank" rel="noopener noreferrer">${esc(label)}</a>` : esc(label);
}

function showValue(key, value) {
  if (!value || (Array.isArray(value) && value.length === 0)) return '<span class="muted">未填写</span>';
  if (key === "source") return asLink(value);
  if (!Array.isArray(value)) return esc(value);
  return `<ul class="submission-value-list">${value.map(row => `<li>${typeof row === "string" ? esc(row)
    : row.title ? asLink(row.url, row.title) : [row.url ? asLink(row.url, row.name) : esc(row.name),
      row.ethnicity && esc(row.ethnicity), row.detail && esc(row.detail)].filter(Boolean).join(" · ")}</li>`).join("")}</ul>`;
}

function diff(before, after, isNew) {
  const old = fieldPairs(before);
  const next = fieldPairs(after);
  const changed = Object.keys(comparisonLabels).filter(key => !same(old[key], next[key]) &&
    (old[key] || next[key]) && !(Array.isArray(next[key]) && !next[key].length && !old[key]));
  if (!changed.length) return '<p class="muted small">文字内容暂无变动。</p>';
  return `<dl class="submission-diff${isNew ? " submission-diff-new" : ""}">${changed.map(key => `<div data-field="${key}"><dt>${comparisonLabels[key]}</dt>
    <dd class="${isNew ? "submission-added" : "submission-columns"}">${isNew ? showValue(key, next[key]) :
      `<div><span class="small muted">公开原文</span><div>${showValue(key, old[key])}</div></div>
       <div><span class="small muted">投稿内容</span><div>${showValue(key, next[key])}</div></div>`}</dd></div>`).join("")}</dl>`;
}

function mergeLatest(base, proposed, latest) {
  const group = (previous, draft, current) => Object.fromEntries(
    [...new Set([...Object.keys(previous), ...Object.keys(draft), ...Object.keys(current)])]
      .map(key => [key, same(previous[key], draft[key]) ? current[key] : draft[key]]));
  return { ...group(base, proposed, latest), archive: group(base.archive ?? {}, proposed.archive ?? {}, latest.archive ?? {}),
    registry: group(base.registry ?? {}, proposed.registry ?? {}, latest.registry ?? {}) };
}

async function encodePhoto(file) {
  if (!["image/jpeg", "image/png", "image/webp"].includes(file.type) || file.size > 12_000_000) {
    throw new Error("请选择 12 MB 以内的 JPEG、PNG 或 WebP 图片");
  }
  const bitmap = await createImageBitmap(file);
  try {
    if (!bitmap.width || !bitmap.height) throw new Error("无法读取图片");
    const max = Math.min(1, 1440 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * max));
    canvas.height = Math.max(1, Math.round(bitmap.height * max));
    const context = canvas.getContext("2d");
    context.fillStyle = "#fff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    for (const quality of [.86, .72, .58, .43]) {
      const url = canvas.toDataURL("image/jpeg", quality);
      const image = url.split(",")[1];
      if (image && image.length <= 560_000) return image;
    }
    throw new Error("这张图片压缩后仍过大，请选择较小的图片");
  } finally {
    bitmap.close();
  }
}

function rowsMarkup(data, link, admin = false) {
  return data.rows.length ? `<ul class="submission-list">
    ${data.rows.map(row => `<li><div><a class="text-link" href="${esc(link(row.id))}">${esc(row.name || "未命名档案")}</a>
      <p class="small muted">${row.target ? "编辑档案" : "新建档案"} · ${admin && row.author ? esc(row.author) + " · " : ""}${shownDate(row.updatedAt)}</p>
      ${row.reviewNote ? `<p class="small">${esc(row.reviewNote)}</p>` : ""}</div>${status(row.status)}</li>`).join("")}
    </ul>${pagination(data)}` : '<p class="muted">这里还没有稿件。</p>';
}

async function personalList(root) {
  const results = root.querySelector("[data-submission-list]");
  async function load(page) {
    results.setAttribute("aria-busy", "true");
    try {
      const data = await api(`${endpoint}?page=${page}`);
      if (results.isConnected) results.innerHTML = rowsMarkup(data, draftLink);
    } catch (error) {
      if (results.isConnected) results.textContent = error.message;
    } finally { results.removeAttribute("aria-busy"); }
  }
  results.addEventListener("click", event => {
    const page = event.target.closest("[data-page]")?.dataset.page;
    if (page) load(page);
  });
  await load(1);
}

export function mountContributions(main, user, params) {
  const id = params.get("draft");
  const target = params.get("dish");
  const create = params.has("new");
  if (!user) {
    layout(main, "贡献非遗档案", "登录后可以创建档案、提议修改和查看投稿进度。",
      `<a class="button primary" href="${esc(loginLink())}">登录后投稿</a>`);
    return;
  }
  if (id || target || create) {
    const root = layout(main, id ? "档案投稿" : target ? "编辑非遗档案" : "新建非遗档案",
      "内容经管理员审核后发布。", '<div data-submission-work role="status">正在加载…</div>');
    openEditor(root, id, target);
    return;
  }
  const root = layout(main, "我的档案投稿", "继续编辑草稿，或查看每份稿件的审核结果。",
    `<div class="actions submission-top"><a href="#contribute?new=1" class="button primary">新建非遗档案</a>
      <a href="#atlas" class="button">去图谱查找已有档案</a></div>
    <section class="panel submission-section" data-submission-list aria-live="polite">正在加载…</section>`);
  personalList(root);
}

async function openEditor(root, id, target) {
  const work = root.querySelector("[data-submission-work]");
  try {
    const [options, loaded] = await Promise.all([
      api(`${endpoint}/options`),
      id ? api(`${endpoint}/${encodeURIComponent(id)}`) : target ? api(`/api/archive-edit/${encodeURIComponent(target)}`) : null,
    ]);
    if (!root.isConnected) return;
    const record = id ? loaded : { id: uuid(), target, version: 0, data: loaded?.data ?? {},
      baseData: loaded?.data ?? {}, baseRevision: loaded?.revision ?? "", current: loaded, status: "draft" };
    work.removeAttribute("role");
    work.innerHTML = `<div class="actions submission-top"><a class="text-link" href="#contribute">返回我的投稿</a>
      ${record.target ? `<a class="text-link" href="#dish/${esc(record.target)}">查看公开档案</a>` : ""}
      ${status(record.status)}</div>
      ${record.reviewNote ? `<p class="submission-notice">审核意见 · ${esc(record.reviewNote)}</p>` : ""}
      <p class="form-message" role="status" data-submission-message></p>
      <div data-submission-content></div>`;
    if (["draft", "returned"].includes(record.status)) mountForm(work, record, options);
    else mountReadOnly(work, record);
  } catch (error) {
    if (root.isConnected) work.innerHTML = `<p>${esc(error.message)}</p><a href="#contribute" class="text-link">返回我的投稿</a>`;
  }
}

function mountReadOnly(work, record) {
  const content = work.querySelector("[data-submission-content]");
  const message = work.querySelector("[data-submission-message]");
  content.before(message);
  content.innerHTML = `<section class="panel submission-section"><h2>${esc(record.name)}</h2>
    <p class="muted">${esc(record.changeNote)}</p>${diff(record.baseData, record.data, !record.target)}
    ${record.hasPhoto ? `<figure class="submission-photo"><img src="${photoLink(record.id)}" alt="投稿配图"><figcaption>${esc(record.photoCredit)}</figcaption></figure>` : ""}
    <div class="actions">
      ${record.status === "pending" ? '<button class="button" type="button" data-withdraw>撤回到草稿</button>' : ""}
      ${record.publishedId ? `<a class="button primary" href="#dish/${esc(record.publishedId)}">查看已发布档案</a>` : ""}
    </div></section>`;
  content.querySelector("[data-withdraw]")?.addEventListener("click", async event => {
    const button = event.currentTarget;
    button.disabled = true;
    try {
      await api(`${endpoint}/${record.id}`, { action: "withdraw", version: record.version });
      if (work.isConnected) openEditor(work.closest(".submission-page"), record.id, null);
    } catch (error) {
      message.textContent = error.message;
      button.disabled = false;
    }
  });
}

function mountForm(work, record, options) {
  const content = work.querySelector("[data-submission-content]");
  const message = work.querySelector("[data-submission-message]");
  content.innerHTML = `<form class="submission-form"><div data-edit-warnings></div><div data-edit-fields></div>
    <details class="panel submission-section" data-preview><summary>预览修改内容</summary><div data-diff></div></details>
    <div class="actions submission-actions">
      <button type="submit" value="submit" class="button primary">提交审核</button>
      <button type="submit" value="save" class="button" formnovalidate>保存草稿</button>
      ${record.version ? '<button type="button" class="text-link" data-discard>删除草稿</button>' : ""}
    </div></form>`;
  const form = content.querySelector("form");
  form.querySelector(".submission-actions").before(message);
  const editor = form.querySelector("[data-edit-fields]");
  const warnings = form.querySelector("[data-edit-warnings]");
  let photo;
  let encoding = false;
  let busy = false;
  function draw(values, notes = record) {
    editor.innerHTML = formMarkup(values, options, notes);
    drawPhoto();
  }
  function drawPhoto() {
    const picture = photo ? `data:image/jpeg;base64,${photo}` : photo === undefined && record.hasPhoto
      ? photoLink(record.id) : record.current?.photo?.id ? photoLink(record.current.photo.id) : "";
    const removable = photo !== null && (photo || record.hasPhoto);
    editor.querySelector("[data-photo-preview]").innerHTML = picture ? `<figure class="submission-photo">
      <img src="${picture}" alt="${removable ? "待提交配图" : "档案现有配图"}"></figure>
      ${removable ? '<button type="button" class="text-link" data-remove-photo>移除此配图</button>' : ""}` : "";
  }
  function drawWarnings() {
    warnings.innerHTML = record.stale ? `<div class="submission-notice">公开档案已有新版本。${record.current.revision ?
      '同步后会保留你填写的改动，请检查对比再提交。 <button type="button" class="text-link" data-rebase>同步最新版本</button>' :
      "该档案已下架。"} </div>` : "";
    form.querySelector('[value="submit"]').disabled = record.stale;
  }
  draw(record.data);
  drawWarnings();
  form.querySelector("[data-preview]").addEventListener("toggle", event => {
    if (event.currentTarget.open) form.querySelector("[data-diff]").innerHTML = diff(record.baseData, readForm(form), !record.target);
  });
  editor.addEventListener("change", async event => {
    if (!event.target.matches("[data-photo-file]") || !event.target.files[0]) return;
    encoding = true;
    message.textContent = "正在处理配图…";
    try {
      photo = await encodePhoto(event.target.files[0]);
      if (!form.isConnected) return;
      drawPhoto();
      message.textContent = "配图已就绪，保存或提交时将一起上传。";
    } catch (error) {
      message.textContent = error.message;
    } finally { encoding = false; }
  });
  form.addEventListener("click", async event => {
    const button = event.target.closest("button");
    if (!button || busy) return;
    if (button.matches("[data-add-reference]")) {
      const refs = editor.querySelector("[data-references]");
      if (refs.children.length >= 12) { toast("最多可添加 12 条参考资料"); return; }
      refs.insertAdjacentHTML("beforeend", referenceRow());
      refs.lastElementChild.querySelector("input").focus();
    } else if (button.matches("[data-remove-reference]")) {
      button.closest("[data-reference]").remove();
      editor.querySelector("[data-add-reference]").focus();
    } else if (button.matches("[data-remove-photo]")) {
      photo = null;
      editor.querySelector("[data-photo-file]").value = "";
      drawPhoto();
    } else if (button.matches("[data-rebase]")) {
      busy = true;
      button.disabled = true;
      try {
        const current = await api(`/api/archive-edit/${encodeURIComponent(record.target)}`);
        if (!form.isConnected) return;
        const notes = Object.fromEntries(new FormData(form));
        const merged = mergeLatest(record.baseData, readForm(form), current.data);
        Object.assign(record, { current, baseData: current.data, baseRevision: current.revision, stale: false });
        draw(merged, notes);
        drawWarnings();
        const preview = form.querySelector("[data-preview]");
        preview.open = true;
        form.querySelector("[data-diff]").innerHTML = diff(record.baseData, readForm(form), !record.target);
        message.textContent = "已同步公开版本。";
      } catch (error) {
        message.textContent = error.message;
      } finally { busy = false; button.disabled = false; }
    } else if (button.matches("[data-discard]")) {
      if (!await confirmAction({ title: "删除这份稿件？", message: "草稿内容将从我的投稿中移除。", action: "删除", trigger: button })) return;
      try {
        await api(`${endpoint}/${record.id}`, { action: "discard", version: record.version });
        if (form.isConnected) location.hash = "#contribute";
      } catch (error) { message.textContent = error.message; }
    }
  });
  form.addEventListener("submit", async event => {
    event.preventDefault();
    if (busy || encoding) return;
    const action = event.submitter?.value ?? "submit";
    if (action === "submit" && record.stale) return;
    const values = new FormData(form);
    const body = { action, target: record.target, baseRevision: record.baseRevision, version: record.version,
      data: readForm(form), changeNote: values.get("changeNote"), photoCredit: values.get("photoCredit") };
    if (photo !== undefined) body.photo = photo;
    const controls = [...form.querySelectorAll('button[type="submit"]')];
    busy = true;
    controls.forEach(button => { button.disabled = true; });
    message.textContent = action === "submit" ? "正在提交审核…" : "正在保存草稿…";
    try {
      const saved = await api(`${endpoint}/${record.id}`, body);
      if (!form.isConnected) return;
      Object.assign(record, saved);
      photo = undefined;
      history.replaceState(null, "", draftLink(record.id));
      if (saved.status === "pending") {
        message.textContent = "已提交审核，可在我的投稿中查看进度。";
        mountReadOnly(work, record);
      } else {
        message.textContent = "草稿已保存。";
        drawPhoto();
        drawWarnings();
        if (!form.querySelector("[data-discard]")) {
          form.querySelector(".submission-actions").insertAdjacentHTML("beforeend",
            '<button type="button" class="text-link" data-discard>删除草稿</button>');
        }
      }
    } catch (error) {
      message.textContent = error.message;
      if (error.status === 409 && record.target) {
        try {
          const current = await api(`/api/archive-edit/${encodeURIComponent(record.target)}`);
          if (form.isConnected && current.revision !== record.baseRevision) {
            Object.assign(record, { current, stale: true });
            drawWarnings();
          }
        } catch { /* Keep the server's conflict message visible. */ }
      }
    } finally {
      busy = false;
      controls.forEach(button => { button.disabled = record.stale && button.value === "submit"; });
    }
  });
}

export function mountArchiveModeration(root, params, refreshPublic) {
  const selected = params.get("submission");
  const base = "#admin?tab=submissions";
  const filters = { pending: "待审核", returned: "已退回", approved: "已发布" };
  const currentFilter = Object.hasOwn(filters, params.get("status")) ? params.get("status") : "pending";
  root.innerHTML = `<section class="panel submission-section admin-submissions">
    <nav class="actions submission-top" aria-label="投稿审核状态">${Object.entries(filters).map(([key, label]) =>
      `<a class="button${key === currentFilter ? " primary" : ""}" href="${base}&status=${key}">${label}</a>`).join("")}</nav>
    <div data-review-results aria-live="polite">正在加载稿件…</div></section>`;
  const results = root.querySelector("[data-review-results]");
  async function load(page) {
    try {
      const data = await api(`${adminEndpoint}?status=${currentFilter}&page=${page}`);
      if (results.isConnected) results.innerHTML = rowsMarkup(data,
        id => `${base}&status=${currentFilter}&submission=${encodeURIComponent(id)}`, true);
    } catch (error) { if (results.isConnected) results.textContent = error.message; }
  }
  results.addEventListener("click", event => {
    const page = event.target.closest("[data-page]")?.dataset.page;
    if (page) load(page);
  });
  if (!selected) { load(1); return; }
  (async () => {
    try {
      const row = await api(`${adminEndpoint}/${encodeURIComponent(selected)}`);
      if (!results.isConnected) return;
      results.innerHTML = `<article class="submission-review">
        <h2>${esc(row.name || "未命名档案")}</h2><p class="muted small">${esc(row.author)} · ${shownDate(row.updatedAt)} · ${row.target ? "编辑档案" : "新建档案"}</p>
        <p>${esc(row.changeNote)}</p>
        <p class="small">认定出处 · ${asLink(row.data.source, row.data.sourceTitle)}</p>${status(row.status)}
        ${row.stale && row.status === "pending" ? '<p class="submission-notice">公开档案已更新。请退回稿件，提醒投稿人同步后重新提交。</p>' : ""}
        ${row.target ? `<p><a class="text-link" href="#dish/${esc(row.target)}">查看当前公开档案</a></p>` : ""}
        ${diff(row.baseData, row.data, !row.target)}
        ${row.hasPhoto ? `<figure class="submission-photo"><img src="${photoLink(row.id)}" alt="投稿配图"><figcaption>${esc(row.photoCredit)}</figcaption></figure>` : ""}
        ${row.reviewNote ? `<p class="submission-notice">审核意见 · ${esc(row.reviewNote)}</p>` : ""}
        ${row.publishedId ? `<a class="button" href="#dish/${esc(row.publishedId)}">查看发布结果</a>` : ""}
        ${row.status === "pending" ? `<form class="submission-form">
          <label>审核意见（退回时必填）<textarea class="input" name="note" rows="3" maxlength="500"></textarea></label>
          <p class="form-message" role="status"></p>
          <div class="actions"><button class="button primary" type="submit" value="approve" ${row.stale ? "disabled" : ""}>通过并发布</button>
            <button class="button" type="submit" value="return">退回修改</button></div></form>` : ""}
      </article>`;
      const form = results.querySelector("form");
      let busy = false;
      form?.addEventListener("submit", async event => {
        event.preventDefault();
        if (busy) return;
        const action = event.submitter?.value;
        const note = form.elements.note.value.trim();
        const message = form.querySelector(".form-message");
        if (action === "return" && !note) {
          message.textContent = "请填写需要修改的内容。";
          form.elements.note.focus();
          return;
        }
        busy = true;
        try {
          if (action === "approve" && !await confirmAction({ title: "发布这份档案？",
            message: "发布后，档案和通过审核的配图会在图谱公开显示。", action: "发布", trigger: event.submitter })) return;
          for (const button of form.querySelectorAll("button")) button.disabled = true;
          await api(`${adminEndpoint}/${row.id}`, { action, note, version: row.version });
          if (action === "approve") {
            try { await refreshPublic(); } catch { /* The publication has already been recorded. */ }
          }
          if (form.isConnected) {
            toast(action === "approve" ? "档案已发布" : "稿件已退回");
            location.hash = `${base}&status=${action === "approve" ? "approved" : "returned"}&submission=${row.id}`;
          }
        } catch (error) { message.textContent = error.message; }
        finally {
          busy = false;
          for (const button of form.querySelectorAll("button")) button.disabled = row.stale && button.value === "approve";
        }
      });
    } catch (error) { if (results.isConnected) results.textContent = error.message; }
  })();
}

export function mountArchiveHistory(details, item) {
  const results = details.querySelector("[data-history-results]");
  let loaded = false;
  async function load(page) {
    try {
      const data = await api(`/api/archive-history/${encodeURIComponent(item)}?page=${page}`);
      if (!results.isConnected) return;
      loaded = true;
      results.innerHTML = data.rows.length ? `<ul class="submission-history">${data.rows.map(row =>
        `<li><strong>${row.created ? "创建档案" : "修订档案"}</strong> · ${shownDate(row.publishedAt)}
        <p>${esc(row.changeNote)}</p></li>`).join("")}</ul>${pagination(data)}` : '<p class="small muted">暂无投稿修订记录。</p>';
    } catch (error) { if (results.isConnected) results.textContent = error.message; }
  }
  details.addEventListener("toggle", () => { if (details.open && !loaded) load(1); });
  results.addEventListener("click", event => {
    const page = event.target.closest("[data-page]")?.dataset.page;
    if (page) load(page);
  });
}
