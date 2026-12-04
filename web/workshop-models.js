// The work surface height and parts that move are part of each tool's model.
export function workshopModels({ Group, box, disc, rim, mesh, flat, bowl, ball, cone, originals }) {
  const clay = 0x924627;
  const wood = 0xc68849;
  const bamboo = 0xe1b25e;
  const steel = 0x9dada9;
  const iron = 0x393b36;
  const jade = 0x5c8d75;
  const cream = 0xf5d9a4;
  const models = {};

  function model(name, height, build) {
    const object = new Group();
    const moving = build(object);
    models[name] = { object, height, moving, resting: moving?.position.clone() };
  }

  function vessel(group, body, lining, y, radius, depth) {
    disc(group, bowl, body, 0, y, -.1, radius, depth);
    disc(group, flat, lining, 0, y + depth / 2, -.1, radius * .92, .025);
    rim(group, body, 0, y + depth / 2 + .015, -.1, radius * .94);
  }

  function handle(group, color, x, y, z, length) {
    return box(group, color, x, y, z, length, .14, .19);
  }

  function pestle(group, y) {
    const moving = new Group();
    group.add(moving);
    moving.position.y = y;
    mesh(moving, flat, wood, [.1, .44, -.11], [.14, .99, .14]).rotation.z = -.18;
    mesh(moving, ball, 0x8c592d, [0, -.02, -.11], [.23, .19, .22]);
    return moving;
  }

  function grid(group, count, color, height, span) {
    for (let i = -count; i <= count; i++) {
      const x = i * (span / (count + 1));
      const chord = 2 * Math.sqrt(span * span - x * x);
      box(group, color, x, height, -.1, .047, .044, chord);
      box(group, color, 0, height + .035, x - .1, chord, .044, .047);
    }
  }

  model("tray", .23, group => {
    vessel(group, bamboo, wood, .11, 1.37, .13);
    grid(group, 8, bamboo, .189, 1.20);
  });
  model("ironTea", .44, group => {
    vessel(group, iron, 0x34291e, .21, .88, .41);
    handle(group, iron, 1.08, .35, -.1, .64);
    return pestle(group, .69);
  });
  model("mortar", .47, group => {
    vessel(group, 0x888677, 0x4b514b, .23, .69, .45);
    disc(group, flat, 0x707369, 0, .064, -.1, .61, .10);
    return pestle(group, .67);
  });
  model("teaPan", .72, group => {
    vessel(group, iron, 0x57554b, .58, 1.34, .24);
    handle(group, wood, 1.55, .65, -.1, .51);
  });
  model("skillet", .73, group => {
    vessel(group, 0x2d3331, 0x494b42, .62, .96, .20);
    handle(group, 0x554136, 1.31, .67, -.10, .71);
  });
  model("griddle", .69, group => {
    disc(group, flat, iron, 0, .58, -.1, 1.40, .22);
    rim(group, steel, 0, .63, -.1, 1.34);
  });
  model("saucepot", 1.15, group => {
    vessel(group, steel, 0x545e5a, .81, .73, .65);
    handle(group, 0x513729, 1.08, .97, -.10, .91);
  });
  model("stockpot", 1.34, group => {
    vessel(group, steel, 0x424c49, .91, 1.02, .85);
    for (const x of [-1.08, 1.08]) handle(group, iron, x, 1.10, -.10, .38);
  });
  model("claypot", 1.08, group => {
    disc(group, ball, clay, 0, .69, -.1, .96, .94);
    vessel(group, clay, 0x412c23, .90, .83, .34);
    for (const x of [-.91, .91]) handle(group, clay, x, .85, -.1, .4);
  });
  model("copperpot", .93, group => {
    vessel(group, 0xc2773c, 0x8d512e, .68, 1.18, .47);
    disc(group, cone, 0xd59b55, 0, 1.13, -.45, .47, 1.35);
    rim(group, iron, 0, 1.59, -.45, .19);
  });
  model("basket", 1.13, group => {
    vessel(group, steel, 0x454c4b, .75, .89, .62);
    const lift = new Group();
    group.add(lift);
    disc(lift, bowl, 0x73796c, 0, 1.03, -.1, .73, .25);
    grid(lift, 7, steel, 1.12, .66);
    rim(lift, steel, 0, 1.17, -.1, .72);
    handle(lift, wood, 1.05, 1.17, -.1, 1);
    return lift;
  });
  model("strainer", .88, group => {
    vessel(group, cream, 0xa17b49, .19, .79, .36);
    const sieve = new Group();
    group.add(sieve);
    sieve.position.y = .83;
    rim(sieve, bamboo, 0, 0, -.1, .92);
    grid(sieve, 8, steel, -.04, .85);
    handle(sieve, wood, 1.12, .01, -.1, .65);
    return sieve;
  });
  model("cup", .47, group => {
    vessel(group, cream, 0x7f653b, .26, .64, .40);
    rim(group, jade, 0, .40, -.1, .62);
    disc(group, flat, jade, 0, .043, -.1, .42, .09);
  });
  model("bowl", .57, group => {
    vessel(group, jade, cream, .33, .88, .47);
    rim(group, cream, 0, .52, -.1, .82);
  });
  model("mixbowl", .62, group => {
    vessel(group, 0x54766d, 0x9aa992, .34, 1.14, .54);
    rim(group, cream, 0, .55, -.1, 1.07);
  });
  model("tin", .95, group => {
    vessel(group, 0x56775c, 0x434f3c, .48, .56, .89);
    rim(group, bamboo, 0, .84, -.1, .54);
    box(group, bamboo, 0, .48, .44, .33, .40, .025);
    disc(group, flat, 0x668e70, .92, .08, -.2, .6, .12);
  });
  model("jar", 1.04, group => {
    mesh(group, ball, 0x683e29, [0, .56, -.1], [.92, .56, .86]);
    vessel(group, clay, 0x44302a, .99, .59, .18);
    rim(group, bamboo, 0, .94, -.1, .57);
  });
  model("rack", .60, group => {
    for (const z of [-.75, .60]) box(group, wood, 0, .08, z, 2.4, .16, .20);
    for (let x = -1.05; x < 1.16; x += .28) {
      box(group, bamboo, x, .51, -.1, .14, .10, 1.44);
      for (const z of [-.75, .60]) box(group, wood, x, .29, z, .13, .47, .12);
    }
  });
  model("grill", .59, group => {
    box(group, iron, 0, .23, -.10, 2.63, .40, 1.72);
    box(group, 0x673527, 0, .45, -.10, 2.45, .035, 1.52);
    for (let i = -6; i <= 6; i++) box(group, steel, i * .19, .55, -.10, .049, .05, 1.69);
  });

  function oven(name, color, top, opening, hanging) {
    model(name, opening, group => {
      box(group, color, 0, top / 2, -.32, 2.58, top, 1.47);
      box(group, 0x33241e, 0, opening + .28, .425, 1.91, .91, .035);
      box(group, 0x82432d, 0, opening - .17, .50, 1.88, .13, .17);
      if (hanging) {
        box(group, steel, 0, opening + .72, .53, 1.70, .06, .05);
        for (const x of [-.61, 0, .61]) box(group, steel, x, opening + .57, .53, .04, .24, .04);
      } else {
        disc(group, flat, clay, 0, top + .04, -.27, .96, .16);
      }
    });
  }
  oven("breadoven", 0xa37549, 1.75, .72, false);
  oven("closedoven", 0x835443, 1.90, .81, false);
  oven("hangoven", 0x995839, 2.17, .90, true);

  model("mold", .30, group => {
    disc(group, flat, wood, 0, .18, -.1, .81, .32);
    for (let i = 0; i < 14; i++) {
      const angle = i * Math.PI / 7;
      disc(group, flat, 0x774029, .68 * Math.sin(angle), .35, .68 * Math.cos(angle) - .1, .09, .09);
    }
    handle(group, wood, 1.21, .22, -.10, .88);
  });
  model("tart", .21, group => {
    vessel(group, steel, 0x777e78, .13, .66, .14);
    for (let i = 0; i < 16; i++) {
      const angle = i * Math.PI / 8;
      disc(group, flat, steel, .66 * Math.sin(angle), .16, .66 * Math.cos(angle) - .1, .068, .1);
    }
  });
  model("loaf", .223, group => {
    box(group, steel, 0, .12, -.1, 1.94, .18, 1.23);
    for (const x of [-.92, .92]) box(group, iron, x, .23, -.1, .13, .24, 1.22);
    for (const z of [-.68, .48]) box(group, iron, 0, .23, z, 1.95, .24, .10);
  });
  model("leaf", .27, group => {
    for (const angle of [-.42, .42]) {
      const leaf = mesh(group, ball, 0x57763b, [angle, .14, -.10], [.70, .075, 1.26]);
      leaf.rotation.y = angle;
      box(group, 0x93ac57, angle, .215, -.10, .035, .015, 2).rotation.y = angle;
    }
  });
  model("rolling", .28, group => {
    box(group, wood, 0, .115, -.10, 2.51, .225, 1.52);
    const rollingPin = new Group();
    group.add(rollingPin);
    rollingPin.position.set(0, .50, .18);
    mesh(rollingPin, flat, wood, [0, 0, 0], [.17, 1.41, .17]).rotation.z = Math.PI / 2;
    handle(rollingPin, 0x8e5e3c, 0, 0, 0, 2.06);
    return rollingPin;
  });
  model("breadstamp", .28, group => {
    disc(group, flat, wood, 0, .13, -.1, .95, .25);
    const stamp = new Group();
    group.add(stamp);
    stamp.position.y = .54;
    disc(stamp, flat, bamboo, 0, 0, -.1, .45, .18);
    disc(stamp, flat, wood, 0, .21, -.1, .11, .34);
    for (let i = 0; i < 9; i++) {
      const angle = i * 2.4;
      box(stamp, steel, .31 * Math.sin(angle), -.14, .31 * Math.cos(angle) - .1, .03, .13, .03);
    }
    return stamp;
  });
  model("noodleKnife", .66, group => {
    box(group, wood, 0, .13, -.1, 2.12, .25, 1.30);
    box(group, wood, -.10, .41, -.17, 1.22, .38, .79).rotation.z = -.15;
    const knife = new Group();
    group.add(knife);
    knife.position.set(.47, .76, .12);
    box(knife, steel, 0, 0, 0, .48, .072, .65).rotation.y = -.55;
    handle(knife, iron, .37, .03, .18, .38);
    return knife;
  });
  model("scissors", .43, group => {
    vessel(group, jade, cream, .25, .85, .36);
    const shear = new Group();
    group.add(shear);
    shear.position.set(.39, .71, -.03);
    for (const angle of [-.37, .37]) {
      box(shear, steel, angle * .42, 0, -.15, .081, .065, .52).rotation.y = angle;
      rim(shear, iron, angle, 0, .28, .16);
    }
    return shear;
  });
  model("mill", .75, group => {
    disc(group, flat, 0x6e766a, 0, .20, -.1, 1.06, .39);
    const stone = new Group();
    group.add(stone);
    disc(stone, flat, 0x8b8e83, 0, .57, -.1, .92, .34);
    disc(stone, flat, iron, 0, .75, -.28, .22, .04);
    box(stone, wood, .76, .79, -.1, .19, .2, .17);
    handle(stone, wood, 1.19, .91, -.1, .87);
    return stone;
  });
  model("noodlePress", 1.13, group => {
    for (const x of [-.89, .89]) box(group, wood, x, .58, -.1, .16, 1.13, .57);
    disc(group, bowl, bamboo, 0, .96, -.1, .74, .34);
    grid(group, 6, wood, 1.12, .66);
    return pestle(group, 1.31);
  });
  model("soyPress", .65, group => {
    box(group, wood, 0, .12, -.1, 2.08, .23, 1.48);
    for (const x of [-.80, .80]) box(group, wood, x, .43, -.1, .13, .63, 1.14);
    for (const z of [-.66, .46]) box(group, bamboo, 0, .31, z, 1.72, .42, .12);
    const plank = new Group();
    group.add(plank);
    plank.position.y = .76;
    box(plank, cream, 0, 0, -.1, 1.53, .12, .98);
    box(plank, wood, 0, .13, -.1, 1.98, .16, .21);
    return plank;
  });

  for (const [name, height, object, moving] of [
    ["wok", 1.05, originals.wok], ["oven", .94, originals.oven],
    ["steamer", 1.56, originals.steamer, originals.steamLid], ["board", .37, originals.board, originals.cleaver],
    ["plate", .29, originals.plate],
  ]) {
    models[name] = { object, height, moving, resting: moving?.position.clone() };
  }
  return models;
}
