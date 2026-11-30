import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import { app } from "electron";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const resourcesDir = path.resolve(__dirname, "..");
const asarPath = fs.existsSync(path.join(resourcesDir, "_app.asar"))
  ? path.join(resourcesDir, "_app.asar")
  : path.join(resourcesDir, "app.asar");
const metaPath = path.join(__dirname, "mod-meta.json");

function resolveModRoot() {
  if (process.env.TYPE_MOD_DIR && fs.existsSync(process.env.TYPE_MOD_DIR)) {
    return path.resolve(process.env.TYPE_MOD_DIR);
  }
  try {
    const meta = JSON.parse(fs.readFileSync(metaPath, "utf8"));
    if (meta?.modRoot && fs.existsSync(meta.modRoot)) {
      return path.resolve(meta.modRoot);
    }
  } catch {
  }
  const sibling = path.resolve(resourcesDir, "..", "..", "mod-src");
  if (fs.existsSync(sibling)) return sibling;
  return null;
}

const modRoot = resolveModRoot();

if (modRoot) {
  try {
    const modEntry = path.join(modRoot, "main", "index.mjs");
    if (fs.existsSync(modEntry)) {
      const mod = await import(pathToFileURL(modEntry).href);
      if (typeof mod.bootstrap === "function") {
        await mod.bootstrap({
          modRoot,
          resourcesDir,
          asarPath,
          stubDir: __dirname
        });
      }
    } else {
      console.error("[TypeMod] Entry not found:", modEntry);
    }
  } catch (err) {
    console.error("[TypeMod] Failed to initialize mod (continuing with stock app):", err);
  }
} else {
  console.warn("[TypeMod] Mod directory not found; booting stock Type");
}

// Point Electron's app path back to the untouched original _app.asar before booting it.
const asarPkgPath = path.join(asarPath, "package.json");
const asarPkg = JSON.parse(fs.readFileSync(asarPkgPath, "utf8"));
if (typeof app.setAppPath === "function") {
  app.setAppPath(asarPath);
}
if (typeof app.setVersion === "function" && typeof asarPkg.version === "string") {
  app.setVersion(asarPkg.version);
}

const originalMain = path.join(asarPath, asarPkg.main || "main.js");
if (asarPkg.type === "module" || originalMain.endsWith(".mjs")) {
  await import(pathToFileURL(originalMain).href);
} else {
  const requireFromAsar = createRequire(asarPkgPath);
  requireFromAsar(originalMain);
}
