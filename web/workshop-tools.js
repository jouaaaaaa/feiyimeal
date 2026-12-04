export const stationNames = {
  basket: "烫粉漏篮", board: "砧板和刀", bowl: "食碗", breadoven: "贴饼炉",
  breadstamp: "馕戳", claypot: "砂锅", closedoven: "焖炉", copperpot: "铜火锅",
  cup: "油茶碗", griddle: "鏊子", grill: "烤架", hangoven: "挂炉", ironTea: "打茶铁锅和茶捶",
  jar: "腌制坛", leaf: "包裹用叶", loaf: "烤盘", mill: "石磨", mixbowl: "和料盆",
  mold: "花纹模", mortar: "舂臼和杵", noodleKnife: "削面刀和面托", noodlePress: "漏粉瓢",
  oven: "烤炉", plate: "盘", rack: "晾架", rolling: "擀面杖和面板", saucepot: "小煮锅",
  scissors: "剪刀和馅盆", skillet: "煎锅", soyPress: "压榨模箱", steamer: "竹蒸笼",
  stockpot: "高汤锅", strainer: "滤筛", tart: "浅烤模", teaPan: "炒茶锅",
  tin: "茶罐", tray: "竹匾", wok: "炒锅",
};

const heatedActions = new Set(["bake", "boil", "flip", "fry", "simmer", "steam"]);
const burners = new Set(["basket", "claypot", "copperpot", "griddle", "saucepot", "skillet", "steamer", "stockpot", "teaPan", "wok"]);

export function usesHeat({ action, tool }) {
  return heatedActions.has(action) || tool === "teaPan";
}

export function usesBurner({ action, tool }) {
  return burners.has(tool) && usesHeat({ action, tool });
}

// Each action has a touch gesture and a large-button equivalent.
export const methods = {
  cut: { label: "切一次", hint: "向下划，模拟落刀", stroke: "down", repetitions: 3 },
  mix: { label: "拌一次", hint: "左右来回划，模拟轻拌或搅和", stroke: "side", repetitions: 3 },
  pour: { label: "倒入", hint: "向下划，倾倒或淋入", stroke: "down" },
  simmer: { label: "煮出这一锅", hint: "点用具开始这一轮熬煮" },
  boil: { label: "煮好或捞起", hint: "向上划，模拟从滚水中捞起", stroke: "up" },
  press: { label: "压一次", hint: "向下划，模拟压实或磨压", stroke: "down", repetitions: 3 },
  bake: { label: "送入炉内", hint: "点用具，把原料送入炉内" },
  flip: { label: "翻一次", hint: "向上划，模拟翻动材料", stroke: "up", repetitions: 3 },
  wrap: { label: "包一次", hint: "左右划，把两边向中间收拢", stroke: "side", repetitions: 2 },
  knead: { label: "揉一次", hint: "左右来回划，模拟推揉", stroke: "side", repetitions: 3 },
  dry: { label: "摊匀", hint: "左右划，把材料摊开或拨匀", stroke: "side" },
  filter: { label: "筛滤", hint: "左右轻摇滤筛，分离固体和细料或液体", stroke: "side", repetitions: 2 },
  brush: { label: "刷一次", hint: "左右划，模拟扫过表面", stroke: "side", repetitions: 2 },
  roll: { label: "擀一次", hint: "左右来回划，模拟滚动擀面杖", stroke: "side", repetitions: 3 },
  steam: { label: "合盖起蒸", hint: "点蒸笼，合盖开始蒸制演练" },
  fry: { label: "下油锅并捞起", hint: "向上划，模拟把炸好的材料沥油捞起", stroke: "up" },
  grind: { label: "磨一圈", hint: "左右划动，模拟推动石磨或磨料", stroke: "side", repetitions: 3 },
  pound: { label: "捶一下", hint: "向下划，用杵捶打材料", stroke: "down", repetitions: 3 },
  shake: { label: "抖散一次", hint: "左右划，在炒茶锅中抖散鲜叶", stroke: "side", repetitions: 3 },
  pull: { label: "拉一次", hint: "左右划，把面团往两边拉开", stroke: "side", repetitions: 3 },
};

export function methodFor({ action, tool }) {
  if (action === "filter" && tool === "strainer") return methods.filter;
  if (action === "cut" && tool === "noodleKnife") return { ...methods.cut, label: "削一片", hint: "向下划，用削面刀削下面片" };
  if (action === "cut" && tool === "scissors") return { ...methods.cut, label: "剪一下", hint: "向下划，模拟用剪刀剪开原料" };
  if (action === "press" && tool === "teaPan") return { ...methods.press, label: "压磨一次", hint: "左右划，把叶片在炒茶锅上压磨", stroke: "side" };
  if (action === "press" && tool === "noodlePress") return { ...methods.press, label: "压漏一次", hint: "向下划，让粉团从漏孔落成细条" };
  if (action === "press" && tool === "breadstamp") return { ...methods.press, label: "戳出印记", hint: "向下划，用馕戳在面坯上打孔", repetitions: 1 };
  if (action === "press" && tool === "mold") return { ...methods.press, label: "压出花纹", hint: "向下划，把面坯压进花纹模", repetitions: 1 };
  if (action === "bake" && tool === "grill") return { label: "上架烤制", hint: "点烤架，查看材料受热的变化" };
  return methods[action];
}
