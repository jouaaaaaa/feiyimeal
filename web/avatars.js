import { esc } from "./common.js";

export const avatars = Object.freeze({
  "dragon-girl": "小龙女",
  "cloud-fairy": "云游仙子",
  "tea-maker": "采茶人",
  "hearth-cook": "灶台掌勺",
  "lucky-cat": "招福橘猫",
  "red-crane": "丹顶鹤",
  "porcelain": "青花茶盏",
  "noodle-bowl": "一碗热粉",
  "mooncake": "团圆月饼",
});

export function avatarArt(id, name) {
  if (Object.hasOwn(avatars, id)) return `<img src="/assets/avatar-${id}.webp" width="144" height="144" alt="" decoding="async">`;
  return name ? esc(Array.from(name)[0].toUpperCase()) : "";
}

export function avatarPicker(active = "") {
  return `<fieldset class="avatar-picker">
    <legend>选择头像 <span>可选</span></legend>
    <div class="avatar-options">
      ${[["", "默认"], ...Object.entries(avatars)].map(([id, name]) => `
        <label class="avatar-option">
          <input type="radio" name="avatarId" value="${id}"${id === active ? " checked" : ""}>
          <span class="avatar-option-art">${avatarArt(id) || "寻"}</span>
          <span class="avatar-option-name">${name}</span>
        </label>`).join("")}
    </div>
  </fieldset>`;
}
