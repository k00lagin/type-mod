import fs from "node:fs";
import path from "node:path";
import { app } from "electron";

const VALID_CHANNELS = new Set(["development", "staging", "production"]);
const PRODUCT_NAME = "Type";
const CONFIG_FILENAME = "type-mod.json";

export const DEFAULT_CONFIG = Object.freeze({
  schemaVersion: 1,
  telemetry: {
    // Master toggle: OFF by default.
    enabled: false,
    // Granular sub-toggles (effective when master toggle is ON; all OFF by default).
    posthog: false,
    traction: false,
    autoProblemReports: false,
    productPresence: false
  },
  privacy: {
    // ON by default: disables saving dictation/transcript text files on disk.
    disableDictationTextFiles: true
  }
});

function cloneDefaults() {
  return JSON.parse(JSON.stringify(DEFAULT_CONFIG));
}

function normalizeConfig(raw) {
  const base = cloneDefaults();
  if (!raw || typeof raw !== "object") return base;

  const t = raw.telemetry && typeof raw.telemetry === "object" ? raw.telemetry : {};
  base.telemetry.enabled = t.enabled === true;
  base.telemetry.posthog = t.posthog === true;
  base.telemetry.traction = t.traction === true;
  base.telemetry.autoProblemReports = t.autoProblemReports === true;
  base.telemetry.productPresence = t.productPresence === true;

  const p = raw.privacy && typeof raw.privacy === "object" ? raw.privacy : {};
  base.privacy.disableDictationTextFiles = p.disableDictationTextFiles !== false;

  return base;
}

function isElectronBinaryExec() {
  const execPath = (process.execPath || "").toLowerCase();
  return (
    execPath.includes("/electron.app/contents/macos/electron") ||
    execPath.endsWith("/electron") ||
    execPath.endsWith("\\electron.exe")
  );
}

function resolveAppChannel() {
  const rawChannel = (process.env.OPENWHISPR_CHANNEL || process.env.VITE_OPENWHISPR_CHANNEL || "")
    .trim()
    .toLowerCase();
  if (VALID_CHANNELS.has(rawChannel)) return rawChannel;
  if (process.env.NODE_ENV === "development" || process.defaultApp || isElectronBinaryExec()) {
    return "development";
  }
  return "production";
}

export function getAppUserDataDir() {
  const channel = resolveAppChannel();
  const userDataDir = channel === "production" ? PRODUCT_NAME : `${PRODUCT_NAME}-${channel}`;
  return path.join(app.getPath("appData"), userDataDir);
}

export function getConfigPath() {
  if (process.env.TYPE_MOD_CONFIG) {
    return path.resolve(process.env.TYPE_MOD_CONFIG);
  }
  return path.join(getAppUserDataDir(), CONFIG_FILENAME);
}

export function createConfigStore() {
  const configPath = getConfigPath();
  let state = cloneDefaults();
  const listeners = new Set();

  function load() {
    try {
      if (fs.existsSync(configPath)) {
        const raw = JSON.parse(fs.readFileSync(configPath, "utf8"));
        state = normalizeConfig(raw);
      } else {
        state = cloneDefaults();
        save();
      }
    } catch (err) {
      console.warn("[TypeMod] Failed to read config, using defaults:", err?.message || err);
      state = cloneDefaults();
    }
    return get();
  }

  function save() {
    try {
      fs.mkdirSync(path.dirname(configPath), { recursive: true });
      const tmp = `${configPath}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(state, null, 2) + "\n", "utf8");
      fs.renameSync(tmp, configPath);
    } catch (err) {
      console.warn("[TypeMod] Failed to write config:", err?.message || err);
    }
  }

  function get() {
    return JSON.parse(JSON.stringify(state));
  }

  function update(patch) {
    const prev = get();
    const next = normalizeConfig({
      ...state,
      ...patch,
      telemetry: {
        ...state.telemetry,
        ...(patch?.telemetry && typeof patch.telemetry === "object" ? patch.telemetry : {})
      },
      privacy: {
        ...state.privacy,
        ...(patch?.privacy && typeof patch.privacy === "object" ? patch.privacy : {})
      }
    });
    state = next;
    save();
    const snapshot = get();
    for (const listener of listeners) {
      try {
        listener(snapshot, prev);
      } catch (err) {
        console.error("[TypeMod] Config listener error:", err);
      }
    }
    return snapshot;
  }

  function onChange(listener) {
    listeners.add(listener);
    return () => listeners.delete(listener);
  }

  load();

  return {
    path: configPath,
    get,
    update,
    onChange
  };
}
