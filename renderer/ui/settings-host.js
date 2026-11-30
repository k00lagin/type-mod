/**
 * Mounts the expandable "Mod" card directly inside Type's ControlPanel window,
 * styled to match Type's native @lisse/react grouped cards and design tokens.
 */

const registeredSections = [];
let lastActiveTabId = null;
let activeController = null;
let isCardExpanded = false;

export function registerSettingsSection(section) {
  registeredSections.push(section);
}

export function selectSettingsTab(tabId) {
  if (!tabId) return false;
  lastActiveTabId = tabId;
  if (activeController) {
    activeController.setExpanded(true);
    return activeController.selectTab(tabId);
  }
  return false;
}

function detectLang() {
  // Type's index.html starts with <html lang="en"> even when UI is Russian.
  // Prefer Cyrillic check on the visible settings window before falling back to html[lang].
  const panelText = document.querySelector(".appshots-settings-window")?.textContent || "";
  if (/[А-Яа-яЁё]/.test(panelText)) return "ru";
  const htmlLang = (document.documentElement.lang || "").toLowerCase();
  if (htmlLang.startsWith("ru")) return "ru";
  if (htmlLang.startsWith("en")) return "en";
  return navigator.language?.toLowerCase().startsWith("en") ? "en" : "ru";
}

function resolveSectionTitle(section, lang, panel) {
  if (typeof section.title === "string" && section.title.trim()) {
    return section.title.trim();
  }
  if (section.title && typeof section.title === "object") {
    const localized = section.title[lang] || section.title.ru || section.title.en;
    if (typeof localized === "string" && localized.trim()) {
      return localized.trim();
    }
  }
  const headingText = panel?.querySelector?.(".tm-section-heading, h3")?.textContent?.trim();
  return headingText || section.id;
}

function sanitizeDomId(id) {
  return String(id || "section").replace(/[^a-zA-Z0-9_-]+/g, "-");
}

function renderModCard(hostEl) {
  if (!hostEl || hostEl.dataset.tmMounted === "true") return;
  hostEl.dataset.tmMounted = "true";

  const lang = detectLang();
  const t = (ru, en) => (lang === "en" ? en : ru);

  const card = document.createElement("div");
  card.className = "tm-card appshots-settings-no-drag";
  card.setAttribute("data-expanded", isCardExpanded ? "true" : "false");

  const headerBtn = document.createElement("button");
  headerBtn.type = "button";
  headerBtn.className = "tm-card-header appshots-settings-no-drag";
  headerBtn.setAttribute("aria-expanded", isCardExpanded ? "true" : "false");
  headerBtn.innerHTML = `
    <span class="tm-card-header-left">
      <svg class="tm-wrench-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/>
      </svg>
      <span class="tm-card-title">${t("Мод", "Mod")}</span>
      <span class="tm-badge" data-tm-version>TypeMod</span>
    </span>
    <span class="tm-card-header-right">
      <span class="tm-badge tm-badge-ok" data-tm-header-telemetry-badge>${t("Телеметрия выкл.", "Telemetry off")}</span>
      <svg class="tm-chevron" viewBox="0 0 16 16" fill="none" aria-hidden="true">
        <path d="M6 3.5L10.5 8L6 12.5" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>
      </svg>
    </span>
  `;

  const body = document.createElement("div");
  body.className = "tm-card-body";
  body.hidden = !isCardExpanded;

  const tabStrip = document.createElement("nav");
  tabStrip.className = "tm-tabs";
  tabStrip.setAttribute("role", "tablist");
  tabStrip.setAttribute("aria-label", t("Разделы настроек мода", "Mod settings sections"));

  const content = document.createElement("div");
  content.className = "tm-content";

  body.appendChild(tabStrip);
  body.appendChild(content);
  card.appendChild(headerBtn);
  card.appendChild(body);

  hostEl.textContent = "";
  hostEl.appendChild(card);

  function setExpanded(next) {
    isCardExpanded = Boolean(next);
    card.setAttribute("data-expanded", isCardExpanded ? "true" : "false");
    headerBtn.setAttribute("aria-expanded", isCardExpanded ? "true" : "false");
    body.hidden = !isCardExpanded;
  }

  headerBtn.addEventListener("click", () => {
    setExpanded(!isCardExpanded);
  });

  const cleanups = [];
  const versionBadge = headerBtn.querySelector("[data-tm-version]");
  const headerTelemetryBadge = headerBtn.querySelector("[data-tm-header-telemetry-badge]");

  const updateHeaderBadge = (cfg) => {
    if (!headerTelemetryBadge) return;
    const telOn = Boolean(cfg?.telemetry?.enabled);
    headerTelemetryBadge.textContent = telOn
      ? t("Телеметрия вкл.", "Telemetry on")
      : t("Телеметрия выкл.", "Telemetry off");
    headerTelemetryBadge.className = telOn ? "tm-badge tm-badge-warn" : "tm-badge tm-badge-ok";
  };

  if (window.typeMod?.getConfig) {
    window.typeMod.getConfig().then(updateHeaderBadge).catch(() => {});
  }
  if (window.typeMod?.onConfigChanged) {
    cleanups.push(window.typeMod.onConfigChanged(updateHeaderBadge));
  }

  const allSections = [
    ...registeredSections,
    createModStatusSectionDescriptor(versionBadge)
  ];

  const tabs = [];
  const tabById = new Map();
  const sectionToTabId = new Map();

  for (const section of allSections) {
    const tabId = section.tabId || section.id;
    let entry = tabById.get(tabId);

    if (!entry) {
      const safeId = sanitizeDomId(tabId);
      const panel = document.createElement("div");
      panel.className = "tm-tabpanel";
      panel.setAttribute("role", "tabpanel");
      panel.id = `tm-panel-${safeId}`;
      panel.setAttribute("aria-labelledby", `tm-tab-${safeId}`);
      panel.setAttribute("data-tm-tab-panel", tabId);
      panel.hidden = true;

      const tabBtn = document.createElement("button");
      tabBtn.type = "button";
      tabBtn.className = "tm-tab appshots-settings-no-drag";
      tabBtn.id = `tm-tab-${safeId}`;
      tabBtn.setAttribute("role", "tab");
      tabBtn.setAttribute("data-tm-tab-id", tabId);
      tabBtn.setAttribute("aria-controls", panel.id);
      tabBtn.setAttribute("aria-selected", "false");
      tabBtn.tabIndex = -1;

      tabBtn.addEventListener("click", () => {
        selectTab(tabId);
      });

      entry = { id: tabId, button: tabBtn, panel, mountedCount: 0, labelSet: false };
      tabs.push(entry);
      tabById.set(tabId, entry);
      tabStrip.appendChild(tabBtn);
      content.appendChild(panel);
    }

    try {
      const cleanup = section.mount(entry.panel, { lang });
      if (typeof cleanup === "function") cleanups.push(cleanup);
      entry.mountedCount += 1;
      sectionToTabId.set(section.id, tabId);
    } catch (err) {
      console.error(`[TypeMod] Failed to mount settings section "${section.id}":`, err);
      continue;
    }

    if (!entry.labelSet) {
      const titleSource = section.tabTitle ? { id: tabId, title: section.tabTitle } : section;
      entry.button.textContent = resolveSectionTitle(titleSource, lang, entry.panel);
      entry.labelSet = true;
    }
  }

  for (let i = tabs.length - 1; i >= 0; i--) {
    if (tabs[i].mountedCount === 0) {
      tabs[i].button.remove();
      tabs[i].panel.remove();
      tabById.delete(tabs[i].id);
      tabs.splice(i, 1);
    }
  }

  function resolveTabId(id) {
    if (tabById.has(id)) return id;
    const mapped = sectionToTabId.get(id);
    if (mapped && tabById.has(mapped)) return mapped;
    return null;
  }

  function selectTab(id, { focus = false } = {}) {
    const resolvedId = resolveTabId(id);
    const target = resolvedId ? tabById.get(resolvedId) : null;
    if (!target) return false;

    lastActiveTabId = resolvedId;

    for (const entry of tabs) {
      const isSelected = entry.id === resolvedId;
      entry.panel.hidden = !isSelected;
      entry.button.setAttribute("aria-selected", isSelected ? "true" : "false");
      entry.button.tabIndex = isSelected ? 0 : -1;
      if (isSelected) entry.button.setAttribute("data-active", "true");
      else entry.button.removeAttribute("data-active");
    }

    if (focus) target.button.focus();
    return true;
  }

  tabStrip.addEventListener("keydown", (event) => {
    if (tabs.length < 2) return;
    const currentIdx = tabs.findIndex((entry) => entry.button === document.activeElement);
    if (currentIdx === -1) return;

    let nextIdx = -1;
    if (event.key === "ArrowRight") nextIdx = (currentIdx + 1) % tabs.length;
    else if (event.key === "ArrowLeft") nextIdx = (currentIdx - 1 + tabs.length) % tabs.length;
    else if (event.key === "Home") nextIdx = 0;
    else if (event.key === "End") nextIdx = tabs.length - 1;

    if (nextIdx !== -1) {
      event.preventDefault();
      event.stopPropagation();
      selectTab(tabs[nextIdx].id, { focus: true });
    }
  });

  const controller = { selectTab, setExpanded };
  activeController = controller;

  const initialTabId = (lastActiveTabId && resolveTabId(lastActiveTabId)) || tabs[0]?.id;
  if (initialTabId) selectTab(initialTabId);

  const observer = new MutationObserver(() => {
    if (!hostEl.isConnected) {
      observer.disconnect();
      if (activeController === controller) activeController = null;
      for (const fn of cleanups) {
        try {
          fn();
        } catch {
        }
      }
      hostEl.dataset.tmMounted = "";
    }
  });
  observer.observe(document.body, { childList: true, subtree: true });
}

function createModStatusSectionDescriptor(versionBadge) {
  return {
    id: "mod-status",
    tabId: "status",
    tabTitle: {
      ru: "Статус",
      en: "Status"
    },
    title: {
      ru: "Плагины и статус",
      en: "Plugins & Status"
    },
    mount(parent, { lang }) {
      const section = createModStatusSection(lang, versionBadge);
      parent.appendChild(section);
    }
  };
}

function createModStatusSection(lang, versionBadge) {
  const t = (ru, en) => (lang === "en" ? en : ru);
  const section = document.createElement("div");
  section.className = "tm-section";

  const list = document.createElement("div");
  list.className = "tm-group";
  section.appendChild(list);

  const renderInfo = (info) => {
    list.textContent = "";
    if (info?.version && versionBadge) {
      versionBadge.textContent = `v${info.version}`;
    }

    for (const plugin of info?.plugins || []) {
      const row = document.createElement("div");
      row.className = "tm-row";
      row.innerHTML = `
        <div class="tm-row-main">
          <div class="tm-row-title">
            <span></span>
            <span class="tm-badge tm-badge-ok">${t("Активен", "Active")}</span>
          </div>
          <p class="tm-row-desc"></p>
        </div>
      `;
      row.querySelector(".tm-row-title span").textContent = `${plugin.name} (${plugin.id})`;
      row.querySelector(".tm-row-desc").textContent = plugin.description || "";
      list.appendChild(row);
    }

    if (info?.configPath) {
      const cfgRow = document.createElement("div");
      cfgRow.className = "tm-row";
      cfgRow.innerHTML = `
        <div class="tm-row-main">
          <div class="tm-row-title">
            <span>${t("Файл конфигурации мода", "Mod configuration file")}</span>
          </div>
          <p class="tm-row-desc tm-meta-path"></p>
        </div>
      `;
      cfgRow.querySelector(".tm-meta-path").textContent = info.configPath;
      list.appendChild(cfgRow);
    }
  };

  if (window.typeMod?.getInfo) {
    window.typeMod.getInfo().then(renderInfo).catch((err) => {
      console.warn("[TypeMod] Failed to load mod info:", err);
    });
  } else {
    const row = document.createElement("div");
    row.className = "tm-row";
    row.textContent = t(
      "Preload-мост window.typeMod недоступен.",
      "Preload bridge window.typeMod is unavailable."
    );
    list.appendChild(row);
  }

  return section;
}

function findMountTarget() {
  const settingsWindow = document.querySelector(".appshots-settings-window");
  if (!settingsWindow) return null;

  // Locate the main 460px column inside ControlPanel's <main>
  const innerColumn = settingsWindow.querySelector("main main > div");
  if (innerColumn) return innerColumn;

  const settingsStack = settingsWindow.querySelector(".appshots-settings-no-drag");
  return settingsStack?.parentElement || null;
}

export function initSettingsHost() {
  const tryMount = () => {
    const target = findMountTarget();
    if (!target) return;

    let hostEl = target.querySelector("[data-typemod-settings-host='true']");
    if (!hostEl) {
      hostEl = document.createElement("div");
      hostEl.className = "tm-host appshots-settings-no-drag";
      hostEl.setAttribute("data-typemod-settings-host", "true");

      // Insert right before the footer ("Type 4.0") when present so the footer stays at the bottom
      const children = [...target.children];
      const footer = children.find(
        (el) => el.classList?.contains("font-mono") && /Type\s+\d/i.test(el.textContent || "")
      );
      if (footer) {
        target.insertBefore(hostEl, footer);
      } else {
        target.appendChild(hostEl);
      }
    }

    renderModCard(hostEl);
  };

  tryMount();

  const observer = new MutationObserver(() => tryMount());
  observer.observe(document.documentElement, { childList: true, subtree: true });
}
