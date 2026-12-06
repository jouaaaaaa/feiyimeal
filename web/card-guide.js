const steps = [
  ["draw", "抽到三张卡", "用账号赠送的 3 次抽卡机会开包，集齐三张不同的卡。", "开启普通卡包", "pack"],
  ["battle", "装配卡组", "挑三张卡加入出战卡组，也可以先用一键选最强。确认卡组后就能继续。", "确认出战卡组", "deck"],
  ["battle", "完成一场 PK", "点击匹配，用三张卡的总战力和对手比一场。", "去匹配一场", "fight"],
  ["market", "出售一张卡", "在库存中选一张你愿意出售的卡，点击卡面下方的出售按钮。", "查看可出售的卡", "stock"],
  ["rank", "查看排行榜", "看看本周 PK 战绩，也可以切换到收藏排行。", "完成指引", "finish"],
];
const tabNames = { draw: "抽卡", battle: "PK 对战", market: "卡牌回收", rank: "排行榜" };

export function cardGuideView(guide, tab, ready) {
  const current = guide && steps[guide.step];
  if (!current) return '<button class="text-link" type="button" data-guide-action="start">玩法指引</button>';
  const [destination, title, description, label, action] = current;
  const command = tab === destination ? action : "visit";
  return `<section class="taste-guide-card" aria-labelledby="taste-guide-title">
    <div><p class="small muted">新手指引 · ${guide.step + 1} / ${steps.length}</p>
      <h2 id="taste-guide-title">${title}</h2><p>${description}</p></div>
    <progress value="${guide.step + 1}" max="${steps.length}" aria-label="指引进度"></progress>
    <div class="actions"><button class="button primary" type="button" data-guide-action="${command}" data-guide-tab="${destination}"
      ${command === "deck" && !ready ? "disabled" : ""}>${command === "visit" ? `前往${tabNames[destination]}` : label}</button>
      <button class="button" type="button" data-guide-action="skip">跳过</button></div>
  </section>`;
}
