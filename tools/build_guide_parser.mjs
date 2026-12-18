// Only needed to rebuild the checked-in browser module. From the repo root:
// npm install --prefix runtime/openui --ignore-scripts --no-audit --no-fund --save-exact @openuidev/lang-core@1.3.1 zod@4.6.7 rollup@4.59.0 esbuild@0.27.4
// node tools/build_guide_parser.mjs
// Reference implementation: https://github.com/thesysdev/open-intelligent-ui
import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { rollup } from "../runtime/openui/node_modules/rollup/dist/es/rollup.js";
import esbuild from "../runtime/openui/node_modules/esbuild/lib/main.js";

const modules = new URL("../runtime/openui/node_modules/", import.meta.url);
const assets = new URL("../web/assets/", import.meta.url);
const paths = new Map([
  ["@openuidev/lang-core", "@openuidev/lang-core/dist/index.mjs"],
  ["zod/v4", "zod/v4/index.js"],
  ["zod/v4/core", "zod/v4/core/index.js"],
]);
const bundle = await rollup({
  input: "guide-entry",
  treeshake: "smallest",
  plugins: [{
    name: "guide-entry",
    resolveId(id) {
      if (id === "guide-entry") return id;
      if (paths.has(id)) return fileURLToPath(new URL(paths.get(id), modules));
    },
    load(id) {
      if (id === "guide-entry") return 'export { createStreamingParser } from "@openuidev/lang-core";';
    },
  }],
});
const { output } = await bundle.generate({ format: "esm" });
await bundle.close();
if (output.length !== 1 || output[0].imports.length || output[0].dynamicImports.length) {
  throw new Error("Parser build must be self-contained");
}
const { code } = await esbuild.transform(output[0].code, { format: "esm", minify: true });
if (/\b(?:fetch|eval)\(|new Function\(/.test(code)) throw new Error("Expected an offline parser");
const header = "/*! @openuidev/lang-core 1.3.1 and zod 4.6.7 | MIT | see guide-parser.LICENSE.txt */";
const licenses = await Promise.all(["@openuidev/lang-core", "zod"].map(async name =>
  (await readFile(new URL(name + "/LICENSE", modules), "utf8")).trim()));
await writeFile(new URL("guide-parser.js", assets), header + "\n" + code);
await writeFile(new URL("guide-parser.LICENSE.txt", assets), licenses.join("\n\n") + "\n");
