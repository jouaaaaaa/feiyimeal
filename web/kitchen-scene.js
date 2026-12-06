import {
  AmbientLight, BoxGeometry, ConeGeometry, CylinderGeometry, DirectionalLight, Group,
  Mesh, MeshStandardMaterial, OrthographicCamera, PointLight, Raycaster,
  Scene, SphereGeometry, SRGBColorSpace, TorusGeometry, Vector2, Vector3, WebGLRenderer,
} from "./assets/three-kitchen.js";
import { createCanvasRenderer } from "./kitchen-canvas.js";
import { stationNames } from "./workshop-tools.js";
import { workshopModels } from "./workshop-models.js";

const ink = 0x272221;
const copper = 0xb76d3c;
const ivory = 0xf3d6a2;
const jade = 0x477e71;


function ingredientStyle(name, index) {
  if (/茶叶|干茶|鲜叶|青锅叶|茶料|龙井/.test(name)) return [0x627a3c, "leaf"];
  if (/米粉|面条|拉面|粉条|粉丝/.test(name)) return [0xefce92, "strand"];
  if (/茶汤/.test(name)) return [0xb08339, "liquid"];
  if (/蚝|海参|鳜鱼/.test(name)) return [0xbbba9c, "slice"];
  if (/花生/.test(name)) return [0xbf7350, "grain"];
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

export function createKitchenScene(view, onAction, onLost) {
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
  const steamer = new Group();
  const oven = new Group();
  const board = new Group();
  const plate = new Group();
  kitchen.add(scale, stove);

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

  disc(steamer, flat, 0xc38d48, 0, .89, -.1, .98, .76);
  rim(steamer, ivory, 0, 1.26, -.1, .94);
  const steamLid = new Group();
  steamer.add(steamLid);
  disc(steamLid, bowl, 0xe2ab5b, 0, 1.32, -.1, 1, .13).rotation.z = Math.PI;
  disc(steamLid, flat, copper, 0, 1.47, -.1, .16, .15);
  for (const y of [.66, .88, 1.13]) rim(steamer, 0xa46635, 0, y, -.1, .95);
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
  const cleaver = new Group();
  board.add(cleaver);
  cleaver.position.set(.72, .62, .03);
  cleaver.rotation.y = -.26;
  box(cleaver, 0x4b3326, .36, .011, 0, .44, .13, .13);
  box(cleaver, 0xb4bdab, -.04, -.091, 0, .52, .23, .062);

  disc(plate, bowl, 0xb5c596, 0, .16, 0, 1.25, .17);
  rim(plate, jade, 0, .254, 0, 1.12);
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

  const cooked = new Group();
  kitchen.add(cooked);
  let active = [];
  let fx = [];
  let mode = "amount";
  let appliance = "wok";
  let level = 0;
  let mixingKind, mixingAt = -Infinity;
  let heatOn = false;
  let manualHeat = false;
  let pointer;
  let width = 0;
  let height = 0;
  let frame;
  let aim = .12;
  let azimuth = aim;

  const models = workshopModels({ Group, box, disc, rim, mesh, flat, bowl, ball, cone,
    originals: { wok, oven, steamer, steamLid, board, cleaver, plate } });
  const equipment = Object.fromEntries(Object.entries(models).map(([id, model]) => [id, model.object]));
  kitchen.add(...new Set(Object.values(equipment)));
  let activeModel, hotEffect = false;
  const utensil = new Group();
  const drip = new Group();
  transient.add(utensil, drip);
  box(utensil, 0xac6e3b, .45, .14, .19, .94, .085, .10).rotation.y = -.46;
  mesh(utensil, ball, copper, [0, .08, 0], [.24, .058, .16]);
  disc(drip, flat, 0xc5944f, 0, .04, 0, .09, .11);
  let smoke = false;
  const labels = view.querySelector(".kitchen-pins");

  function makeFood(group, name, index, spread = .34) {
    const [color, shape] = ingredientStyle(name, index);
    if (shape === "liquid") {
      disc(group, flat, color, 0, .03, 0, spread * .96, .05);
      return;
    }
    const count = shape === "grain" || shape === "leaf" ? 12 : 6;
    for (let i = 0; i < count; i++) {
      const a = i * 2.399;
      const r = Math.sqrt(i / count) * spread;
      const size = shape === "grain" ? .055 : shape === "egg" ? .13 : .11;
      const object = mesh(group, shape === "cube" ? cube : ball, color,
        [Math.cos(a) * r, .03 + (i % 3) * size * .45, Math.sin(a) * r],
        [size * (shape === "strand" ? 2.6 : shape === "leaf" ? 1.65 : 1.35),
          size * (["slice", "strand", "leaf"].includes(shape) ? .34 : 1),
          size * (shape === "strand" ? .25 : shape === "leaf" ? .5 : .83)]);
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

  function configure(nextMode, nextAppliance, props, { burner = false, heated = false, manualHeat: manual = false, interactiveTool = true } = {}) {
    mode = nextMode;
    appliance = nextAppliance;
    activeModel = models[appliance];
    hotEffect = heated;
    manualHeat = manual;
    smoke = false;
    utensil.visible = drip.visible = false;
    level = 0;
    heatOn = false;
    clearEffects();
    for (const entry of active) {
      if (entry.object.parent === items) items.remove(entry.object);
      entry.control.remove();
    }
    active = [];
    scale.visible = mode === "amount";
    cooked.clear();
    cooked.rotation.y = 0;
    mixingAt = -Infinity;
    cooked.visible = mode === "events";
    const ovenTool = ["oven", "hangoven", "closedoven", "breadoven"].includes(appliance);
    const onCounter = !burner && ["stockpot", "skillet", "saucepot", "claypot", "wok", "griddle", "copperpot"].includes(appliance);
    cooked.position.set(0, (activeModel?.height ?? .6) - (onCounter ? .44 : 0), ovenTool ? .77 : -.1);
    Object.values(equipment).forEach(object => { object.visible = false; });
    stove.visible = false;
    if (mode === "events") {
      const object = equipment[appliance];
      object.visible = true;
      object.position.y = onCounter ? -.44 : 0;
      object.rotation.set(0, 0, 0);
      if (activeModel.moving) activeModel.moving.position.copy(activeModel.resting);
      stove.visible = burner;
      if (interactiveTool || props.length) {
        interactive("station", stationNames[appliance], object, new Vector3(-1.52, 1.15, .63), interactiveTool);
        if (!interactiveTool) active.at(-1).control.hidden = true;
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

  function perform(kind) {
    mixingKind = kind;
    mixingAt = performance.now();
    smoke = hotEffect && ["steam", "simmer", "boil", "fry"].includes(kind);
    if (hotEffect && !manualHeat) turn(2, true);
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

  const events = new AbortController();
  const { signal } = events;
  canvas.addEventListener("webglcontextlost", event => { event.preventDefault(); onLost(); }, { signal, once: true });
  canvas.addEventListener("pointerdown", event => {
    if (pointer) return;
    const entry = getObject(event);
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
    if (!pointer.entry && !reducedMotion) aim = Math.max(-.52, Math.min(.52, .12 + delta * .0036));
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
    if (mode === "events" && entry?.id === "station" && moved) {
      cooked.getWorldPosition(point);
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
  let visible = true;
  function syncFrame() {
    if (visible && !document.hidden) {
      frame ??= requestAnimationFrame(render);
    } else if (frame !== undefined) {
      cancelAnimationFrame(frame);
      frame = undefined;
    }
  }
  const viewportObserver = "IntersectionObserver" in window ? new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    syncFrame();
  }) : null;
  viewportObserver?.observe(view);
  document.addEventListener("visibilitychange", syncFrame, { signal });

  function render(now) {
    frame = undefined;
    syncFrame();
    if (frame === undefined) return;
    azimuth = reducedMotion ? aim : azimuth + (aim - azimuth) * .12;
    camera.position.set(Math.sin(azimuth) * 10, 8.7, Math.cos(azimuth) * 10);
    camera.lookAt(0, .57, .12);
    camera.updateMatrixWorld();
    if (mode === "events") {
      const travel = Math.min(1, Math.max(0, (now - mixingAt) / 550));
      const stroke = reducedMotion ? 0 : Math.sin(travel * Math.PI);
      const kind = mixingKind;
      const worktop = equipment[appliance];
      const moving = activeModel.moving;
      const lateral = ["mix", "grind", "shake", "filter"].includes(kind);
      const lift = ["flip", "fry", "boil"].includes(kind);
      const compress = ["pound", "cut", "press", "knead"].includes(kind);
      cooked.rotation.y = lateral ? stroke * 1.15 : 0;
      worktop.rotation.z = (kind === "flip" || kind === "shake") ? stroke * .19 : 0;
      utensil.visible = stroke > .02 && (!moving || kind !== "cut") && ["mix", "brush", "cut"].includes(kind);
      utensil.position.copy(cooked.position);
      utensil.position.x = -.45 + travel * .91;
      utensil.position.y += kind === "cut" ? .35 - stroke * .28 : .18;
      utensil.rotation.y = kind === "cut" ? 1.4 : stroke * 1.7;
      drip.visible = stroke > .02 && ["pour", "filter", "simmer"].includes(kind);
      drip.position.copy(cooked.position);
      drip.position.y += .24 + .66 * (1 - travel);
      drip.scale.y = 1 + stroke * 4;
      if (moving) {
        moving.position.copy(activeModel.resting);
        moving.position.y += lift || kind === "steam" ? .49 * stroke : compress ? -.30 * stroke : 0;
        if (kind === "cut") moving.position.x -= stroke * .49;
        moving.position.x += kind === "roll" ? .69 * stroke : 0;
        moving.rotation.y = kind === "grind" ? stroke * 1.35 : 0;
        moving.rotation.z = kind === "filter" ? stroke * .21 : 0;
      }
      for (const [i, piece] of cooked.children.entries()) {
        piece.position.y = stroke * (lift ? .44 + i * .015 : 0);
        piece.scale.set(compress ? 1 + stroke * .22 : 1, compress ? 1 - stroke * .36 : 1, 1);
        if (["roll", "pull", "dry"].includes(kind)) piece.scale.x = 1 + stroke * .65;
        if (kind === "wrap") piece.scale.setScalar(1 - stroke * .35);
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
      vapor.visible = heatOn && smoke;
      vapor.position.set(Math.sin(i * 2.5 + t) * .47, cooked.position.y + .1 + t * 1.04, -.1 + Math.cos(i * 3) * .32);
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
  }
  syncFrame();

  function dispose() {
    cancelAnimationFrame(frame);
    observer.disconnect();
    viewportObserver?.disconnect();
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

  return { configure, select, markUsed, setSample, motion, addPortion, perform, turn, dispose };
}
