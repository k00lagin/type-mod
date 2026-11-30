import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MOD_ROOT = path.resolve(__dirname, "..");
const DEFAULT_APP_DIR = path.resolve(MOD_ROOT, "..", "app");

function parseArgs(argv) {
  const args = argv.slice(2);
  const command = args[0] || "status";
  let appDir = DEFAULT_APP_DIR;
  for (let i = 1; i < args.length; i++) {
    if ((args[i] === "--app" || args[i] === "-a") && args[i + 1]) {
      appDir = path.resolve(args[++i]);
    }
  }
  return { command, appDir };
}

/**
 * Zero-dependency ASAR reader for a single top-level file (e.g. "package.json").
 * ASAR layout: 4x uint32LE Pickle header + UTF-8 JSON index + raw file payload.
 */
function readAsarFile(asarPath, fileName) {
  const fd = fs.openSync(asarPath, "r");
  try {
    const prefix = Buffer.alloc(16);
    fs.readSync(fd, prefix, 0, 16, 0);
    const headerSize = prefix.readUInt32LE(4);
    const jsonSize = prefix.readUInt32LE(12);
    const headerBuf = Buffer.alloc(jsonSize);
    fs.readSync(fd, headerBuf, 0, jsonSize, 16);
    const header = JSON.parse(headerBuf.toString("utf8"));

    const parts = fileName.replace(/\\/g, "/").split("/").filter(Boolean);
    let node = header;
    for (const part of parts) {
      if (!node?.files?.[part]) {
        throw new Error(`File "${fileName}" not found in ${asarPath}`);
      }
      node = node.files[part];
    }

    const payloadStart = 8 + headerSize;
    const offset = payloadStart + Number(node.offset);
    const size = Number(node.size);
    const content = Buffer.alloc(size);
    fs.readSync(fd, content, 0, size, offset);
    return content.toString("utf8");
  } finally {
    fs.closeSync(fd);
  }
}

const FUSE_SENTINEL = Buffer.from("dL7pKGdnNz796PbbjQWNKmHXBZaB9tsX", "ascii");
const FUSE_INDEX_ASAR_INTEGRITY = 4; // EnableEmbeddedAsarIntegrityValidation
const FUSE_INDEX_ONLY_ASAR = 5; // OnlyLoadAppFromAsar
const FUSE_DISABLED = 0x30; // '0'
const FUSE_ENABLED = 0x31; // '1'

function getPaths(appDir) {
  const resourcesDir = path.join(appDir, "resources");
  const asarPath = path.join(resourcesDir, "app.asar");
  const movedAsarPath = path.join(resourcesDir, "_app.asar");
  const unpackedPath = path.join(resourcesDir, "app.asar.unpacked");
  const movedUnpackedPath = path.join(resourcesDir, "_app.asar.unpacked");
  const stubDir = path.join(resourcesDir, "app");
  const exePath = path.join(appDir, "Type.exe");
  const exeBackupPath = path.join(appDir, "Type.exe.orig");
  return {
    resourcesDir,
    asarPath,
    movedAsarPath,
    unpackedPath,
    movedUnpackedPath,
    stubDir,
    exePath,
    exeBackupPath
  };
}

function readElectronFuses(exePath) {
  if (!fs.existsSync(exePath)) return null;
  const buf = fs.readFileSync(exePath);
  const idx = buf.indexOf(FUSE_SENTINEL);
  if (idx === -1) return null;
  const version = buf[idx + FUSE_SENTINEL.length];
  const count = buf[idx + FUSE_SENTINEL.length + 1];
  if (version !== 1 || count <= FUSE_INDEX_ONLY_ASAR) return null;
  const baseOffset = idx + FUSE_SENTINEL.length + 2;
  return {
    baseOffset,
    asarIntegrityOffset: baseOffset + FUSE_INDEX_ASAR_INTEGRITY,
    onlyAsarOffset: baseOffset + FUSE_INDEX_ONLY_ASAR,
    asarIntegrityEnabled: buf[baseOffset + FUSE_INDEX_ASAR_INTEGRITY] === FUSE_ENABLED,
    onlyAsarEnabled: buf[baseOffset + FUSE_INDEX_ONLY_ASAR] === FUSE_ENABLED
  };
}

function patchElectronFuses(exePath, exeBackupPath) {
  const info = readElectronFuses(exePath);
  if (!info) {
    console.warn(`[TypeMod] Warning: Electron fuse sentinel not found in ${exePath}`);
    return { patched: false, alreadyPatched: false };
  }

  if (!info.asarIntegrityEnabled && !info.onlyAsarEnabled) {
    return { patched: false, alreadyPatched: true };
  }

  // Backup the pristine signed executable before flipping the 2 fuse bytes.
  // If an upstream update replaced Type.exe, refresh Type.exe.orig with the new original.
  fs.copyFileSync(exePath, exeBackupPath);

  const fd = fs.openSync(exePath, "r+");
  try {
    const offByte = Buffer.from([FUSE_DISABLED]);
    if (info.asarIntegrityEnabled) {
      fs.writeSync(fd, offByte, 0, 1, info.asarIntegrityOffset);
    }
    if (info.onlyAsarEnabled) {
      fs.writeSync(fd, offByte, 0, 1, info.onlyAsarOffset);
    }
  } finally {
    fs.closeSync(fd);
  }

  return { patched: true, alreadyPatched: false };
}

function restoreElectronExecutable(exePath, exeBackupPath) {
  if (!fs.existsSync(exeBackupPath)) return false;
  fs.rmSync(exePath, { force: true });
  fs.renameSync(exeBackupPath, exePath);
  return true;
}

function install(appDir) {
  const {
    asarPath,
    movedAsarPath,
    unpackedPath,
    movedUnpackedPath,
    stubDir,
    exePath,
    exeBackupPath
  } = getPaths(appDir);

  // Electron resolves resources/app.asar BEFORE resources/app/.
  // Just like Vencord / MultiToolMod, rename app.asar -> _app.asar
  // (and app.asar.unpacked -> _app.asar.unpacked) without modifying a single byte inside the archive.
  if (fs.existsSync(asarPath) && fs.existsSync(movedAsarPath)) {
    // An upstream update likely placed a fresh app.asar alongside our old _app.asar: replace _app.asar.
    fs.rmSync(movedAsarPath, { force: true });
    fs.renameSync(asarPath, movedAsarPath);
    if (fs.existsSync(unpackedPath)) {
      if (fs.existsSync(movedUnpackedPath)) fs.rmSync(movedUnpackedPath, { recursive: true, force: true });
      fs.renameSync(unpackedPath, movedUnpackedPath);
    }
  } else if (fs.existsSync(asarPath)) {
    fs.renameSync(asarPath, movedAsarPath);
    if (fs.existsSync(unpackedPath) && !fs.existsSync(movedUnpackedPath)) {
      fs.renameSync(unpackedPath, movedUnpackedPath);
    }
  } else if (!fs.existsSync(movedAsarPath)) {
    throw new Error(`Original app.asar not found at: ${asarPath}`);
  }

  const fuseResult = patchElectronFuses(exePath, exeBackupPath);

  const origPkg = JSON.parse(readAsarFile(movedAsarPath, "package.json"));
  fs.mkdirSync(stubDir, { recursive: true });

  const stubPkg = {
    name: origPkg.name || "open-whispr",
    private: true,
    version: origPkg.version || "4.0.0",
    type: "module",
    description: "TypeMod zero-touch bootstrap stub",
    main: "./loader.mjs"
  };

  fs.writeFileSync(
    path.join(stubDir, "package.json"),
    JSON.stringify(stubPkg, null, 2) + "\n",
    "utf8"
  );

  fs.copyFileSync(
    path.join(MOD_ROOT, "stub", "loader.mjs"),
    path.join(stubDir, "loader.mjs")
  );

  const meta = {
    schemaVersion: 1,
    modRoot: MOD_ROOT,
    installedAt: new Date().toISOString(),
    targetAppVersion: origPkg.version || "unknown",
    fusesPatched: fuseResult.patched || fuseResult.alreadyPatched
  };
  fs.writeFileSync(
    path.join(stubDir, "mod-meta.json"),
    JSON.stringify(meta, null, 2) + "\n",
    "utf8"
  );

  console.log(`[TypeMod] Installed stub into: ${stubDir}`);
  console.log(`[TypeMod] Linked mod root:     ${MOD_ROOT}`);
  console.log(`[TypeMod] Synced app version:  ${stubPkg.version}`);
  if (fuseResult.patched) {
    console.log(`[TypeMod] Flipped Electron fuses in Type.exe (OnlyLoadAppFromAsar=0, AsarIntegrity=0).`);
    console.log(`[TypeMod] Original signed binary backed up to: ${exeBackupPath}`);
  } else if (fuseResult.alreadyPatched) {
    console.log(`[TypeMod] Electron fuses in Type.exe already configured.`);
  }
  console.log(`[TypeMod] Original archive moved to _app.asar (100% untouched).`);
}

function uninstall(appDir) {
  const {
    asarPath,
    movedAsarPath,
    unpackedPath,
    movedUnpackedPath,
    stubDir,
    exePath,
    exeBackupPath
  } = getPaths(appDir);

  if (fs.existsSync(stubDir)) {
    const metaPath = path.join(stubDir, "mod-meta.json");
    if (!fs.existsSync(metaPath)) {
      throw new Error(`Refusing to remove ${stubDir}: mod-meta.json not found (not created by TypeMod).`);
    }
    fs.rmSync(stubDir, { recursive: true, force: true });
    console.log(`[TypeMod] Removed stub from: ${stubDir}`);
  }
  if (fs.existsSync(movedAsarPath) && !fs.existsSync(asarPath)) {
    fs.renameSync(movedAsarPath, asarPath);
    console.log(`[TypeMod] Restored _app.asar -> app.asar`);
  }
  if (fs.existsSync(movedUnpackedPath) && !fs.existsSync(unpackedPath)) {
    fs.renameSync(movedUnpackedPath, unpackedPath);
    console.log(`[TypeMod] Restored _app.asar.unpacked -> app.asar.unpacked`);
  }
  if (restoreElectronExecutable(exePath, exeBackupPath)) {
    console.log(`[TypeMod] Restored original signed Type.exe from Type.exe.orig`);
  }
}

function status(appDir) {
  const { asarPath, movedAsarPath, stubDir, exePath, exeBackupPath } = getPaths(appDir);
  const activeAsar = fs.existsSync(movedAsarPath) ? movedAsarPath : fs.existsSync(asarPath) ? asarPath : null;
  const stubExists = fs.existsSync(path.join(stubDir, "loader.mjs"));
  const metaPath = path.join(stubDir, "mod-meta.json");
  const fuses = readElectronFuses(exePath);

  let asarVersion = "missing";
  if (activeAsar) {
    try {
      asarVersion = JSON.parse(readAsarFile(activeAsar, "package.json")).version;
    } catch {
      asarVersion = "unreadable";
    }
  }

  let meta = null;
  if (fs.existsSync(metaPath)) {
    try {
      meta = JSON.parse(fs.readFileSync(metaPath, "utf8"));
    } catch {
    }
  }

  const fusesReady = !fuses || (!fuses.onlyAsarEnabled && !fuses.asarIntegrityEnabled);
  const isActive = stubExists && fs.existsSync(movedAsarPath) && !fs.existsSync(asarPath) && fusesReady;

  console.log(`App directory:   ${appDir}`);
  console.log(`Archive:         ${activeAsar ? `${path.basename(activeAsar)} (v${asarVersion})` : "MISSING"}`);
  if (fuses) {
    console.log(
      `Electron fuses:  OnlyLoadAppFromAsar=${fuses.onlyAsarEnabled ? "ON" : "OFF"}, AsarIntegrity=${fuses.asarIntegrityEnabled ? "ON" : "OFF"}${fs.existsSync(exeBackupPath) ? " (backup: Type.exe.orig)" : ""}`
    );
  }
  console.log(
    `Mod status:      ${
      isActive
        ? "ACTIVE"
        : stubExists && !fusesReady
          ? "STUB PRESENT BUT Type.exe FUSES BLOCK IT (run install-mod)"
          : stubExists
            ? "STUB PRESENT BUT app.asar SHADOWS IT (run install-mod)"
            : "NOT INSTALLED"
    }`
  );
  if (meta) {
    console.log(`Mod root:        ${meta.modRoot}`);
    console.log(`Stub version:    ${meta.targetAppVersion}${meta.targetAppVersion !== asarVersion ? " (OUTDATED - run install-mod)" : " (in sync)"}`);
    console.log(`Installed at:    ${meta.installedAt}`);
  }
}

const { command, appDir } = parseArgs(process.argv);
switch (command) {
  case "install":
    install(appDir);
    break;
  case "uninstall":
    uninstall(appDir);
    break;
  case "status":
    status(appDir);
    break;
  default:
    console.error(`Unknown command: ${command}. Use: install | uninstall | status [--app <path>]`);
    process.exit(1);
}
