import { esc, stored, store } from "./common.js";
import { icon } from "./icons.js";
import { areaCodes } from "./coverage.js";
import { dishIllustration } from "./dish-images.js";
import { chinaToday, dayLabel, festivalEntries, period, schedule, entryTile, mealLabel } from "./festivals.js";

const features = {
  彝族火把节: {
    scene: 0, title: "一束松明，照亮三地的夏夜",
    lead: "同在农历六月廿四，凉山、楚雄与赫章的村寨都要迎火。在赫章，这个日子还有自己的名字“朵扔吉”。",
    watch: "先看白天的集市和竞技，再看天黑后松明扎成的火把。田间移动的小火把与村寨里的大火把，讲的是人们对庄稼和家园的牵挂。",
    visit: "三地相隔较远，选一地作为落脚点。先查当地公开场次和夜间交通管制，沿观众通道走，不跟随队伍进入农田，不自行点火。",
  },
  傣族泼水节: {
    scene: 1, title: "一碗清水里的新年祝福",
    lead: "在西双版纳，新年叫作“比迈”。同一个泼水节，西双版纳的记录从傣历讲起，德宏的记录则以清明为参照。",
    watch: "在西双版纳，听章哈演唱、看孔雀舞、赶摆和龙舟，能拼出新年的不同侧面。到了德宏，还可以从丢包和歌舞读懂青年人的节日往来。",
    visit: "先核对所在市县的泼水区域和时段。入寺与看仪式时收好水具，尊重不愿被泼水的人，拍摄前先征得同意。",
  },
  苗族姊妹节: {
    scene: 2, title: "台江春日，一份姊妹饭的心意",
    lead: "清水江边，姑娘们把心意放进一份姊妹饭里。老屯、施洞一带的春日相聚，也给邻寨的年轻人留下相识的机会。",
    watch: "从送饭的礼俗读起，再看盛装、歌舞和田间捉鱼虾。食物在这里既是待客的礼物，也能传递不便说出口的情意。",
    visit: "老屯和施洞是了解节俗的地名线索。先询问当地公开活动在哪个寨子举行，进田、入户或拍摄人物前都先征询主人。",
  },
  端午节: {
    scene: 3, title: "从江上竞渡到家中的粽叶",
    lead: "端午在不同水域有不同的节奏。秭归有三次端午，大澳渔民划龙舟游涌，鄂州泽林的龙舟却能走上街巷。",
    watch: "看船之前，不妨先找扎舟、请舟与送舟的日子。黄石西塞神舟会的巡游在五月中旬，和许多地方初五的竞渡错开。",
    visit: "选定一条江或一座城再查赛程。江面活动可能因水情调整，留在指定观众区，别把传统正日当成竞渡开赛时间。",
  },
  那达慕: {
    scene: 4, title: "去草原，看一场人与马的默契",
    lead: "那达慕是蒙古族群众相聚的盛会。锡林郭勒、海西、和静都有自己的名录记录。草场、季节和轮办方式不同，相聚的日子也会改变。",
    watch: "除了赛马，也可以从搏克和射箭认识草原上的竞技传统。看马时留意赛制对速度与步态的不同要求，再看骑手怎样配合。",
    visit: "先确认本届承办的旗县和草场。赛道与牧场有各自边界，听从现场引导，不横穿赛道，不驶入牧草地。",
  },
  元宵节: {
    scene: 5, title: "灯阵里走一程，街巷里过个年",
    lead: "同是正月看灯，密云人走九曲黄河阵，柳林街头搭起小楼阁，晋江东石的灯又把两岸乡亲连在一起。",
    watch: "在花灯亮起以前，先看竹篾、木作和纸扎怎样搭起灯身。认一认板凳串成的长龙，再比较两地灯阵各自的走法。",
    visit: "选一处灯会，留意点灯、游灯、谢灯的区别。出发前查预约与散场接驳，观看队伍时给持灯人留出行进空间。",
  },
};

const favoritesKey = "xunwei.festival-plans";
const sortNames = values => [...new Set(values)].sort((a, b) => a.localeCompare(b, "zh-CN"));
const options = values => values.map(name => `<option>${esc(name)}</option>`).join("");
const locationOf = row => row.event.province ?? row.dish.province;
const labelOf = row => row.event.project ?? row.dish.name;
const groupsOf = row => row.event.communities ?? [];
const official = event => "https://www.ihchina.cn/project_details/" + encodeURIComponent(event.id) + ".html";
const notice = "日期依据传统节期换算。出发前请向当地文旅部门或主办方确认当年会期、开放范围和交通安排。";

function savedTopics() {
  const names = stored(favoritesKey, []);
  return new Set(Array.isArray(names) ? names : []);
}

function yearOf(entries, params) {
  const years = sortNames(entries.flatMap(row => row.event.dates.map(date => date.slice(0, 4))));
  const current = chinaToday().slice(0, 4);
  return { years, year: [params.get("year"), current].find(y => years.includes(y)) || years.at(-1) || current };
}

export function topicGroups(entries, {province, community, kind, q = ""} = {}) {
  const tokens = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const groups = new Map();
  for (const row of entries) {
    const {event} = row;
    if (kind === "custom" && !row.custom) continue;
    if ((province && province !== locationOf(row)) || (community && !groupsOf(row).includes(community))) continue;
    const words = [event.festival, event.place, event.story, event.note, mealLabel(event), event.category, labelOf(row),
      ...(event.foodAliases ?? []), ...groupsOf(row), period(event)].join(" ").toLowerCase();
    if (!tokens.every(token => words.includes(token))) continue;
    if (!groups.has(event.festival)) groups.set(event.festival, []);
    groups.get(event.festival).push(row);
  }
  return groups;
}

function artwork(name, rows) {
  const feature = features[name];
  if (feature) {
    const index = feature.scene;
    return `<span class="topic-scene" role="img" aria-label="${esc(name)} AI 生成情景示意图"
      style="background-position:${index % 2 * 100}% ${Math.floor(index / 2) * 50}%"></span>`;
  }
  const local = rows.find(row => !row.dish && !row.custom);
  if (!local) return dishIllustration(rows[0].dish ?? rows[0].custom);
  const motif = local.event.motif;
  return `<span class="season-motif" aria-hidden="true" style="background-position:${motif % 4 * 100 / 3}% ${Math.floor(motif / 4) * 100 / 3}%"></span>`;
}

function towns(rows) {
  const provinces = sortNames(rows.map(locationOf));
  return provinces.length > 3 ? provinces.slice(0, 2).join("、") + "等 " + provinces.length + " 地" :
    provinces.length === 1 && rows.length === 1 ? rows[0].event.place : provinces.join(" · ");
}

function foodPreview(rows) {
  const meals = rows.filter(row => row.event.food);
  if (!meals.length) return "";
  const kinds = new Set(meals.map(({event}) => event.foodKind || "节日食物"));
  const label = kinds.size === 1 ? [...kinds][0] : "各地食俗";
  const tastes = [...new Set(meals.flatMap(({event}) => event.food.split("、")))];
  return label + " · " + tastes.slice(0, 3).join("、") + (tastes.length > 3 ? " 等" : "");
}

export function mountTopics(main, catalog, params) {
  const entries = festivalEntries(catalog.dishes, catalog.traditions, catalog.customs);
  const {year} = yearOf(entries, params);
  const communities = sortNames(entries.flatMap(groupsOf));
  const saved = savedTopics();
  let onlySaved = params.get("saved") === "1";
  main.innerHTML = `<section class="wrap topic-page">
    <a class="text-link" href="#festivals?year=${year}">${icon("calendar", {size:16})} 节令食历</a>
    <div class="topic-mast"><div><h1>节日专题</h1>
      <p>从一个节日出发，读懂一方水土的歌舞、手艺与餐桌。</p></div>
      <button type="button" class="topic-action" data-plans>${icon("heart", {size:16})} 想去的节日</button></div>
    <form class="topic-form season-filters" aria-label="筛选节日专题">
      <label>搜索<input type="search" name="q" maxlength="80" placeholder="节日、城市、习俗或食物"></label>
      <label>地区<select name="province"><option value="">全部地区</option>${options(sortNames(entries.map(locationOf)))}</select></label>
      <label>民族<select name="community"><option value="">全部民族</option>${options(communities)}</select></label>
      <label>内容<select name="kind"><option value="">全部专题</option><option value="custom">饮食习俗</option></select></label>
      <button class="text-link" type="reset">重置</button>
    </form>
    <p class="topic-stats" role="status"></p>
    <div data-directory></div>
  </section>`;
  const form = main.querySelector(".topic-form");
  const directory = main.querySelector("[data-directory]");
  const button = main.querySelector("[data-plans]");
  const fields = form.querySelectorAll("[name]");
  for (const field of fields) field.value = params.get(field.name) || "";
  let shown = 18;

  function show(update = false) {
    const filters = Object.fromEntries(new FormData(form));
    const groups = topicGroups(entries, filters);
    const names = [...groups.keys()].filter(name => !onlySaved || saved.has(name));
    const featured = Object.keys(features).filter(name => names.includes(name));
    const rest = sortNames(names.filter(name => !features[name]));
    const card = name => {
      const rows = groups.get(name);
      const feature = features[name];
      const tastes = foodPreview(rows);
      const query = new URLSearchParams({festival:name, year});
      if (filters.province) query.set("province", filters.province);
      if (filters.kind) query.set("kind", filters.kind);
      if (rows.length === 1 && rows[0].custom) query.set("custom", rows[0].custom.id);
      return `<a class="topic-card" href="#festival?${esc(query)}">
        ${artwork(name, rows)}
        <div><small>${esc(towns(rows))}</small><h3>${esc(name)} ${icon("arrowUpRight", {size:15})}</h3>
        ${feature ? `<p>${feature.title}</p>` : ""}
        ${tastes ? `<p class="topic-flavors">${esc(tastes)}</p>` : ""}</div>
      </a>`;
    };
    button.setAttribute("aria-pressed", String(onlySaved));
    main.querySelector(".topic-stats").textContent = (onlySaved ? "本机收藏" : "共") + " " + names.length + " 个专题 · 按资料记载的民族和流传地筛选";
    directory.innerHTML = (featured.length ? `<div class="topic-featured">${featured.map(card).join("")}</div>` : "") +
      (rest.length ? `<h2>${featured.length ? "更多节日与习俗" : "节日与习俗"}</h2>
        <div class="topic-list">${rest.slice(0, shown).map(card).join("")}</div>` : "") +
      (rest.length > shown ? `<button class="topic-action topic-more" type="button">再看 ${Math.min(18,rest.length - shown)} 个专题</button>` : "") +
      (names.length ? "" : `<p>${onlySaved ? "这组条件下还没有想去的节日。打开专题，点「想去」就能保存在本机。" : "没有找到匹配的节日，试试其他地名或清除筛选。"}</p>`);
    if (update) {
      const query = new URLSearchParams({year});
      for (const field of fields) if (field.value) query.set(field.name, field.value);
      if (onlySaved) query.set("saved", "1");
      history.replaceState(history.state, "", "#topics?" + query);
    }
  }
  function refresh() { shown = 18; show(true); }
  form.onsubmit = event => event.preventDefault();
  form.oninput = refresh;
  form.onreset = event => {
    event.preventDefault();
    for (const field of fields) field.value = "";
    onlySaved = false;
    refresh();
  };
  button.onclick = () => { onlySaved = !onlySaved; refresh(); };
  directory.onclick = event => {
    if (!event.target.closest(".topic-more")) return;
    shown += 18;
    show();
    directory.querySelectorAll(".topic-list a")[shown - 18]?.focus();
  };
  show();
}

function guidance(name, rows) {
  if (features[name]) return features[name].visit;
  const text = [name, ...rows.map(labelOf)].join(" ");
  if (/祭|信俗|信仰|庙会|诞|封山|敬老/.test(text)) return "先了解哪些环节对外开放。祠庙、祭坛和家庭礼仪各有规矩，未经邀请不要进入仪式区域或近距离拍摄。";
  if (/舟|船|渔|河灯|放水|渡/.test(text)) return "水上活动受天气、水情和航道影响。出发前查岸边观赏区和临时交通安排，沿指定路线观看，不进入码头作业区。";
  if (/灯|火|铁花|树花|炮龙/.test(text)) return "留意点灯、巡游与散场的时间差。提前确认夜间接驳，在划定区域观赏，给队伍和表演者留出通道。";
  if (/赛马|赛会|抢花炮/.test(text)) return "核实当届竞赛场地与观众入口。沿指定路线观看，勿进入赛道或队伍集结区。";
  if (/歌|花儿|麦西热甫|芦笙|鼓|书会/.test(text)) return "先向当地文化馆打听歌场或演出的具体地点。民间聚会有自己的次序，录音录像、加入对唱或舞圈前请先征得同意。";
  if (/年|寨|丰收|农历二十四节气/.test(text)) return "村寨和家庭各有过节的日子。先确认开放的集市或展演，进村入户、拍照或参与农事前先问主人。";
  return "可从当地文化馆或非遗展示馆了解公开活动。走访时先确认接待时间，拍摄人物、记录手艺或参与仪式前请先征得同意。";
}

function spanLabel(group) {
  if (!group.date) return period(group.event);
  const dates = dayLabel(group.date, true) + (group.end ? " 至 " + dayLabel(group.end) : "");
  return dates + " · " + period(group.event);
}

// Suggest only food archives within a documented administrative area. Never infer a ritual food.
export function localFood(rows, dishes) {
  const linked = new Set(rows.flatMap(row => [row.dish?.id, row.related?.id]));
  const areas = new Set(rows.map(row => row.event.area ?? areaCodes(row.dish ?? row.custom).at(-1)).filter(Boolean));
  const choices = [];
  for (const code of areas) {
    const item = dishes.find(d => !linked.has(d.id) && d.verified !== "待核实" &&
      !["传统工艺", "饮食习俗"].includes(d.category) && areaCodes(d).includes(code));
    if (!item) continue;
    choices.push(item);
    linked.add(item.id);
    if (choices.length === 6) break;
  }
  return choices;
}

export function topicNotes(name, groups, pageURL) {
  const rows = groups.flatMap(g => g.matches);
  const feature = features[name];
  const lines = ["# " + name, pageURL, rows.some(row => !row.custom || row.custom.festivals?.length) && notice];
  if (feature) lines.push(feature.lead, feature.watch);
  for (const group of groups) {
    lines.push("## " + spanLabel(group));
    for (const row of group.matches) {
      const {event, dish, custom} = row;
      const reference = dish ? new URL("#dish/" + encodeURIComponent(dish.id), pageURL).href : custom ? custom.source : official(event);
      lines.push("### " + event.place + " · " + labelOf(row));
      if (dish) lines.push("应节食物 · " + event.food);
      else if (custom) lines.push(["饮食习俗", custom.registry?.title, mealLabel(event)].filter(Boolean).join(" · "));
      else {
        lines.push([event.category || "民俗", event.code, event.year + "年"].join(" · "), mealLabel(event));
        if (event.foodKind === "当地风味") lines.push("当地吃食举例，未确认有固定节食。");
      }
      lines.push(event.story || event.note || dish?.summary || "", event.story && event.note, custom?.customNote,
        custom?.archive?.craft !== event.story && custom?.archive?.craft, reference);
      if (row.related) lines.push("相关美食 · " + row.related.name, new URL("#dish/" + encodeURIComponent(row.related.id), pageURL).href);
      if (dish?.source?.startsWith("https://") || dish?.source?.startsWith("http://")) lines.push(dish.source);
    }
  }
  lines.push("## 走访提示", guidance(name, rows), "公历农历对照表 https://www.hko.gov.hk/tc/gts/time/conversion.htm");
  return lines.filter(Boolean).join("\n\n") + "\n";
}

export function mountTopic(main, catalog, params) {
  const entries = festivalEntries(catalog.dishes, catalog.traditions, catalog.customs);
  const name = params.get("festival");
  const records = topicGroups(entries).get(name);
  const highlight = params.get("custom");
  const customsOnly = params.get("kind") === "custom" && records?.some(row => row.custom);
  if (!records) {
    main.innerHTML = '<section class="wrap topic-page"><h1>未找到节日专题</h1><a href="#topics">浏览所有节日</a></section>';
    return;
  }
  const {years, year} = yearOf(entries, params);
  const regions = sortNames(records.filter(row => !customsOnly || row.custom).map(locationOf));
  const communities = sortNames(records.flatMap(groupsOf));
  const feature = features[name];
  const saved = savedTopics();
  const tags = communities.length && communities.length <= 4 ? communities.join(" · ") : records.every(row => row.custom) ? "饮食习俗" : "地方节俗";
  const single = records.length === 1 && records[0];
  const placeLabel = single?.custom ? [single.custom.province, single.custom.city, single.event.site].filter(Boolean).join(" · ") : towns(records);
  main.innerHTML = `<section class="wrap topic-page topic-detail">
    <nav class="topic-nav"><a href="#topics">${icon("chevronLeft", {size:14})} 节日专题</a>
      <a data-calendar href="#festivals">${icon("calendar", {size:16})} 在食历中查看</a></nav>
    <header class="topic-cover ${feature ? "has-scene" : ""}">
      <div class="topic-copy"><small>${esc(tags)}</small><h1>${esc(name)}</h1>
        ${feature ? `<h2>${feature.title}</h2><p>${feature.lead}</p>` : `<p>${esc(placeLabel)}${single ? "" : " · " + records.length + " 条地方记录"}</p>`}
        <button type="button" class="topic-food-jump" data-food-jump><span></span>${icon("arrowDown", {size: 16})}</button>
        <div class="topic-actions">
          <button class="topic-action" type="button" data-save></button>
          <button class="topic-action" type="button" data-share>${icon("share", {size:15})} 分享链接</button>
          <button class="topic-action" type="button" data-download>${icon("arrowDown", {size:15})} 下载专题资料</button>
        </div><span role="status" class="topic-status"></span>
      </div>
      <figure>${artwork(name, records)}<figcaption>AI 生成示意图</figcaption></figure>
    </header>
    ${feature ? `<aside class="topic-watch"><strong>看点</strong><p>${feature.watch}</p></aside>` : ""}
    <div class="topic-chooser"><h2>节期与流传地</h2>
      <label>公历年份<select name="year">${options(years)}</select></label>
      <label ${regions.length === 1 ? "hidden" : ""}>地区<select name="province"><option value="">全部地区</option>${options(regions)}</select></label></div>
    <p class="topic-warning">${notice}</p>
    <div data-schedule></div>
    <aside class="topic-watch"><strong>走访提示</strong><p>${esc(guidance(name, records))}</p></aside>
    <div data-tastes></div>
  </section>`;
  const seasonal = records.some(row => !row.custom || row.custom.festivals?.length);
  if (!seasonal) {
    main.querySelector("[data-calendar]").hidden = true;
    main.querySelector(".topic-chooser h2").textContent = "习俗与流传地";
    main.querySelector(".topic-chooser [name=year]").parentElement.hidden = true;
    main.querySelector(".topic-warning").textContent = "此处记录当地生活礼俗，未列固定的节庆日期。走访前请先确认对外开放的场合。";
  }
  const province = main.querySelector('[name="province"]');
  const date = main.querySelector('[name="year"]');
  const status = main.querySelector(".topic-status");
  const save = main.querySelector("[data-save]");
  const foodJump = main.querySelector("[data-food-jump]");
  foodJump.onclick = () => {
    const first = main.querySelector("[data-schedule] .season-tile");
    first?.focus({preventScroll:true});
    first?.scrollIntoView({block:"center"});
  };
  const current = () => {
    const query = new URLSearchParams({festival: name, year: date.value});
    if (province.value) query.set("province", province.value);
    if (customsOnly) query.set("kind", "custom");
    if (highlight) query.set("custom", highlight);
    return query;
  };
  let groups;
  function draw(update) {
    const selection = current();
    if (update) history.replaceState(history.state, "", "#festival?" + selection);
    main.querySelector("[data-calendar]").href = "#festivals?" + selection;
    main.querySelector(".topic-nav a").href = "#topics?year=" + date.value;
    groups = schedule(records, Object.fromEntries(selection));
    if (highlight) {
      const priority = row => Number(row.custom?.id === highlight);
      for (const group of groups) group.matches.sort((a,b) => priority(b) - priority(a));
      groups.sort((a,b) => priority(b.matches[0]) - priority(a.matches[0]));
    }
    main.querySelector("[data-schedule]").innerHTML = groups.map(group =>
      `<section class="season-group"><header><h3>${esc(spanLabel(group))}</h3></header>
        <div class="season-grid">${group.matches.map(row => entryTile(row, date.value, true)).join("")}</div>
      </section>`).join("");
    const rows = groups.flatMap(group => group.matches);
    const first = main.querySelector("[data-schedule] .season-tile");
    if (first) first.tabIndex = -1;
    const preview = foodPreview(rows);
    foodJump.hidden = !preview;
    foodJump.querySelector("span").textContent = preview;
    const tastes = localFood(rows, catalog.dishes);
    main.querySelector("[data-tastes]").innerHTML = tastes.length ? `<h2>顺路识一味</h2>
      <p class="topic-warning">同一地区的美食档案，供延伸阅读。当地过节吃什么，请看上方节俗记录。</p>
      <div class="topic-list">${tastes.map(dish => `<a class="topic-card" href="#dish/${esc(dish.id)}">
        ${dishIllustration(dish)}<div><small>${esc(dish.province)} · ${esc(dish.city)}</small>
        <h3>${esc(dish.name)} ${icon("arrowUpRight", {size:14})}</h3></div></a>`).join("")}</div>` : "";
    status.textContent = "";
  }
  function updateSaved() {
    const active = saved.has(name);
    save.setAttribute("aria-pressed", String(active));
    save.innerHTML = icon(active ? "heartFill" : "heart", {size:16}) + (active ? " 已想去" : " 想去");
  }
  save.onclick = () => {
    if (saved.has(name)) saved.delete(name);
    else saved.add(name);
    store(favoritesKey, [...saved]);
    updateSaved();
    status.textContent = saved.has(name) ? "已保存到本机的「想去的节日」。" : "已从本机移除。";
  };
  const shareURL = () => new URL("#festival?" + current(), location.href).href;
  main.querySelector("[data-share]").onclick = async () => {
    const url = shareURL();
    try {
      await navigator.clipboard.writeText(url);
      status.textContent = "已复制含年份与地区的专题链接。";
    } catch {
      status.innerHTML = '<input readonly aria-label="专题链接，请复制">';
      const input = status.firstElementChild;
      input.value = url;
      input.select();
    }
  };
  main.querySelector("[data-download]").onclick = () => {
    const text = topicNotes(name, groups, shareURL());
    const file = new Blob([text], {type: "text/markdown;charset=utf-8"});
    const link = document.createElement("a");
    link.href = URL.createObjectURL(file);
    link.download = name + "-" + date.value + province.value + "-节俗资料.md";
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 10000);
  };
  date.value = year;
  if (regions.includes(params.get("province"))) province.value = params.get("province");
  province.onchange = date.onchange = () => draw(true);
  updateSaved();
  draw(false);
}
