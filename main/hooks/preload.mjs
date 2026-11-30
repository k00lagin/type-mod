import path from "node:path";
import { app, session } from "electron";

export function installPreloadHook({ modRoot }) {
  const preloadPath = path.join(modRoot, "preload", "index.cjs");

  const register = () => {
    try {
      const ses = session.defaultSession;
      if (typeof ses.registerPreloadScript === "function") {
        ses.registerPreloadScript({
          type: "frame",
          id: "type-mod-preload",
          filePath: preloadPath
        });
        console.log("[TypeMod] Registered preload script via session.registerPreloadScript");
        return;
      }
      if (typeof ses.setPreloads === "function") {
        const current = typeof ses.getPreloads === "function" ? ses.getPreloads() : [];
        if (!current.includes(preloadPath)) {
          ses.setPreloads([...current, preloadPath]);
        }
        console.log("[TypeMod] Registered preload script via session.setPreloads");
      }
    } catch (err) {
      console.error("[TypeMod] Failed to register preload script:", err);
    }
  };

  if (app.isReady()) {
    register();
  } else {
    app.once("ready", register);
  }
}
