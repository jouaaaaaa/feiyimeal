import { esc } from "./common.js";
import { stationNames } from "./workshop-tools.js";

const foodSafety = "https://www.foodsafety.gov/food-safety-charts/safe-minimum-internal-temperatures";

export function recipeView(recipe) {
  const lesson = recipe.lesson;
  const craft = lesson?.kind === "craft";
  const illustrated = lesson?.kind === "recipe";
  const material = craft ? [] : lesson?.ingredients ?? [];
  const steps = illustrated ? lesson.steps : recipe.seasonings.map(({ name }) => ({ action: name }));
  const hasTimes = illustrated && steps.some(step => step.time);
  const title = illustrated ? "参考菜谱" : craft ? "传统工序参考" : "食材与工序参考";
  const scope = illustrated ? "家用参考版本"
    : craft ? "工艺展示 · 适合在虚拟厨房了解流程"
    : "工序摘要 · 实做前请查阅完整配方";
  const reference = recipe.reference;
  const source = reference?.url
    ? `<a class="text-link" href="${esc(reference.url)}" target="_blank" rel="noopener noreferrer">${esc(reference.title)} ↗</a>`
    : esc(reference?.title ?? "关卡原有工序资料");
  const workshopTools = [...new Set(recipe.workshop.map(step => step.tool))];
  const rawFood = illustrated && material.some(name => /肉|羊排|里脊|鸡腿|牛腱|牡蛎|鱼|猪肘|蛋/.test(name));
  return `<details class="panel recipe-reference" id="recipe-card" open>
    <summary><strong>${title}</strong><span>${scope}</span></summary>
    <div class="recipe-reference-body">
      <div class="recipe-reference-grid">
        <section aria-label="食材">
          <h2>${craft ? "操作模型" : material.length ? "食材与用量" : "演练食材"}</h2>
          <ul class="recipe-ingredients">${(material.length ? material : recipe.amounts.map(item =>
            `${item.name} · ${item.target} ${item.unit ?? "克"}（演练用）`))
            .map(item => `<li>${esc(item)}</li>`).join("")}</ul>
        </section>
        <section aria-label="步骤">
          <h2>${illustrated ? "做法" : "工序顺序"}</h2>
          <ol class="recipe-method">${steps.map(step => `<li><span>${esc(step.action)}</span>
            ${step.time ? `<small class="recipe-time">${esc(step.time)}</small>` : ""}</li>`).join("")}</ol>
        </section>
      </div>
      <section class="recipe-workshop" aria-label="工坊用具">
        <h2>工坊用具</h2>
        <ul class="recipe-ingredients">${workshopTools.map(key => `<li>${esc(stationNames[key])}</li>`).join("")}</ul>
      </section>
      <div class="recipe-timing"><strong>实做时间</strong>
        <p>${hasTimes ? "各步骤所标为原菜谱的参考时间。食材大小、用量和设备会影响实际时长。"
          : "现有资料未给出可引用的具体时间。"}${craft ? " 熟成、腌制和发酵请参照经过验证的完整工艺。" : ""}</p>
        ${rawFood ? `<p>涉及生肉、鱼虾或蛋类时，用食品温度计确认安全熟度。<a class="text-link" href="${foodSafety}" target="_blank" rel="noopener noreferrer">安全内温参考 ↗</a></p>` : ""}
      </div>
      <p class="small muted">资料来源 · ${source}</p>
    </div>
  </details>`;
}
