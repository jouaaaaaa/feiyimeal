import { loginLink } from "./account.js";
import { highlightFlaggedText, renderModerationInlineBadge } from "./admin-danmaku.js";
import { api, displayDate, esc, formatBytes, pagination, toast, uploadFile, uuid } from "./common.js";
import { mountDanmakuPlayer } from "./danmaku-player.js";
import { icon } from "./icons.js";
import { mountRichEditor } from "./rich-editor.js";
import { enhanceRichArticle, safeUrl } from "./rich-render.js";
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
  videoUrl: ["视频播放地址", 1000], videoTitle: ["视频标题", 160],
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
    <div class="page-head"><span class="dragon-corner" data-dragon="stamp" aria-hidden="true"></span>
      <h1>${esc(title)}</h1><p class="subtitle">${esc(subtitle)}</p></div>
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

function personRow(person = {}) {
  return `<div class="submission-person-row" data-person>
    <label>传承人姓名<input class="input" data-person-name maxlength="240" value="${esc(person.name ?? "")}" placeholder="必填"></label>
    <label>民族<input class="input" data-person-eth maxlength="60" value="${esc(person.ethnicity ?? "")}" placeholder="例如 汉族、壮族"></label>
    <label>公开资料链接<input class="input" data-person-url type="url" maxlength="500" value="${esc(person.url ?? "")}" placeholder="https://"></label>
    <button class="icon-button" type="button" data-remove-person aria-label="移除该传承人">${icon("close", { size: 16 })}</button>
    <label class="submission-person-detail">传承人简介<input class="input" data-person-detail maxlength="400" value="${esc(person.detail ?? "")}" placeholder="代表性事迹或师承说明"></label>
  </div>`;
}

function stepRow(text = "", index = 0) {
  return `<div class="submission-step-row" data-step-row>
    <span class="submission-step-num" data-step-idx>${index + 1}</span>
    <textarea class="input" data-step-text rows="2" maxlength="200" placeholder="描述本道工序的操作要点…">${esc(text)}</textarea>
    <div class="submission-step-actions">
      <button class="icon-button" type="button" data-step-up aria-label="上移步骤">↑</button>
      <button class="icon-button" type="button" data-step-down aria-label="下移步骤">↓</button>
      <button class="icon-button" type="button" data-remove-step aria-label="移除步骤">${icon("close", { size: 15 })}</button>
    </div>
  </div>`;
}

function formMarkup(record, options, { changeNote = "", photoCredit = "" } = {}) {
  const archive = record.archive ?? {};
  const registry = record.registry ?? {};
  const people = archive.people ?? [];
  const steps = archive.steps ?? [];
  return `<nav class="submission-jump-nav" aria-label="编辑分区导航" data-editor-jumps>
      <button type="button" data-jump-sec="sec-basic">1. 基本信息</button>
      <button type="button" data-jump-sec="sec-video">2. 视频与弹幕播放器</button>
      <button type="button" data-jump-sec="sec-rich">3. 图文详述编辑器</button>
      <button type="button" data-jump-sec="sec-source">4. 认定出处与资料</button>
      <button type="button" data-jump-sec="sec-craft">5. 传承信息与配图</button>
      <button type="button" data-jump-sec="sec-note">6. 投稿说明</button>
    </nav>
    <details class="panel submission-section" id="sec-basic" open><summary>项目基本信息</summary>
    <div class="submission-fields">
      ${input("name", record.name, { required: true, placeholder: "例如 鼓浪屿馅饼" })}
      ${input("projectTitle", record.projectTitle, { required: true, placeholder: "填写官方名录中的完整名称" })}
      ${select("province", "省级地区", options.provinces, record.province)}
      ${input("city", record.city, { required: true, placeholder: "例如 厦门市思明区；已有档案请沿用标准地名" })}
      ${select("level", "非遗级别", options.levels, record.level)}
      ${select("category", "饮食分类", categories, record.category)}
      ${select("archiveCategory", "官方名录类别", archiveCategories, archive.category)}
      ${input("distribution", archive.distribution, { placeholder: "例如 福建厦门市思明区鼓浪屿" })}
      <div class="submission-full">${textarea("summary", record.summary, { required: true, rows: 4 })}</div>
    </div></details>

    <details class="panel submission-section" id="sec-video" open><summary>视频播放地址与弹幕播放器 <span class="muted small">选填 · 填入地址即启用弹幕播放器</span></summary>
      <div class="submission-video-box">
        <p class="small muted">填写 MP4、WebM、M3U8、FLV 或 MP3 直链，或直接上传本地视频文件。当「视频播放地址」不为空时，公开非遗档案页将自动启用仿 B 站弹幕播放器播放视频。</p>
        <div class="submission-fields">
          <div class="submission-full">${input("videoUrl", archive.videoUrl ?? "", { placeholder: "https://example.com/demo.mp4 或点击下方上传本地视频" })}</div>
          <div class="submission-full">${input("videoTitle", archive.videoTitle ?? "", { placeholder: "视频展示标题（选填，留空默认使用档案名称）" })}</div>
        </div>
        <div class="submission-video-tools">
          <button class="button" type="button" data-upload-video>${icon("upload", { size: 15 })} 上传视频文件</button>
          <button class="button" type="button" data-preview-video>${icon("play", { size: 15 })} 预览弹幕播放器</button>
          <button class="text-link" type="button" data-clear-video>清空地址</button>
          <input type="file" hidden data-video-file accept="video/mp4,video/webm,video/ogg,video/quicktime,audio/mpeg,audio/wav,.mp4,.webm,.ogg,.mov,.mp3,.m3u8">
          <span class="submission-video-progress" data-video-progress hidden>
            <span data-video-progress-label>正在上传…</span>
            <progress max="100" value="0"></progress>
          </span>
        </div>
        <p class="small form-message" data-video-feedback role="status" style="margin:0"></p>
        <div class="submission-video-preview" data-video-preview hidden></div>
      </div>
    </details>

    <details class="panel submission-section" id="sec-rich" open><summary>图文详述（富文本与 Markdown 编辑器） <span class="muted small">选填 · 支持图片、表格、公式、目录与附件</span></summary>
      <div class="actions" style="margin-bottom:.75rem">
        <span class="small muted">所见即所得排版，支持 Markdown 快捷输入、LaTeX 公式、文档导入（.md/.txt/.docx）、图片裁剪标注和附件上传。</span>
        <button class="button" type="button" data-import-legacy-text style="margin-left:auto">将下方技艺与食俗文字导入此处</button>
      </div>
      <div data-rich-editor-host></div>
    </details>

    <details class="panel submission-section" id="sec-source" open><summary>认定出处与参考资料</summary>
      <p class="small muted">填写能核对项目名称、级别的政府公告或非遗机构名录。可补充传承、工序和文化介绍的出处。</p>
      <div class="submission-fields">
        ${input("sourceTitle", record.sourceTitle, { required: true, placeholder: "例如 福建省第七批省级非遗名录" })}
        ${input("source", record.source, { required: true, type: "url", placeholder: "https://" })}
        ${keys.map(key => input(key, registry[key])).join("")}
      </div>
      <div class="submission-ref-list" data-references>${(archive.references ?? []).map(referenceRow).join("")}</div>
      <button class="button" type="button" data-add-reference>${icon("plus", { size: 15 })} 添加参考资料</button>
    </details>

    <details class="panel submission-section" id="sec-craft"><summary>传承信息、工序与配图 <span class="muted small">选填</span></summary>
      <div class="submission-fields">
        ${textarea("craft", archive.craft)}
        ${textarea("culture", archive.culture)}
        ${textarea("ethnicGroups", (archive.ethnicGroups ?? []).join("\n"), { label: "涉及民族或社群（每行一项）", rows: 2 })}
        ${textarea("modes", (archive.modes ?? []).join("\n"), { label: "传承方式（每行一项）", rows: 2 })}
        ${textarea("ingredients", (record.ingredients ?? []).join("\n"), { label: "档案用料（每行一项）" })}
        ${textarea("techniques", (record.techniques ?? []).join("\n"), { label: "相关技法（每行一项）" })}
        <div class="submission-full">
          <div class="actions" style="justify-content:space-between;margin-bottom:.35rem">
            <strong>详细制作工序</strong>
            <button class="button" type="button" data-add-step>${icon("plus", { size: 15 })} 添加一道工序</button>
          </div>
          <div class="submission-steps-list" data-steps-list>${steps.map((s, idx) => stepRow(s, idx)).join("")}</div>
        </div>
        <div class="submission-full">
          <div class="actions" style="justify-content:space-between;margin-bottom:.35rem">
            <strong>代表性传承人</strong>
            <button class="button" type="button" data-add-person>${icon("plus", { size: 15 })} 添加传承人</button>
          </div>
          <div class="submission-people-list" data-people-list>${people.map(personRow).join("")}</div>
        </div>
        <label>上传封面配图<input type="file" class="input" data-photo-file accept="image/jpeg,image/png,image/webp">
          <span class="small muted">上传自己的照片或获准发布的图片。支持 JPEG、PNG、WebP。</span></label>
        ${input("photoCredit", photoCredit, { placeholder: "添加照片时填写，例如 本人拍摄，摄影：张某" })}
        <div class="submission-full" data-photo-preview></div>
      </div>
    </details>

    <section class="panel submission-section" id="sec-note">${textarea("changeNote", changeNote, { required: true, rows: 2 })}
      <p class="small muted">审核通过后，投稿说明会出现在档案的修订记录中。</p></section>`;
}

function readForm(form, richEditor) {
  const data = new FormData(form);
  const value = key => (data.get(key) ?? "").trim();
  const rich = richEditor ? richEditor.getValue() : { html: "", tocEnabled: false };
  const steps = [...form.querySelectorAll("[data-step-text]")].map(el => el.value.trim()).filter(Boolean);
  const people = [...form.querySelectorAll("[data-person]")].map(row => ({
    name: row.querySelector("[data-person-name]").value.trim(),
    ethnicity: row.querySelector("[data-person-eth]").value.trim(),
    url: row.querySelector("[data-person-url]").value.trim(),
    detail: row.querySelector("[data-person-detail]").value.trim(),
  })).filter(p => p.name || p.ethnicity || p.url || p.detail)
    .map(p => Object.fromEntries(Object.entries(p).filter(([, text]) => text)));

  const archive = {
    category: value("archiveCategory"),
    distribution: value("distribution"),
    craft: value("craft"),
    culture: value("culture"),
    videoUrl: value("videoUrl"),
    videoTitle: value("videoTitle"),
    richContent: rich.html,
    richToc: rich.html && rich.tocEnabled ? true : undefined,
    ethnicGroups: list(value("ethnicGroups")),
    modes: list(value("modes")),
    steps,
    people,
    references: [...form.querySelectorAll("[data-reference]")].map(row => ({
      title: row.querySelector("[data-ref-title]").value.trim(),
      url: row.querySelector("[data-ref-url]").value.trim(),
    })).filter(item => item.title || item.url),
  };
  for (const key of Object.keys(archive)) {
    const val = archive[key];
    if (val === undefined || val === "" || (Array.isArray(val) && !val.length)) delete archive[key];
  }
  return {
    ...Object.fromEntries(["name", "projectTitle", "province", "city", "category", "level", "summary", "sourceTitle", "source"]
      .map(key => [key, value(key)])),
    registry: Object.fromEntries(keys.map(key => [key, value(key)]).filter(([, text]) => text)),
    archive,
    ingredients: list(value("ingredients")),
    techniques: list(value("techniques")),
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
  return {
    ...data, ...data.archive, ...data.registry,
    archiveCategory: data.archive?.category,
    category: data.category,
  };
}

const comparisonLabels = {
  ...Object.fromEntries(Object.entries(fields).map(([key, entry]) => [key, entry[0]])),
  province: "省级地区", level: "非遗级别", category: "饮食分类", ingredients: "档案用料", techniques: "相关技法",
  ethnicGroups: "涉及民族或社群", modes: "传承方式", steps: "详细制作工序", people: "代表性传承人",
  references: "参考资料", richContent: "图文详述", richToc: "自动目录",
};

function asLink(value, label = value) {
  const safe = safeUrl(value);
  if (!safe) return esc(label || "");
  return `<a class="text-link" href="${esc(safe)}" target="_blank" rel="noopener noreferrer">${esc(label)}</a>`;
}

function showValue(key, value) {
  if (key === "richToc") return value ? "开启" : '<span class="muted">关闭</span>';
  if (!value || (Array.isArray(value) && value.length === 0)) return '<span class="muted">未填写</span>';
  if (key === "source" || key === "videoUrl") return asLink(value);
  if (key === "richContent") {
    const plain = String(value).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
    return esc(plain.length > 260 ? `${plain.slice(0, 260)}…` : plain || "（包含富文本媒体内容）");
  }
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
  return {
    ...group(base, proposed, latest),
    archive: group(base.archive ?? {}, proposed.archive ?? {}, latest.archive ?? {}),
    registry: group(base.registry ?? {}, proposed.registry ?? {}, latest.registry ?? {}),
  };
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
      ${admin ? renderModerationInlineBadge(row.moderation) : ""}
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
  let activeCleanup = null;
  const setCleanup = fn => { activeCleanup?.(); activeCleanup = fn; };
  const id = params.get("draft");
  const target = params.get("dish");
  const create = params.has("new");
  if (!user) {
    layout(main, "贡献非遗档案", "登录后可以创建档案、提议修改、上传多媒体文件并查看投稿进度。",
      `<a class="button primary" href="${esc(loginLink())}">登录后投稿</a>`);
    return () => {};
  }
  if (id || target || create) {
    const root = layout(main, id ? "档案投稿编辑器" : target ? "编辑非遗档案" : "新建非遗档案",
      "支持知乎风格富文本排版、文件上传与视频弹幕播放器配置，内容经管理员审核后发布。",
      '<div data-submission-work role="status">正在加载…</div>');
    openEditor(root, id, target, setCleanup);
    return () => { activeCleanup?.(); activeCleanup = null; };
  }
  const root = layout(main, "我的档案投稿", "继续编辑草稿，或查看每份稿件的审核结果。",
    `<div class="actions submission-top"><a href="#contribute?new=1" class="button primary">新建非遗档案</a>
      <a href="#atlas" class="button">去图谱查找已有档案</a></div>
    <section class="panel submission-section" data-submission-list aria-live="polite">正在加载…</section>`);
  personalList(root);
  return () => { activeCleanup?.(); activeCleanup = null; };
}

async function openEditor(root, id, target, setCleanup) {
  const work = root.querySelector("[data-submission-work]");
  try {
    const [options, loaded] = await Promise.all([
      api(`${endpoint}/options`),
      id ? api(`${endpoint}/${encodeURIComponent(id)}`) : target ? api(`/api/archive-edit/${encodeURIComponent(target)}`) : null,
    ]);
    if (!root.isConnected) return;
    const record = id ? loaded : {
      id: uuid(), target, version: 0, data: loaded?.data ?? {},
      baseData: loaded?.data ?? {}, baseRevision: loaded?.revision ?? "", current: loaded, status: "draft",
    };
    work.removeAttribute("role");
    work.innerHTML = `<div class="actions submission-top"><a class="text-link" href="#contribute">返回我的投稿</a>
      ${record.target ? `<a class="text-link" href="#dish/${esc(record.target)}">查看公开档案</a>` : ""}
      ${status(record.status)}</div>
      ${record.reviewNote ? `<p class="submission-notice">审核意见 · ${esc(record.reviewNote)}</p>` : ""}
      <p class="form-message" role="status" data-submission-message></p>
      <div data-submission-content></div>`;
    if (["draft", "returned"].includes(record.status)) {
      setCleanup(mountForm(work, record, options, setCleanup));
    } else {
      setCleanup(mountReadOnly(work, record, setCleanup));
    }
  } catch (error) {
    if (root.isConnected) work.innerHTML = `<p>${esc(error.message)}</p><a href="#contribute" class="text-link">返回我的投稿</a>`;
  }
}

function mountReadOnly(work, record, setCleanup) {
  const content = work.querySelector("[data-submission-content]");
  const message = work.querySelector("[data-submission-message]");
  content.before(message);
  let unmountPreview = null;
  const archive = record.data?.archive ?? {};
  content.innerHTML = `<section class="panel submission-section"><h2>${esc(record.name)}</h2>
    <p class="muted">${esc(record.changeNote)}</p>${diff(record.baseData, record.data, !record.target)}
    ${archive.videoUrl ? '<div class="submission-video-preview" data-ro-video style="margin-block:1rem"></div>' : ""}
    ${archive.richContent ? '<div class="submission-rich-preview" data-ro-rich></div>' : ""}
    ${record.hasPhoto ? `<figure class="submission-photo"><img src="${photoLink(record.id)}" alt="投稿配图"><figcaption>${esc(record.photoCredit)}</figcaption></figure>` : ""}
    <div class="actions">
      ${record.status === "pending" ? '<button class="button" type="button" data-withdraw>撤回到草稿</button>' : ""}
      ${record.publishedId ? `<a class="button primary" href="#dish/${esc(record.publishedId)}">查看已发布档案</a>` : ""}
    </div></section>`;
  if (archive.richContent) {
    enhanceRichArticle(content.querySelector("[data-ro-rich]"), archive.richContent, { showToc: Boolean(archive.richToc) });
  }
  if (archive.videoUrl) {
    unmountPreview = mountDanmakuPlayer(content.querySelector("[data-ro-video]"), {
      poolId: record.target || record.id,
      videoUrl: archive.videoUrl,
      title: archive.videoTitle || record.name,
      previewOnly: true,
    });
  }
  content.querySelector("[data-withdraw]")?.addEventListener("click", async event => {
    const button = event.currentTarget;
    button.disabled = true;
    try {
      await api(`${endpoint}/${record.id}`, { action: "withdraw", version: record.version });
      if (work.isConnected) openEditor(work.closest(".submission-page"), record.id, null, setCleanup);
    } catch (error) {
      message.textContent = error.message;
      button.disabled = false;
    }
  });
  return () => { unmountPreview?.(); };
}

function mountForm(work, record, options, setCleanup) {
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
  let richEditor = null;
  let previewPlayerCleanup = null;

  function reindexSteps() {
    editor.querySelectorAll("[data-step-row]").forEach((row, i) => {
      const badge = row.querySelector("[data-step-idx]");
      if (badge) badge.textContent = String(i + 1);
    });
  }

  function closeVideoPreview() {
    previewPlayerCleanup?.();
    previewPlayerCleanup = null;
    const box = editor.querySelector("[data-video-preview]");
    if (box) { box.innerHTML = ""; box.hidden = true; }
  }

  function draw(values, notes = record) {
    richEditor?.destroy();
    closeVideoPreview();
    editor.innerHTML = formMarkup(values, options, notes);
    drawPhoto();
    const richHost = editor.querySelector("[data-rich-editor-host]");
    richEditor = mountRichEditor(richHost, {
      initialHtml: values.archive?.richContent ?? "",
      initialToc: Boolean(values.archive?.richToc),
      onVideoPicked(url, title) {
        const urlInput = form.elements.videoUrl;
        const titleInput = form.elements.videoTitle;
        if (urlInput) urlInput.value = url;
        if (titleInput && title && !titleInput.value.trim()) titleInput.value = title;
      },
    });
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
    if (event.currentTarget.open) form.querySelector("[data-diff]").innerHTML = diff(record.baseData, readForm(form, richEditor), !record.target);
  });

  editor.addEventListener("change", async event => {
    if (event.target.matches("[data-photo-file]") && event.target.files[0]) {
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
      return;
    }
    if (event.target.matches("[data-video-file]") && event.target.files[0]) {
      const file = event.target.files[0];
      event.target.value = "";
      const progWrap = editor.querySelector("[data-video-progress]");
      const progLabel = editor.querySelector("[data-video-progress-label]");
      const progBar = progWrap.querySelector("progress");
      const vidFeedback = editor.querySelector("[data-video-feedback]");
      progWrap.hidden = false;
      progLabel.textContent = `正在上传视频：${file.name} (${formatBytes(file.size)})`;
      progBar.value = 1;
      if (vidFeedback) vidFeedback.textContent = "";
      encoding = true;
      try {
        const saved = await uploadFile(file, {
          scope: "video",
          onProgress: (pct, info) => {
            progBar.value = pct;
            progLabel.textContent = info?.text || `上传中 ${pct}%`;
          },
        });
        if (!form.isConnected) return;
        form.elements.videoUrl.value = saved.url;
        if (!form.elements.videoTitle.value.trim()) {
          form.elements.videoTitle.value = saved.filename.replace(/\.[^.]+$/, "");
        }
        const okText = `已上传：${saved.filename} (${formatBytes(saved.size)})，已自动填入视频播放地址。`;
        if (vidFeedback) vidFeedback.textContent = okText;
        toast(okText);
      } catch (error) {
        if (vidFeedback) vidFeedback.textContent = `视频上传失败：${error.message}`;
        message.textContent = error.message;
        toast(`上传失败：${error.message}`);
      } finally {
        encoding = false;
        progWrap.hidden = true;
      }
    }
  });

  form.addEventListener("click", async event => {
    const button = event.target.closest("button");
    if (!button || busy) return;
    if (button.dataset.jumpSec) {
      const sec = editor.querySelector(`#${CSS.escape(button.dataset.jumpSec)}`);
      if (sec) {
        if (sec.tagName === "DETAILS") sec.open = true;
        sec.scrollIntoView({ behavior: "smooth", block: "start" });
      }
      return;
    }
    if (button.matches("[data-upload-video]")) {
      editor.querySelector("[data-video-file]").click();
    } else if (button.matches("[data-clear-video]")) {
      form.elements.videoUrl.value = "";
      form.elements.videoTitle.value = "";
      closeVideoPreview();
    } else if (button.matches("[data-preview-video]")) {
      const box = editor.querySelector("[data-video-preview]");
      const url = safeUrl(form.elements.videoUrl.value);
      if (!url) {
        toast("请先填入有效的视频播放地址或上传视频");
        form.elements.videoUrl.focus();
        return;
      }
      if (!box.hidden && previewPlayerCleanup) {
        closeVideoPreview();
        return;
      }
      closeVideoPreview();
      box.hidden = false;
      previewPlayerCleanup = mountDanmakuPlayer(box, {
        poolId: record.target || record.id,
        videoUrl: url,
        title: form.elements.videoTitle.value.trim() || form.elements.name.value.trim() || "视频预览",
        previewOnly: true,
      });
    } else if (button.matches("[data-import-legacy-text]")) {
      const craft = form.elements.craft?.value?.trim();
      const culture = form.elements.culture?.value?.trim();
      const parts = [];
      if (craft) parts.push(`## 传承与制作技艺\n\n${craft}`);
      if (culture) parts.push(`## 食俗与文化\n\n${culture}`);
      if (!parts.length) { toast("下方「传承与制作技艺」和「食俗与文化」目前为空"); return; }
      richEditor?.insertMarkdown(parts.join("\n\n"));
      toast("已将纯文本技艺与食俗导入富文本编辑器");
    } else if (button.matches("[data-add-reference]")) {
      const refs = editor.querySelector("[data-references]");
      if (refs.children.length >= 12) { toast("最多可添加 12 条参考资料"); return; }
      refs.insertAdjacentHTML("beforeend", referenceRow());
      refs.lastElementChild.querySelector("input").focus();
    } else if (button.matches("[data-remove-reference]")) {
      button.closest("[data-reference]").remove();
      editor.querySelector("[data-add-reference]").focus();
    } else if (button.matches("[data-add-person]")) {
      const box = editor.querySelector("[data-people-list]");
      if (box.children.length >= 40) { toast("最多可添加 40 位传承人"); return; }
      box.insertAdjacentHTML("beforeend", personRow());
      box.lastElementChild.querySelector("input").focus();
    } else if (button.matches("[data-remove-person]")) {
      button.closest("[data-person]").remove();
    } else if (button.matches("[data-add-step]")) {
      const box = editor.querySelector("[data-steps-list]");
      if (box.children.length >= 24) { toast("最多可添加 24 道制作工序"); return; }
      box.insertAdjacentHTML("beforeend", stepRow("", box.children.length));
      box.lastElementChild.querySelector("textarea").focus();
    } else if (button.matches("[data-remove-step]")) {
      button.closest("[data-step-row]").remove();
      reindexSteps();
    } else if (button.matches("[data-step-up]")) {
      const row = button.closest("[data-step-row]");
      if (row.previousElementSibling) { row.previousElementSibling.before(row); reindexSteps(); }
    } else if (button.matches("[data-step-down]")) {
      const row = button.closest("[data-step-row]");
      if (row.nextElementSibling) { row.nextElementSibling.after(row); reindexSteps(); }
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
        const merged = mergeLatest(record.baseData, readForm(form, richEditor), current.data);
        Object.assign(record, { current, baseData: current.data, baseRevision: current.revision, stale: false });
        draw(merged, notes);
        drawWarnings();
        const preview = form.querySelector("[data-preview]");
        preview.open = true;
        form.querySelector("[data-diff]").innerHTML = diff(record.baseData, readForm(form, richEditor), !record.target);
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
    const body = {
      action, target: record.target, baseRevision: record.baseRevision, version: record.version,
      data: readForm(form, richEditor), changeNote: values.get("changeNote"), photoCredit: values.get("photoCredit"),
    };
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
        richEditor?.destroy();
        closeVideoPreview();
        setCleanup(mountReadOnly(work, record, setCleanup));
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

  return () => {
    richEditor?.destroy();
    closeVideoPreview();
  };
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
  let unmountPreview = null;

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
  if (!selected) { load(1); return () => {}; }
  (async () => {
    try {
      const row = await api(`${adminEndpoint}/${encodeURIComponent(selected)}`);
      if (!results.isConnected) return;
      const archive = row.data?.archive ?? {};
      const renderAiAuditCard = mod => {
        if (!mod) {
          return `<div class="ops-mod-card" data-sub-ai-box>
            <div class="ops-mod-card-head"><strong>AI 违禁信息预审</strong>
              <button type="button" class="button" data-sub-ai-scan>立即 AI 检测</button></div>
            <p class="small muted" style="margin:0">尚未生成 AI 审核报告，可点击按钮对本稿件全文（含富文本详述与投稿说明）进行违禁检测。</p>
          </div>`;
        }
        const riskText = mod.riskLevel === "high" ? "高风险违禁" : (mod.riskLevel === "suspect" ? "疑似违禁风险" : "安全通过");
        const cats = (mod.categories || []).map(c => `<span class="ops-risk-cat">${esc(c)}</span>`).join("");
        const hlBox = (mod.highlights || []).length
          ? `<div class="ops-mod-excerpt" style="max-height:11rem;overflow:auto">${highlightFlaggedText(mod.content || "", mod.highlights)}</div>`
          : "";
        return `<div class="ops-mod-card is-${esc(mod.riskLevel)}" data-sub-ai-box>
          <div class="ops-mod-card-head">
            <div class="ops-mod-badges">
              <span class="ops-risk-pill is-${esc(mod.riskLevel)}">${riskText}</span>
              ${cats}
              <span class="small muted">AI 违禁审核结果</span>
            </div>
            <div class="actions">
              ${mod.riskLevel !== "safe" && row.status === "pending" ? '<button type="button" class="button" data-fill-ai-note>填入退回理由</button>' : ""}
              <button type="button" class="button" data-sub-ai-scan>重新 AI 检测</button>
            </div>
          </div>
          <p class="small" style="margin:0"><strong>审核提示：</strong>${esc(mod.reason || "未检出明显违禁内容")}</p>
          ${hlBox}
        </div>`;
      };
      results.innerHTML = `<article class="submission-review">
        <h2>${esc(row.name || "未命名档案")}</h2><p class="muted small">${esc(row.author)} · ${shownDate(row.updatedAt)} · ${row.target ? "编辑档案" : "新建档案"}</p>
        <div data-sub-ai-slot>${renderAiAuditCard(row.moderation)}</div>
        <p>${esc(row.changeNote)}</p>
        <p class="small">认定出处 · ${asLink(row.data.source, row.data.sourceTitle)}</p>${status(row.status)}
        ${row.stale && row.status === "pending" ? '<p class="submission-notice">公开档案已更新。请退回稿件，提醒投稿人同步后重新提交。</p>' : ""}
        ${row.target ? `<p><a class="text-link" href="#dish/${esc(row.target)}">查看当前公开档案</a></p>` : ""}
        ${diff(row.baseData, row.data, !row.target)}
        ${archive.videoUrl ? '<div class="submission-video-preview" data-mod-video style="margin-block:1rem"></div>' : ""}
        ${archive.richContent ? '<div class="submission-rich-preview" data-mod-rich></div>' : ""}
        ${row.hasPhoto ? `<figure class="submission-photo"><img src="${photoLink(row.id)}" alt="投稿配图"><figcaption>${esc(row.photoCredit)}</figcaption></figure>` : ""}
        ${row.reviewNote ? `<p class="submission-notice">审核意见 · ${esc(row.reviewNote)}</p>` : ""}
        ${row.publishedId ? `<a class="button" href="#dish/${esc(row.publishedId)}">查看发布结果</a>` : ""}
        ${row.status === "pending" ? `<form class="submission-form">
          <label>审核意见（退回时必填）<textarea class="input" name="note" rows="3" maxlength="500"></textarea></label>
          <p class="form-message" role="status"></p>
          <div class="actions"><button class="button primary" type="submit" value="approve" ${row.stale ? "disabled" : ""}>通过并发布</button>
            <button class="button" type="submit" value="return">退回修改</button></div></form>` : ""}
      </article>`;
      if (archive.richContent) {
        enhanceRichArticle(results.querySelector("[data-mod-rich]"), archive.richContent, { showToc: Boolean(archive.richToc) });
      }
      if (archive.videoUrl) {
        unmountPreview = mountDanmakuPlayer(results.querySelector("[data-mod-video]"), {
          poolId: row.target || row.id,
          videoUrl: archive.videoUrl,
          title: archive.videoTitle || row.name,
          previewOnly: true,
        });
      }
      const form = results.querySelector("form");
      const aiSlot = results.querySelector("[data-sub-ai-slot]");
      let currentMod = row.moderation || null;
      aiSlot?.addEventListener("click", async e => {
        if (e.target.closest("[data-fill-ai-note]") && form && currentMod) {
          form.elements.note.value = `经 AI 违禁检测与管理员复核，稿件存在以下问题请修改：${currentMod.reason || "包含违禁信息"}`;
          form.elements.note.focus();
          return;
        }
        const scanBtn = e.target.closest("[data-sub-ai-scan]");
        if (!scanBtn) return;
        scanBtn.disabled = true;
        scanBtn.textContent = "检测中…";
        try {
          const res = await api("/api/admin/moderation/scan", { targetType: "submission", targetId: row.id }, { timeout: 30000 });
          if (!aiSlot.isConnected) return;
          currentMod = res.item || null;
          aiSlot.innerHTML = renderAiAuditCard(currentMod);
          toast(currentMod?.riskLevel === "safe" ? "AI 检测通过，未发现违禁内容" : "AI 检测完成，请留意高亮风险片段");
        } catch (err) {
          toast(err.message);
          scanBtn.disabled = false;
          scanBtn.textContent = "重新 AI 检测";
        }
      });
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
  return () => { unmountPreview?.(); };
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
