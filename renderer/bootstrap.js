import {
  closeModSettingsPage,
  initSettingsHost,
  openModSettingsPage,
  registerSettingsSection,
  selectSettingsTab
} from "./ui/settings-host.js";
import { createTelemetrySettingsSection } from "./plugins/telemetry-settings.js";

function isControlPanelContext() {
  try {
    const params = new URLSearchParams(window.location.search);
    if (params.get("panel") === "true") return true;
  } catch {
  }
  return Boolean(document.querySelector(".appshots-settings-window"));
}

function bootstrapRenderer() {
  if (window.__typeModRendererBooted) return;
  window.__typeModRendererBooted = true;

  // Public extension API for future UI plugins/scripts
  window.typeModUI = {
    registerSettingsSection,
    selectSettingsTab,
    openModSettingsPage,
    closeModSettingsPage
  };

  registerSettingsSection(createTelemetrySettingsSection());

  if (isControlPanelContext()) {
    initSettingsHost();
  }

  console.log("[TypeMod] Renderer initialized");
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", bootstrapRenderer, { once: true });
} else {
  bootstrapRenderer();
}
