import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

const rootDir = process.cwd();
const viteBin = path.resolve(rootDir, "node_modules", "vite", "bin", "vite.js");

async function loadEsbuild() {
  try {
    return await import("esbuild");
  } catch {
    if (!existsSync(viteBin)) {
      throw new Error("Unable to locate esbuild for Electron bundling.");
    }
    const requireFromVite = createRequire(viteBin);
    return requireFromVite("esbuild");
  }
}

const esbuild = await loadEsbuild();

await Promise.all([
  esbuild.build({
    entryPoints: [path.resolve(rootDir, "electron/main.ts")],
    bundle: true,
    platform: "node",
    format: "cjs",
    target: "node20",
    outfile: path.resolve(rootDir, "dist-electron/main.cjs"),
    external: ["electron"],
  }),
  esbuild.build({
    entryPoints: [path.resolve(rootDir, "electron/preload.ts")],
    bundle: true,
    platform: "browser",
    format: "cjs",
    target: "chrome124",
    outfile: path.resolve(rootDir, "dist-electron/preload.cjs"),
    external: ["electron"],
  }),
]);

console.log("Built dist-electron/main.cjs and dist-electron/preload.cjs");
