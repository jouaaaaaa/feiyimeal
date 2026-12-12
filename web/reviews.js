import { announceCardActivity, api, displayDate, esc, pagination, toast } from "./common.js";
import { icon } from "./icons.js";
import { loginLink } from "./account.js";
import { confirmAction } from "./ui-dialog.js";

export function ratingText(summary) {
  if (!summary?.count) return '<span class="muted">暂无评分</span>';
  return `<span class="score-star" aria-hidden="true">${icon("starFill", { size: 14 })}</span> <strong>${summary.average.toFixed(1)} / 5</strong> · ${summary.count} 人评分`;
}

export function reviewShortcut(summary) {
  return `<button class="button review-shortcut" type="button" data-review-jump>
    <span data-review-preview>${ratingText(summary)}</span><span>评分与评论 ${icon("chevronDown", { size: 15 })}</span>
  </button>`;
}

export function reviewPanel(title, summary) {
  return `<section class="panel detail-note review-panel" aria-labelledby="review-title">
    <div class="review-heading">
      <span class="dragon-corner" data-dragon="listen" aria-hidden="true"></span>
      <h2 id="review-title" tabindex="-1">${title}</h2>
      <p data-review-summary>${ratingText(summary)}</p></div>
    <div data-review-form></div>
    <div data-review-list><p class="small muted" role="status">正在加载评论…</p></div>
  </section>`;
}

export function mountReviews(root, kind, id, user, setSummary) {
  const endpoint = `/api/reviews/${kind}/${id}`;
  const summary = root.querySelector("[data-review-summary]");
  const editor = root.querySelector("[data-review-form]");
  const guide = root.querySelector(".review-heading [data-dragon]");
  const list = root.querySelector("[data-review-list]");
  const shortcut = root.parentElement.querySelector("[data-review-jump]");
  shortcut.addEventListener("click", () => root.querySelector("h2").focus());

  function drawForm(own) {
    if (!user) {
      editor.innerHTML = `<p class="review-signin"><a class="text-link" href="${esc(loginLink())}">登录</a>后可评分和评论。</p>`;
      return;
    }
    const stars = [1, 2, 3, 4, 5].map(value => `<label class="star-choice">
      <input type="radio" name="rating" value="${value}" aria-label="${value} 星" ${own?.rating === value ? "checked" : ""}>
      <span aria-hidden="true">★</span></label>`).join("");
    editor.innerHTML = `<form class="site-form review-form">
      <fieldset><legend>${own ? "我的评价" : "发表评价"}</legend>
        <div class="star-options">
          ${stars}
          <label class="no-star"><input type="radio" name="rating" value="0" ${own?.rating ? "" : "checked"}> 仅评论</label>
        </div>
      </fieldset>
      <label>评论（选填）<textarea class="input" name="comment" rows="3" maxlength="1000" placeholder="分享你的看法">${esc(own?.comment ?? "")}</textarea></label>
      <div class="actions">
        <button class="button primary" type="submit">${own ? "更新评价" : "发表评价"}</button>
        ${own ? '<button class="button" type="button" data-delete-review>删除我的评价</button>' : ""}
      </div>
      ${own ? "" : '<p class="small muted">首次评价可获得 1 次抽卡。 <a class="text-link" href="#cards">风味卡牌</a></p>'}
      <p class="small form-message" role="status"></p>
    </form>`;
    const form = editor.querySelector("form");
    // The illustration responds to focus and stars only. Comment text stays in the form.
    const commentBox = form.elements.comment;
    const showRating = () => {
      const stars = Number(form.elements.rating.value);
      guide.dataset.dragon = stars >= 4 ? "heart" : stars ? "tea" : "listen";
    };
    commentBox.addEventListener("focus", () => { guide.dataset.dragon = "stamp"; });
    commentBox.addEventListener("blur", showRating);
    form.addEventListener("change", event => {
      if (event.target.name === "rating") showRating();
    });
    showRating();
    const status = form.querySelector("[role=status]");
    const controls = [...form.querySelectorAll("button")];
    async function submit(rating, comment) {
      controls.forEach(button => { button.disabled = true; });
      status.textContent = "";
      try {
        const data = await api(endpoint, { rating, comment });
        if (data.cardReward) announceCardActivity(user.id);
        if (!root.isConnected) return;
        drawForm(data.own);
        guide.dataset.dragon = data.own ? "letter" : "listen";
        drawList(data);
        editor.querySelector("button").focus({ preventScroll: true });
        toast(data.cardReward ? "评价已保存 · 抽卡 +1" : data.own ? "评价已保存" : "评价已删除");
      } catch (error) {
        if (status.isConnected) status.textContent = error.message;
      } finally {
        controls.forEach(button => { button.disabled = false; });
      }
    }
    form.addEventListener("submit", event => {
      event.preventDefault();
      const values = new FormData(form);
      const rating = Number(values.get("rating")) || null;
      const comment = values.get("comment").trim();
      if (!rating && !comment) {
        status.textContent = "请选星级或填写评论。";
        return;
      }
      submit(rating, comment);
    });
    form.querySelector("[data-delete-review]")?.addEventListener("click", async event => {
      if (await confirmAction({
        title: "删除我的评价？", message: "这条评价中的评分和评论将从条目中移除。",
        action: "删除评价", trigger: event.currentTarget,
      })) submit(null, "");
    });
  }

  function drawList(data) {
    summary.innerHTML = ratingText(data.summary);
    shortcut.querySelector("[data-review-preview]").innerHTML = summary.innerHTML;
    setSummary(data.summary);
    const comments = data.rows.map(row => `<li>
      <div class="review-meta"><strong>${esc(row.username)}</strong>
        ${row.rating ? `<span class="score-star" aria-label="${row.rating} 星">${"★".repeat(row.rating)}</span>` : ""}
        <time class="small muted" datetime="${esc(row.updated_at)}">${esc(displayDate(row.updated_at))}</time></div>
      <p>${esc(row.comment)}</p>
    </li>`).join("");
    list.innerHTML = `<h3>全部评论</h3>${comments ? `<ul class="review-list">${comments}</ul>` : '<p class="small muted">这里还没有评论。</p>'}
      ${pagination(data)}`;
  }

  async function load(page = 1, initial = false) {
    list.setAttribute("aria-busy", "true");
    list.querySelectorAll("button").forEach(button => { button.disabled = true; });
    try {
      const data = await api(`${endpoint}?page=${page}`);
      if (!root.isConnected) return;
      if (initial) drawForm(data.own);
      drawList(data);
    } catch (error) {
      if (root.isConnected) list.innerHTML = `<p class="small form-message" role="status">${esc(error.message)}</p>`;
    } finally {
      list.removeAttribute("aria-busy");
    }
  }
  list.addEventListener("click", event => {
    const button = event.target.closest("[data-page]");
    if (button) load(Number(button.dataset.page));
  });
  load(1, true);
}
