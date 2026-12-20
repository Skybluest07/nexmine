import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const webIndex = path.join(rootDir, "apps/web/dist/index.html");
const adminIndex = path.join(rootDir, "apps/admin/dist/index.html");
const apiEntry = path.join(rootDir, "apps/api/dist/index.js");

function runBuild(scriptName) {
  return new Promise((resolve, reject) => {
    const child = spawn("npm", ["run", scriptName], {
      cwd: rootDir,
      stdio: "inherit",
      env: process.env,
    });
    child.on("error", reject);
    child.on("exit", (code) => {
      if (code === 0) resolve();
      else reject(new Error(`${scriptName} exited with code ${code}`));
    });
  });
}

async function main() {
  const missingBuilds = [];
  if (!fs.existsSync(webIndex)) missingBuilds.push("build:web");
  if (!fs.existsSync(adminIndex)) missingBuilds.push("build:admin");
  if (!fs.existsSync(apiEntry)) missingBuilds.push("build:api");

  if (missingBuilds.length > 0) {
    console.log(`[dev] Building missing bundles in parallel: ${missingBuilds.join(", ")}`);
    await Promise.all(missingBuilds.map((s) => runBuild(s)));
  }

  // Preview runtime sets PORT=8080 for nginx; bind the app server directly to PORT=3000 in-process.
  process.env.PORT = "3000";
  await import(pathToFileURL(apiEntry).href);
}

main().catch((err) => {
  console.error("[dev] Failed to start server:", err);
  process.exit(1);
});
