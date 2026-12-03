import {
  AmbientLight, BoxGeometry, ConeGeometry, CylinderGeometry, DirectionalLight, Group,
  Mesh, MeshStandardMaterial, OrthographicCamera, PointLight, Raycaster,
  Scene, SphereGeometry, SRGBColorSpace, TorusGeometry, Vector2, Vector3, WebGLRenderer,
} from "./assets/three-kitchen.js";
import { createCanvasRenderer } from "./kitchen-canvas.js";

const ink = 0x272221;
const copper = 0xb76d3c;
const ivory = 0xf3d6a2;
const jade = 0x477e71;
const stationNames = { wok: "炒锅", pot: "汤锅", oven: "烤炉", steam: "蒸笼", prep: "备料台" };
export { stationNames };

function ingredientStyle(name, index) {
  if (/鸡蛋|蛋黄/.test(name)) return [0xffc26d, "egg"];
  if (/豆腐|萝卜|土豆/.test(name)) return [0xf4dfb6, "cube"];
  if (/肉|羊|鸡|猪|火腿/.test(name)) return [0xb84c40, "cube"];
  if (/鱼|海参|牡蛎/.test(name)) return [0x8eaab2, "slice"];
  if (/汤|油|酱油|水|奶|酒|生抽|老抽/.test(name)) return [/清水|温水|泉水/.test(name) ? 0x97c0cc : 0xc8833d, "liquid"];
  if (/米|面|粉|盐|糖/.test(name)) return [0xffe1a7, "grain"];
  if (/菜|葱|笋|蒜|姜|瓜/.test(name)) return [0x7d994b, "slice"];
  if (/豆|麻|椒/.test(name)) return [0x881f20, "grain"];
  return [[0xc26243, 0xe7ae56, 0x92b161, 0xc59b68][index % 4], "cube"];
}

export function createKitchenScene(view, onAction, onFrame, onLost) {
  const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;
  let canvas = document.createElement("canvas");
  let renderer;
  const gl = canvas.getContext("webgl2", { antialias: true, alpha: false });
  if (gl) {
    renderer = new WebGLRenderer({ canvas, context: gl });
    renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));
    renderer.outputColorSpace = SRGBColorSpace;
    renderer.setClearColor(0x174844);
  } else {
    // The unsuccessful WebGL probe can lock the context type on some clients.
    canvas = document.createElement("canvas");
  }
  canvas.setAttribute("aria-hidden", "true");
  view.prepend(canvas);
  const scene = new Scene();
  const camera = new OrthographicCamera(-6, 6, 4, -4, .1, 65);
  if (!renderer) renderer = createCanvasRenderer(canvas, camera.projectionMatrix.clone());
  view.dataset.renderer = gl ? "webgl" : "canvas";
  const lights = new Group();
  scene.add(lights);
  lights.add(new AmbientLight(0xffdfbd, 2.1));
  const sun = new DirectionalLight(0xffd2a0, 2.7);
  sun.position.set(-3, 7, 5);
  lights.add(sun);
  const fill = new DirectionalLight(0x9ed6e6, 1.25);
  fill.position.set(4, 4, -3);
  lights.add(fill);

  const materials = new Map();
  const cube = new BoxGeometry(1, 1, 1);
  const ball = new SphereGeometry(1, gl ? 12 : 7, gl ? 8 : 4);
  const flat = new CylinderGeometry(1, 1, 1, gl ? 36 : 16);
  const bowl = new CylinderGeometry(1, .65, 1, gl ? 32 : 16);
  const ring = new TorusGeometry(1, .075, gl ? 8 : 5, gl ? 36 : 18);
  const cone = new ConeGeometry(1, 1, 9);
  const parts = [cube, ball, flat, bowl, ring, cone];
  const point = new Vector3();
  const mouse = new Vector2();
  const ray = new Raycaster();
  const transient = new Group();
  const items = new Group();
  const kitchen = new Group();
  scene.add(kitchen, items, transient);

  function mat(color) {
    if (!materials.has(color)) materials.set(color, new MeshStandardMaterial({ color, roughness: .68 }));
    return materials.get(color);
  }
  function mesh(parent, geometry, color, xyz, size) {
    const object = new Mesh(geometry, mat(color));
    object.position.set(...xyz);
    object.scale.set(...size);
    parent.add(object);
    return object;
  }
  function box(parent, color, x, y, z, width, height, depth) {
    return mesh(parent, cube, color, [x, y, z], [width, height, depth]);
  }
  function disc(parent, geom, color, x, y, z, radius, height) {
    return mesh(parent, geom, color, [x, y, z], [radius, height, radius]);
  }
  function rim(parent, color, x, y, z, radius) {
    const band = mesh(parent, ring, color, [x, y, z], [radius, radius, radius]);
    band.rotation.x = -Math.PI / 2;
    return band;
  }

  box(kitchen, 0x284c49, 0, 2.05, -2.65, 22, 5.4, .32);
  for (let row = 0; row < 5; row++) {
    for (let col = -8; col <= 8; col++) {
      box(kitchen, [0x3b655f, 0x406861, 0x416d65][Math.abs(row + col * 2) % 3],
        col * .89 + (row % 2) * .43, row * .58 - .12, -2.46, .86, .55, .05);
    }
  }
  box(kitchen, 0x382321, 0, 2.1, -2.28, 14, .1, .12);
  box(kitchen, 0x503732, 0, 3.45, -2.30, 14, .12, .12);
  box(kitchen, 0x4b301e, -2.85, 2.9, -2.19, 2.9, 1.52, .17);
  box(kitchen, 0xf3bd69, -2.85, 2.9, -2.08, 2.62, 1.25, .07);
  for (let n = -2; n <= 2; n++) box(kitchen, 0x5f3a23, -2.85 + n * .47, 2.9, -2.0, .06, 1.29, .09);
  box(kitchen, 0x5f3a23, -2.85, 2.9, -2, 2.64, .065, .09);
  box(kitchen, 0x8f5530, -2.85, 2.14, -1.95, 3.05, .12, .41);
  box(kitchen, 0x62412a, 3.12, 1.98, -2.15, 2.6, .14, .42);
  for (let i = 0; i < 4; i++) {
    const x = 2.3 + i * .52;
    disc(kitchen, bowl, i % 2 ? ivory : 0x9b5633, x, 2.18, -2.04, .19, .32);
    disc(kitchen, flat, copper, x, 2.37, -2.04, .18, .06);
  }
  box(kitchen, 0x6a412d, 0, -.87, .3, 15, 1.56, 5.3);
  for (let i = -6; i <= 6; i++) {
    box(kitchen, 0x4e3026, i * 1.02, -.91, 2.96, .94, 1.14, .07);
    box(kitchen, copper, i * 1.02, -.53, 3.0, .26, .053, .074);
  }
  for (let i = 0; i < 10; i++) {
    box(kitchen, [0xb07847, 0xaa7042, 0xae7347][i % 3], 0, -.15, -2.05 + i * .53, 15, .29, .527);
  }
  box(kitchen, 0xc19052, 0, -.18, 3.0, 15, .16, .09);
  for (let layer = 0; layer < 3; layer++) {
    const x = -3.17 + layer * .045;
    disc(kitchen, bowl, 0xdac697, x, .12 + layer * .12, -.60, .61, .18);
    rim(kitchen, jade, x, .212 + layer * .12, -.60, .58);
  }
  const linen = box(kitchen, 0xb3634f, 3.10, .024, .05, 1.06, .06, .95);
  linen.rotation.y = -.20;
  for (let i = 0; i < 4; i++) {
    box(linen, 0xf4c39a, (i - 1.5) * .19, .51, 0, .065, .06, .96);
  }
  disc(kitchen, bowl, jade, 3.14, .17, -.85, .44, .27);
  rim(kitchen, ivory, 3.14, .31, -.85, .42);
  box(kitchen, 0x754b35, 3.40, .23, -.87, .17, .13, 1.12).rotation.y = .47;

  const scale = new Group();
  const stove = new Group();
  const wok = new Group();
  const pot = new Group();
  const steamer = new Group();
  const oven = new Group();
  const board = new Group();
  const plate = new Group();
  kitchen.add(scale, stove, wok, pot, steamer, oven, board, plate);

  box(scale, 0x2e5552, 0, .16, .1, 2.1, .3, 1.54);
  box(scale, ivory, 0, .34, .07, 1.83, .11, 1.29);
  box(scale, 0x152b28, 0, .16, .89, 1.14, .18, .03);
  box(scale, 0x95cdb0, 0, .16, .914, .73, .068, .03);
  const sample = new Group();
  scale.add(sample);
  box(stove, 0x3f3430, 0, .18, 0, 2.94, .35, 2);
  box(stove, 0x2b2624, 0, .38, -.11, 2.66, .11, 1.57);
  rim(stove, 0x69564b, 0, .46, -.1, .73);
  const knob = new Group();
  knob.position.set(.71, .20, 1.02);
  stove.add(knob);
  mesh(knob, flat, copper, [0, 0, 0], [.21, .14, .21]).rotation.x = Math.PI / 2;
  box(knob, ivory, 0, .055, .081, .038, .092, .023);
  const flameGroup = new Group();
  flameGroup.position.set(0, .54, -.1);
  stove.add(flameGroup);
  const flames = Array.from({ length: 13 }, (_, i) => {
    const a = i * Math.PI * 2 / 13;
    return mesh(flameGroup, cone, i % 2 ? 0xe25c20 : 0xffb82d,
      [Math.cos(a) * .6, 0, Math.sin(a) * .6], [.13, .38, .13]);
  });
  const fireLight = new PointLight(0xff6c18, 0, 2.8);
  fireLight.position.y = .62;
  stove.add(fireLight);

  disc(wok, bowl, 0x312a27, 0, .77, -.1, 1.11, .44);
  rim(wok, 0x71625a, 0, 1.02, -.1, 1.08);
  disc(wok, flat, 0x453a33, 0, .988, -.1, 1.051, .02);
  box(wok, copper, 1.18, .87, .09, .72, .12, .17).rotation.y = -.25;
  box(wok, 0x432c20, 1.58, .87, .19, .50, .17, .19).rotation.y = -.25;
  box(wok, copper, -1.08, .87, -.1, .30, .12, .25);

  for (const [container, color, lid] of [[pot, 0xa96042, 0xc58153], [steamer, 0xc38d48, 0xe2ab5b]]) {
    disc(container, flat, color, 0, .89, -.1, .98, .76);
    rim(container, ivory, 0, 1.26, -.1, .94);
    disc(container, bowl, lid, 0, 1.32, -.1, 1, .13).rotation.z = Math.PI;
    disc(container, flat, copper, 0, 1.47, -.1, .16, .15);
    if (container === steamer) {
      for (const y of [.66, .88, 1.13]) rim(container, 0xa46635, 0, y, -.1, .95);
    } else {
      box(container, 0x603928, -1.02, 1.07, -.1, .50, .12, .27);
      box(container, 0x603928, 1.02, 1.07, -.1, .50, .12, .27);
    }
  }
  box(oven, 0x7e4532, 0, .90, -.05, 2.78, 1.79, 1.75);
  box(oven, 0x321f1d, 0, .93, .847, 2.25, 1.23, .07);
  const ovenGlow = box(oven, 0x874032, 0, .91, .89, 1.93, 1.00, .028);
  ovenGlow.material = new MeshStandardMaterial({ color: 0x874032, emissive: 0xde4921, emissiveIntensity: 0 });
  box(oven, copper, 0, .56, .92, 1.82, .047, .045);
  box(oven, ivory, 0, 1.56, .93, .62, .068, .077);
  const dial = mesh(oven, flat, copper, [1.22, .91, .91], [.13, .09, .13]);
  dial.rotation.x = Math.PI / 2;

  box(board, 0xf2c283, 0, .15, -.1, 2.68, .28, 1.60);
  box(board, 0xc78f51, 0, .305, -.1, 2.50, .035, 1.43);
  disc(board, bowl, 0x5c8067, 0, .44, -.06, .62, .24);
  rim(board, ivory, 0, .59, -.06, .61);
  box(board, 0x4b3326, .86, .38, .22, .19, .17, .8).rotation.y = -.33;
  box(board, 0xb4bdab, .61, .38, -.31, .31, .08, .56).rotation.y = -.33;

  disc(plate, bowl, 0xb5c596, 0, .16, 0, 1.25, .17);
  rim(plate, jade, 0, .254, 0, 1.12);
  const serving = new Group();
  plate.add(serving);
  const servingBoard = new Group();
  plate.add(servingBoard);
  disc(servingBoard, flat, 0xd49a61, 0, .29, 0, .85, .07);

  const steam = Array.from({ length: 10 }, () => {
    const mist = new MeshStandardMaterial({ color: 0xfff0dd, transparent: true, opacity: .22, depthWrite: false });
    const particle = new Mesh(ball, mist);
    transient.add(particle);
    return particle;
  });
  const haloGeo = new TorusGeometry(1, .028, 6, 40);
  parts.push(haloGeo);
  const halo = new Mesh(haloGeo, new MeshStandardMaterial({ color: 0xffbd6b, emissive: 0xffa745, emissiveIntensity: .73 }));
  halo.rotation.x = -Math.PI / 2;
  scene.add(halo);

  const workspace = new Group();
  kitchen.add(workspace);
  const ingredients = new Group();
  const tool = new Group();
  workspace.add(ingredients, tool);
  box(tool, 0x693d24, 0, 0, .46, .11, .105, .78);
  const blade = box(tool, 0xb3c6bc, 0, 0, -.19, .41, .065, .55);
  const spoon = mesh(tool, ball, copper, [0, 0, -.22], [.23, .073, .32]);
  let skillKind, skillCount = 0, skillAt = 0;

  const cooked = new Group();
  kitchen.add(cooked);
  let active = [];
  let fx = [];
  let mode = "amount";
  let appliance = "wok";
  let level = 0;
  let mixingKind, mixingAt = -Infinity;
  let heatOn = false;
  let pointer;
  let width = 0;
  let height = 0;
  let frame;
  let aim = .12;
  let azimuth = aim;

  const equipment = { wok, pot, oven, steam: steamer, prep: board };
  const actionLabel = view.querySelector("[data-scene-label]");
  const labels = view.querySelector(".kitchen-pins");

  function makeFood(group, name, index, spread = .34) {
    const [color, shape] = ingredientStyle(name, index);
    if (shape === "liquid") {
      disc(group, flat, color, 0, .03, 0, spread * .96, .05);
      return;
    }
    const count = shape === "grain" ? 17 : 6;
    for (let i = 0; i < count; i++) {
      const a = i * 2.399;
      const r = Math.sqrt(i / count) * spread;
      const size = shape === "grain" ? .055 : shape === "egg" ? .13 : .11;
      const object = mesh(group, shape === "cube" ? cube : ball, color,
        [Math.cos(a) * r, .03 + (i % 3) * size * .45, Math.sin(a) * r],
        [size * 1.35, size * (shape === "slice" ? .48 : 1), size * .83]);
      object.rotation.y = a;
    }
  }

  function pointRay(event) {
    const bounds = canvas.getBoundingClientRect();
    mouse.set(2 * (event.clientX - bounds.left) / bounds.width - 1, 1 - 2 * (event.clientY - bounds.top) / bounds.height);
    ray.setFromCamera(mouse, camera);
  }

  function getObject(event, drop = false) {
    pointRay(event);
    const candidates = active.filter(entry => drop ? ["station", "scale"].includes(entry.id) : entry.enabled);
    const hits = ray.intersectObjects(candidates.map(entry => entry.object), true);
    for (const { object } of hits) {
      let parent = object;
      while (parent && parent !== scene) {
        const entry = candidates.find(item => parent === item.object);
        if (entry) return entry;
        parent = parent.parent;
      }
    }
    return null;
  }


  function project(world) {
    world.project(camera);
    return { x: (world.x + 1) * width / 2, y: (1 - world.y) * height / 2 };
  }

  function interactive(id, name, object, anchor, enabled = true) {
    const control = document.createElement("button");
    control.type = "button";
    control.className = "kitchen-pin";
    control.dataset.prop = id;
    control.textContent = name;
    control.disabled = !enabled;
    control.addEventListener("click", () => onAction(id));
    labels.append(control);
    active.push({ id, object, anchor, control, enabled });
  }

  function resize() {
    const bounds = view.getBoundingClientRect();
    width = Math.max(1, bounds.width);
    height = Math.max(1, bounds.height);
    const aspect = width / height;
    const horizontal = Math.max(4.45, aspect * 2.88);
    camera.left = -horizontal;
    camera.right = horizontal;
    camera.top = horizontal / aspect;
    camera.bottom = -horizontal / aspect;
    camera.updateProjectionMatrix();
    renderer.setSize(width, height, false);
  }

  function clearEffects() {
    for (const animation of fx) transient.remove(animation.object);
    fx = [];
  }

  function configure(nextMode, nextAppliance, props) {
    mode = nextMode;
    appliance = nextAppliance;
    level = 0;
    heatOn = false;
    clearEffects();
    for (const entry of active) {
      if (entry.object.parent === items) items.remove(entry.object);
      entry.control.remove();
    }
    active = [];
    scale.visible = mode === "amount";
    workspace.visible = mode === "skill";
    workspace.position.z = appliance === "oven" ? 1.03 : 0;
    plate.visible = mode === "served" || mode === "serve-ready";
    if (mode === "serve-ready") {
      serving.clear();
      servingBoard.visible = false;
    }
    cooked.clear();
    cooked.rotation.y = 0;
    mixingAt = -Infinity;
    cooked.visible = mode === "events";
    const cookedY = { wok: 1.06, pot: 1.52, steam: 1.52, oven: 1.18, prep: .63 };
    cooked.position.set(0, cookedY[appliance] ?? 1.06, appliance === "oven" ? 1.06 : -.1);
    Object.values(equipment).forEach(object => { object.visible = false; });
    stove.visible = false;
    if (mode === "events") {
      equipment[appliance].visible = true;
      stove.visible = appliance !== "oven" && appliance !== "prep";
      interactive("station", stationNames[appliance], equipment[appliance], new Vector3(-1.5, 1.1, .54));
      if (appliance !== "prep") {
        interactive("heat-toggle", appliance === "oven" ? "烤炉开关" : "灶台开关",
          appliance === "oven" ? dial : knob, new Vector3(1.40, .54, 1.01));
      }
    } else if (mode === "amount") {
      sample.clear();
      interactive("scale", "＋ 电子秤", scale, new Vector3(1.50, .85, .6));
    }
    const step = Math.min(1.79, 6.15 / Math.max(1, props.length));
    for (const [i, option] of props.entries()) {
      const group = new Group();
      const x = (i - (props.length - 1) / 2) * step;
      const z = 1.86 + Math.abs(x) * .025;
      group.position.set(x, .17, z);
      items.add(group);
      disc(group, bowl, [0x6c9a86, 0xb97b4d, 0x739491, 0xc19462][i % 4], 0, 0, 0, .52, .27);
      disc(group, flat, 0xefd6a3, 0, .144, 0, .465, .02);
      rim(group, 0xf3d8a6, 0, .158, 0, .49);
      const food = new Group();
      food.position.y = .18;
      group.add(food);
      makeFood(food, option.name, i);
      interactive(option.id, option.name, group, new Vector3(x, .22, z + .57));
    }
    halo.visible = false;
    actionLabel.hidden = true;
  }

  function skill(kind, name) {
    const equipmentKind = ["cut", "press", "mix"].includes(kind) ? "prep" : appliance;
    configure("skill", equipmentKind, []);
    equipment[equipmentKind].visible = true;
    stove.visible = !["prep", "oven"].includes(equipmentKind);
    skillKind = kind;
    skillCount = 0;
    skillAt = 0;
    ingredients.clear();
    ingredients.position.set(0, equipmentKind === "prep" ? .63 : 1.28, -.08);
    for (let i = 0; i < 8; i++) {
      const piece = new Group();
      const angle = i * 2.399;
      piece.position.set(Math.sin(angle) * .34, 0, Math.cos(angle) * .31);
      ingredients.add(piece);
      makeFood(piece, name, i, .105);
    }
    tool.position.set(.43, ingredients.position.y + .42, .1);
    blade.visible = kind === "cut";
    spoon.visible = !blade.visible;
  }

  function skillMove(hit) {
    skillAt = performance.now();
    if (!hit) return;
    skillCount++;
    if (skillCount > 6) return;
    for (const [index, piece] of ingredients.children.entries()) {
      if (skillKind === "cut") {
        piece.scale.multiplyScalar(.91);
        piece.position.multiplyScalar(1.09);
      } else if (skillKind === "press") {
        piece.scale.y = Math.max(.38, 1 - skillCount * .11);
        piece.position.x *= 1.07;
      } else {
        piece.rotation.y += index * .4;
      }
    }
  }

  function select(id) {
    for (const entry of active) entry.control.classList.toggle("is-selected", entry.id === id);
    const entry = active.find(item => item.id === id);
    halo.visible = !!entry;
    if (entry) {
      entry.object.getWorldPosition(halo.position);
      halo.position.y = .062;
      halo.scale.setScalar(.60);
    }
  }

  function markUsed(id) {
    const entry = active.find(item => item.id === id);
    if (!entry) return;
    entry.enabled = false;
    entry.control.disabled = true;
    entry.control.classList.add("is-used");
    entry.object.scale.setScalar(.82);
  }

  function setSample(name, amount) {
    sample.clear();
    if (!amount) return;
    const spots = Math.min(6, amount);
    for (let i = 0; i < spots; i++) {
      const mound = new Group();
      mound.position.set((i % 3 - 1) * .24, .44, (Math.floor(i / 3) - .5) * .22);
      sample.add(mound);
      makeFood(mound, name, i, .16);
    }
  }

  function motion(id, name) {
    if (reducedMotion) return;
    const entry = active.find(item => item.id === id);
    if (!entry) return;
    const from = entry.object.getWorldPosition(new Vector3());
    from.y += .28;
    const to = mode === "amount" ? new Vector3(0, .51, -.1) : cooked.position.clone();
    const portion = new Group();
    makeFood(portion, name, 0, .16);
    transient.add(portion);
    fx.push({ object: portion, from, to, at: performance.now() });
  }

  function stirCook(kind) {
    mixingKind = kind;
    mixingAt = performance.now();
  }

  function addPortion(name) {
    const i = cooked.children.length;
    if (i >= 12) return;
    const piece = new Group();
    const angle = i * 2.399;
    const radius = Math.sqrt(i) * .14;
    piece.position.set(Math.cos(angle) * radius, 0, Math.sin(angle) * radius);
    makeFood(piece, name, i, .12);
    cooked.add(piece);
  }

  function turn(value, running) {
    level = value;
    heatOn = running;
  }

  function serve(ingredients, roasted) {
    configure("served", appliance, []);
    serving.clear();
    servingBoard.visible = roasted;
    const count = Math.min(12, ingredients.length * 3);
    for (let i = 0; i < count; i++) {
      const garnish = new Group();
      const angle = i * 2.399;
      const radius = Math.sqrt(i / count) * .76;
      garnish.position.set(Math.cos(angle) * radius, .33, Math.sin(angle) * radius);
      serving.add(garnish);
      makeFood(garnish, ingredients[i % ingredients.length], i, .16);
    }
  }

  function setLabel(text) {
    actionLabel.hidden = !text;
    actionLabel.textContent = text;
  }

  const events = new AbortController();
  const { signal } = events;
  canvas.addEventListener("webglcontextlost", event => { event.preventDefault(); onLost(); }, { signal, once: true });
  canvas.addEventListener("pointerdown", event => {
    if (pointer) return;
    const entry = mode === "skill" ? null : getObject(event);
    pointer = { id: event.pointerId, x: event.clientX, y: event.clientY, entry,
      origin: entry?.object.parent === items ? entry.object.position.clone() : null };
    canvas.setPointerCapture(event.pointerId);
  }, { signal });
  canvas.addEventListener("pointermove", event => {
    if (pointer?.id !== event.pointerId) {
      canvas.style.cursor = getObject(event) ? "pointer" : "grab";
      return;
    }
    const delta = event.clientX - pointer.x;
    if (mode !== "skill" && !pointer.entry && !reducedMotion) aim = Math.max(-.52, Math.min(.52, .12 + delta * .0036));
    if (pointer.origin && Math.hypot(delta, event.clientY - pointer.y) > 12) {
      pointRay(event);
      const distance = (.43 - ray.ray.origin.y) / ray.ray.direction.y;
      ray.ray.at(distance, pointer.entry.object.position);
    }
    canvas.style.cursor = "grabbing";
  }, { signal });
  canvas.addEventListener("pointerup", event => {
    if (pointer?.id !== event.pointerId) return;
    const { entry, x, y, origin } = pointer;
    if (origin) entry.object.position.copy(origin);
    pointer = null;
    const moved = Math.hypot(event.clientX - x, event.clientY - y) > 12;
    if (mode === "skill" || (mode === "events" && entry?.id === "station" && moved)) {
      (mode === "skill" ? ingredients : cooked).getWorldPosition(point);
      const center = project(point);
      const bounds = canvas.getBoundingClientRect();
      const dx = event.clientX - x, dy = event.clientY - y;
      const length = Math.hypot(dx, dy);
      if (length < 24) return;
      const t = Math.max(0, Math.min(1, ((center.x + bounds.left - x) * dx + (center.y + bounds.top - y) * dy) / (length * length)));
      if (Math.hypot(x + dx * t - center.x - bounds.left, y + dy * t - center.y - bounds.top) < Math.max(47, width * .105)) {
        onAction("gesture", { dx, dy });
      }
      return;
    }
    if (!entry?.enabled) return;
    if (!moved || (entry.id !== "station" && entry.id !== "scale" && ["scale", "station"].includes(getObject(event, true)?.id))) {
      onAction(entry.id, moved);
    }
  }, { signal });
  function cancelDrag() {
    if (pointer?.origin) pointer.entry.object.position.copy(pointer.origin);
    pointer = null;
  }
  canvas.addEventListener("pointercancel", cancelDrag, { signal });
  canvas.addEventListener("lostpointercapture", cancelDrag, { signal });

  const observer = new ResizeObserver(resize);
  observer.observe(view);
  resize();

  function render(now) {
    onFrame(now);
    azimuth = reducedMotion ? aim : azimuth + (aim - azimuth) * .12;
    camera.position.set(Math.sin(azimuth) * 10, 8.7, Math.cos(azimuth) * 10);
    camera.lookAt(0, .57, .12);
    camera.updateMatrixWorld();
    if (mode === "skill") {
      const travel = Math.max(0, Math.min(1, (now - skillAt) / 410));
      const stroke = reducedMotion ? 0 : Math.sin(travel * Math.PI);
      const lift = skillKind === "flip" ? stroke * .58 : 0;
      tool.position.x = .43 - stroke * .52;
      tool.rotation.x = -stroke * .52;
      tool.rotation.y = ["mix", "stir"].includes(skillKind) ? stroke * 1.8 : 0;
      ingredients.rotation.y = ["mix", "stir"].includes(skillKind) ? skillCount * .66 + stroke * .6 : 0;
      ingredients.position.y = (["cut", "press", "mix"].includes(skillKind) ? .63 : 1.28) + lift;
    }
    if (mode === "events") {
      const travel = Math.min(1, Math.max(0, (now - mixingAt) / 480));
      const stroke = reducedMotion ? 0 : Math.sin(travel * Math.PI);
      cooked.rotation.y = stroke * .52;
      for (const [i, piece] of cooked.children.entries()) {
        piece.position.y = stroke * (mixingKind === "flip" ? .45 + i * .019 : .06 + i * .007);
      }
    }
    scene.updateMatrixWorld();
    for (const { anchor, control } of active) {
      const position = project(point.copy(anchor));
      control.style.left = `${position.x}px`;
      control.style.top = `${position.y}px`;
    }
    for (let i = 0; i < flames.length; i++) {
      const flame = flames[i];
      const visible = i < 4 + level * 3 && level > 0;
      flame.visible = visible;
      if (visible) {
        const wave = reducedMotion ? 0 : Math.sin(now * .016 + i * 2.5) * .075;
        flame.scale.y = (heatOn ? .24 : .14) + level * .068 + wave;
        flame.position.y = flame.scale.y * .20;
      }
    }
    fireLight.intensity = level * (heatOn ? 2.3 : .5);
    ovenGlow.material.emissiveIntensity = level * (heatOn ? .55 : .12);
    knob.rotation.z = -level * .65;
    dial.rotation.z = -level * .65;
    for (const [i, vapor] of steam.entries()) {
      const t = reducedMotion ? i / steam.length : (now / 1500 + i / steam.length) % 1;
      vapor.visible = (heatOn && appliance !== "oven" && appliance !== "prep") || mode === "served";
      vapor.position.set(Math.sin(i * 2.5 + t) * .47, (mode === "served" ? .55 : 1.2) + t * 1.04, -.1 + Math.cos(i * 3) * .32);
      vapor.scale.setScalar(.067 + t * .17);
      vapor.material.opacity = Math.sin(t * Math.PI) * .27;
    }
    for (const animation of fx) {
      const t = Math.min(1, (now - animation.at) / 540);
      animation.object.position.lerpVectors(animation.from, animation.to, t);
      animation.object.position.y += Math.sin(t * Math.PI) * .93;
      animation.object.rotation.z = t * 2;
      if (t >= 1) transient.remove(animation.object);
    }
    fx = fx.filter(animation => animation.object.parent);
    renderer.render(scene, camera);
    frame = requestAnimationFrame(render);
  }
  frame = requestAnimationFrame(render);

  function dispose() {
    cancelAnimationFrame(frame);
    observer.disconnect();
    events.abort();
    for (const material of materials.values()) material.dispose();
    for (const geometry of parts) geometry.dispose();
    for (const particle of steam) particle.material.dispose();
    ovenGlow.material.dispose();
    halo.material.dispose();
    renderer.dispose();
    renderer.forceContextLoss();
    canvas.remove();
  }

  return { configure, select, markUsed, setSample, motion, addPortion, stirCook, turn, serve, setLabel, skill, skillMove, dispose };
}
