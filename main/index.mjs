import fs from "node:fs";
import path from "node:path";
import { app } from "electron";
import { createConfigStore } from "./config.mjs";
import { installProtocolHooks } from "./hooks/protocol.mjs";
import { installPreloadHook } from "./hooks/preload.mjs";
import { installIpcHooks } from "./hooks/ipc.mjs";
import { installCjsModuleHooks } from "./hooks/cjs-module.mjs";
import { createPluginManager } from "./plugin-manager.mjs";
import { createTelemetryControlPlugin } from "./plugins/telemetry-control.mjs";
import { createDictationTextGuardPlugin } from "./plugins/dictation-text-guard.mjs";

let initialized = false;

export async function bootstrap(env) {
  if (initialized) return;
  initialized = true;

  let modVersion = "0.1.0";
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(env.modRoot, "package.json"), "utf8"));
    if (pkg.version) modVersion = pkg.version;
  } catch {
  }

  console.log(`[TypeMod] Bootstrapping v${modVersion} from ${env.modRoot}`);

  const config = createConfigStore();
  const protocolHooks = installProtocolHooks({ modRoot: env.modRoot });
  const ipcHooks = installIpcHooks();
  const cjsHooks = installCjsModuleHooks();
  installPreloadHook({ modRoot: env.modRoot });

  const context = {
    modVersion,
    modRoot: env.modRoot,
    resourcesDir: env.resourcesDir,
    asarPath: env.asarPath,
    config,
    protocol: protocolHooks,
    ipc: ipcHooks,
    cjs: cjsHooks
  };

  const plugins = createPluginManager(context);
  plugins.register(createTelemetryControlPlugin());
  plugins.register(createDictationTextGuardPlugin());
  await plugins.initAll();

  // Core mod IPC endpoints
  ipcHooks.handleMod("mod:get-info", () => ({
    version: modVersion,
    modRoot: env.modRoot,
    configPath: config.path,
    plugins: plugins.list(),
    patches: protocolHooks.getPatchStatuses(),
    moduleHooks: cjsHooks.getHookStatuses()
  }));

  ipcHooks.handleMod("mod:get-config", () => config.get());

  ipcHooks.handleMod("mod:set-config", (_event, patch) => {
    const next = config.update(patch);
    ipcHooks.broadcast("mod:config-changed", next);
    return next;
  });

  ipcHooks.handleMod("mod:relaunch", () => {
    app.relaunch();
    app.quit();
    return { ok: true };
  });
}
