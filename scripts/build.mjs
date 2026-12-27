import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

const rootDir = process.cwd();
const buildEnv = {
  ...process.env,
  NODE_ENV: "production",
};

const viteBin = path.resolve(rootDir, "node_modules", "vite", "bin", "vite.js");
if (!existsSync(viteBin)) {
  console.error("Missing Vite binary at node_modules/vite/bin/vite.js");
  process.exit(1);
}

const viteResult = spawnSync(process.execPath, [viteBin, "build"], {
  cwd: rootDir,
  env: buildEnv,
  stdio: "inherit",
});

if (viteResult.error) {
  console.error("Failed to launch Vite build:", viteResult.error);
  process.exit(1);
}

if (viteResult.status !== 0) {
  process.exit(viteResult.status ?? 1);
}

async function loadEsbuild() {
  try {
    return await import("esbuild");
  } catch {
    const requireFromVite = createRequire(viteBin);
    return requireFromVite("esbuild");
  }
}

try {
  const esbuild = await loadEsbuild();
  await esbuild.build({
    entryPoints: [path.resolve(rootDir, "src/lib/live-relay.server.ts")],
    bundle: true,
    platform: "node",
    format: "esm",
    outfile: path.resolve(rootDir, ".output/live-relay.mjs"),
    packages: "external",
  });
} catch (err) {
  console.error("Failed to bundle live voice relay:", err);
  process.exit(1);
}

const requiredOutputs = [
  path.resolve(rootDir, ".output/server/index.mjs"),
  path.resolve(rootDir, ".output/live-relay.mjs"),
  path.resolve(rootDir, ".output/public"),
];

for (const outputPath of requiredOutputs) {
  if (!existsSync(outputPath)) {
    console.error(`Build completed but expected output is missing: ${outputPath}`);
    process.exit(1);
  }
}
