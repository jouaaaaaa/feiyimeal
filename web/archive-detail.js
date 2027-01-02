import { esc } from "./common.js";
import { icon } from "./icons.js";
import { dishIllustration, dishImageCaption } from "./dish-images.js";

const sections = [
  ["archive-video", "非遗视频"],
  ["archive-article", "图文详述"],
  ["archive-overview", "项目概况"],
  ["archive-transmission", "传承信息"],
  ["archive-materials", "相关资料"],
];
const verificationLabels = {
  "清单": "特别行政区非遗清单有载",
  "公告": "已核对认定公告",
  "名录": "已核对官方名录",
  "报道": "公开报道确认入选",
  "投稿": "档案投稿已审核",
};

const text = value => esc(value).replace(/\r?\n/g, "<br>");
const block = (heading, value) => value ? `<div><h3>${heading}</h3><p>${text(value)}</p></div>` : "";

function reference(title, address) {
  try {
    const url = new URL(address);
    if (["http:", "https:"].includes(url.protocol) && !url.username && !url.password) {
      return `<a class="text-link" href="${esc(url.href)}" target="_blank" rel="noopener noreferrer">${esc(title)} ↗</a>`;
    }
  } catch {
    // An older record can include a name without a linked public profile.
  }
  return esc(title);
}

// Resolve both directions against the visible catalog, including dishes cited by two projects.
export function projectLinks(item, byId) {
  const parents = item.related ? (item.projectDishes ?? []).map(id => byId.get(id)).filter(Boolean) : [];
  const examples = [...byId.values()].filter(other => {
    if (!other.related || other.id === item.id) return false;
    if (!item.related) return other.projectDishes?.includes(item.id);
    return item.source && item.registry?.title && other.source === item.source &&
      other.registry?.title === item.registry.title;
  });
  if (!parents.length && !examples.length) return "";
  const group = (label, dishes) => dishes.length ? `<nav aria-label="${label}">
    <h3>${label}</h3><div class="project-foods">${dishes.map(dish =>
      `<a href="#dish/${esc(dish.id)}">${dishIllustration(dish)}<span>${esc(dish.name)}</span>
       ${icon("chevronRight", {size: 14})}</a>`).join("")}</div></nav>` : "";
  return `<section class="panel detail-note dish-projects">
    ${group("关联技艺", parents)}
    ${group(item.related ? "同一项目下的其他美食" : "这项技艺有哪些代表美食", examples)}
    <p class="small muted">名录或清单收录的是技艺，代表美食用于说明具体做法。</p>
  </section>`;
}

function overview(item, archive, level) {
  const registry = item.registry;
  const titleIsProject = registry?.id || item.verified === "公告" || item.related;
  const fields = [
    [item.related ? "关联项目" : "项目名称", registry?.title ?? (titleIsProject ? item.title : item.name)],
    [item.verified === "清单" ? "清单类别" : "名录类别", archive.category],
    ["饮食分类", item.category],
    ["非遗级别", level],
    [archive.distribution ? "分布区域" : "收录地点", archive.distribution ?? [...new Set([item.province, item.city])].join(" · ")],
    ["涉及民族或社群", archive.ethnicGroups?.join("、")],
    ["项目编号", registry?.code],
    [item.verified === "清单" ? "清单序号" : "名录序号", registry?.number],
    ["公布批次", registry?.batch],
    ["申报地区或单位", registry?.applicant],
    ["保护单位", registry?.protectionUnit],
    ["核实状态", verificationLabels[item.verified] ?? item.verified],
  ].filter(([, value]) => value);
  return `<dl class="archive-facts">${fields.map(([label, value]) =>
    `<div><dt>${label}</dt><dd>${text(value)}</dd></div>`).join("")}</dl>
    ${item.verified === "待核实" ? '<p class="muted small">此条来自地方汇总资料，正式认定信息待核对。</p>' : ""}`;
}

function transmission(item, archive, story) {
  const modes = archive.modes ?? [];
  const people = archive.people ?? [];
  const craft = archive.craft || story?.craft;
  const technique = item.techniques.filter(stage => stage !== "制作");
  const hasDetails = modes.length || craft || item.ingredients.length || technique.length || people.length;
  if (!hasDetails) return "";
  return `<div class="archive-text">
    ${modes.length ? block("传承类型", modes.join("、")) : ""}
    ${block(archive.category === "民俗" ? "习俗与活动" : "基本内容", craft)}
    ${block("档案用料", item.ingredients.join("、"))}
    ${block("相关技法", technique.join("、"))}
    ${people.length ? `<div><h3>代表性传承人</h3>
      <ul class="archive-people">${people.map(person => `<li>
        <strong>${reference(person.name, person.url)}</strong>
        ${person.ethnicity ? `<span class="tag">${esc(person.ethnicity)}</span>` : ""}
        ${person.detail ? `<p>${text(person.detail)}</p>` : ""}
      </li>`).join("")}</ul></div>` : ""}
  </div>`;
}

function materials(item, archive, story, recipes) {
  const steps = archive.steps ?? [];
  const caption = dishImageCaption(item);
  const sourceTitle = item.sourceTitle || (item.verified === "待核实" ? "广西非遗保护中心 · 名录查询入口" : item.title);
  const sources = [{ title: sourceTitle, url: item.source }, ...(archive.references ?? [])];
  return `<div class="archive-text">
    ${block("文化轶事与地方饮食", archive.culture || story?.culture)}
    ${block("品尝方式", story?.tasting)}
    ${steps.length ? `<div><h3>${archive.category === "民俗" ? "活动与制作过程" : "制作工序"}</h3>
      <ol class="archive-steps">${steps.map(step => `<li>${text(step)}</li>`).join("")}</ol></div>` : ""}
    ${recipes.length ? `<div><h3>参考菜谱与工坊</h3><ul class="dish-related">
      ${recipes.map(({ id, name, recipe, summary }) => `<li>
        <div><h4>${esc(name)}</h4><p>${esc(summary)}</p>
          ${recipe.lesson?.kind === "recipe" ? `<details class="archive-recipe"><summary>展开参考做法</summary>
            <ol>${recipe.lesson.steps.map(step => `<li>${esc(step.action)}${step.time ? ` <small>${esc(step.time)}</small>` : ""}</li>`).join("")}</ol>
            ${recipe.reference?.title ? `<p class="small muted">${reference(recipe.reference.title, recipe.reference.url)}</p>` : ""}
          </details>` : ""}
        </div>
        <a class="text-link" href="#cook/${esc(id)}">进入工坊 ${icon("chevronRight", { size: 14 })}</a>
      </li>`).join("")}</ul></div>` : ""}
    <div><h3>图片与出处</h3>
      ${caption ? `<p><button class="text-link" type="button" data-dish-image="${esc(item.id)}" aria-haspopup="dialog">
        ${icon("expand", { size: 14 })} 放大查看配图</button></p>` : ""}
      <ul class="archive-sources">${sources.map(source => `<li>${reference(source.title, source.url)}</li>`).join("")}</ul>
    </div>
  </div>`;
}

export function archiveSections(item, story, level, recipes) {
  const archive = item.archive ?? {};
  const videoBody = archive.videoUrl ? `<div data-danmaku-player-slot></div>` : "";
  const articleBody = archive.richContent || archive.hasArticle
    ? '<div data-rich-article><p class="small muted" role="status">正在加载图文详述…</p></div>' : "";
  const content = [videoBody, articleBody, overview(item, archive, level), transmission(item, archive, story), materials(item, archive, story, recipes)];
  const available = sections.map(([id, title], index) => [id, title, content[index]]).filter(([, , body]) => body);
  return `<nav class="archive-jumps" aria-label="档案目录">${available.map(([id, title]) =>
    `<button type="button" class="text-link" data-archive-jump="${id}" aria-controls="${id}">${title} ${icon("chevronRight", { size: 13 })}</button>`).join("")}</nav>
    ${available.map(([id, title, body]) => id === "archive-video"
      ? `<section class="ay-card archive-section" id="${id}" aria-labelledby="${id}-title">
          <header class="ay-card-head">
            <h2 id="${id}-title" tabindex="-1">${icon("video", { size: 19 })} ${esc(archive.videoTitle || `${item.name} · 非遗影像`)}</h2>
            <span class="ay-card-badge">弹幕播放器 · 支持 MP4 / M3U8 / FLV</span>
          </header>
          ${body}
        </section>`
      : `<section class="panel detail-note archive-section" id="${id}" aria-labelledby="${id}-title">
          <h2 id="${id}-title" tabindex="-1">${title}</h2>${body}
        </section>`).join("")}`;
}
