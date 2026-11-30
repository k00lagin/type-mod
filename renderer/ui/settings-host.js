/**
 * Mounts a shared window titlebar, the native-styled "Mod" entry item in Type's
 * ControlPanel settings list, and a client-area overlay page with tabs and plugin settings.
 */

const registeredSections = [];
let lastActiveTabId = null;
let activeController = null;
let isPageOpen = false;

const TITLEBAR_HEIGHT_PX = 48;
const WINDOW_DISPLAY_MARGIN_PX = 48;

export function registerSettingsSection(section) {
  registeredSections.push(section);
}

export function openModSettingsPage() {
  if (activeController) {
    activeController.setOpen(true);
    return true;
  }
  isPageOpen = true;
  return false;
}

export function closeModSettingsPage() {
  if (activeController) {
    activeController.setOpen(false);
    return true;
  }
  isPageOpen = false;
  return false;
}

export function selectSettingsTab(tabId) {
  if (!tabId) return false;
  lastActiveTabId = tabId;
  if (activeController) {
    const selected = activeController.selectTab(tabId);
    if (selected) activeController.setOpen(true);
    return selected;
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

function renderModSettingsUI(hostEl, settingsWindow) {
  if (!hostEl || !settingsWindow || hostEl.dataset.tmMounted === "true") return;
  hostEl.dataset.tmMounted = "true";

  const lang = detectLang();
  const t = (ru, en) => (lang === "en" ? en : ru);

  // Sync max-height of Type's scroll container so the shared titlebar never clips the bottom
  const updateScrollMaxHeight = () => {
    const avail = window.screen?.availHeight;
    if (!avail) return;
    const maxWindowHeight = Math.max(360, avail - WINDOW_DISPLAY_MARGIN_PX);
    const maxScrollHeight = Math.max(260, maxWindowHeight - TITLEBAR_HEIGHT_PX);
    settingsWindow.style?.setProperty?.("--tm-scroll-max-height", `${maxScrollHeight}px`);
  };
  updateScrollMaxHeight();
  window.addEventListener("resize", updateScrollMaxHeight);

  settingsWindow.setAttribute("data-tm-titlebar-active", "true");

  // 1) Settings entry item styled like Type's "История диктовок" row
  const card = document.createElement("div");
  card.className = "tm-card appshots-settings-no-drag";

  const entryBtn = document.createElement("button");
  entryBtn.type = "button";
  entryBtn.className = "tm-entry-btn appshots-settings-no-drag";
  entryBtn.setAttribute("aria-label", t("Открыть настройки мода", "Open mod settings"));
  entryBtn.setAttribute("aria-haspopup", "dialog");
  entryBtn.setAttribute("aria-expanded", isPageOpen ? "true" : "false");
  entryBtn.innerHTML = `
    <span class="tm-entry-title">${t("Мод", "Mod")}</span>
    <svg class="tm-entry-chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path d="m9 18 6-6-6-6"/>
    </svg>
  `;

  card.appendChild(entryBtn);
  hostEl.textContent = "";
  hostEl.appendChild(card);

  // 2) Shared persistent window titlebar (owns drag/no-drag across all pages)
  const existingTitlebar = settingsWindow.querySelector("[data-typemod-window-titlebar='true']");
  if (existingTitlebar) existingTitlebar.remove();

  const titlebar = document.createElement("header");
  titlebar.className = "tm-window-titlebar";
  titlebar.setAttribute("data-typemod-window-titlebar", "true");
  titlebar.setAttribute("data-tm-page-open", isPageOpen ? "true" : "false");
  titlebar.innerHTML = `
    <div class="tm-window-drag-region" aria-hidden="true"></div>
    <button type="button" class="tm-back-btn appshots-window-no-drag appshots-settings-no-drag" aria-label="${t("Назад к настройкам", "Back to settings")}" ${isPageOpen ? "" : "hidden"}>
      <svg class="tm-back-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path d="m15 18-6-6 6-6"/>
      </svg>
      <span>${t("Назад", "Back")}</span>
    </button>
    <div class="tm-page-title-group" ${isPageOpen ? "" : "hidden"}>
      <span class="tm-page-title">${t("Мод", "Mod")}</span>
      <span class="tm-badge" data-tm-version>TypeMod</span>
    </div>
  `;

  const backBtn = titlebar.querySelector(".tm-back-btn");
  const titleGroup = titlebar.querySelector(".tm-page-title-group");
  const versionBadge = titlebar.querySelector("[data-tm-version]");

  // 3) Client-area overlay page mounted strictly below the shared titlebar
  const existingOverlay = settingsWindow.querySelector("[data-typemod-settings-page='true']");
  if (existingOverlay) existingOverlay.remove();

  const overlay = document.createElement("div");
  overlay.className = "tm-page-overlay appshots-settings-no-drag";
  overlay.setAttribute("data-typemod-settings-page", "true");
  overlay.setAttribute("role", "dialog");
  overlay.setAttribute("aria-modal", "true");
  overlay.setAttribute("aria-label", t("Настройки мода", "Mod settings"));
  overlay.hidden = !isPageOpen;

  const tabsWrap = document.createElement("div");
  tabsWrap.className = "tm-page-tabs-wrap";

  const tabStrip = document.createElement("nav");
  tabStrip.className = "tm-tabs";
  tabStrip.setAttribute("role", "tablist");
  tabStrip.setAttribute("aria-label", t("Разделы настроек мода", "Mod settings sections"));
  tabsWrap.appendChild(tabStrip);

  const scrollArea = document.createElement("div");
  scrollArea.className = "tm-page-scroll appshots-settings-no-drag";

  const inner = document.createElement("div");
  inner.className = "tm-page-inner";

  const content = document.createElement("div");
  content.className = "tm-content";

  inner.appendChild(content);
  scrollArea.appendChild(inner);

  overlay.appendChild(tabsWrap);
  overlay.appendChild(scrollArea);

  settingsWindow.appendChild(titlebar);
  settingsWindow.appendChild(overlay);

  const backgroundMain = settingsWindow.querySelector(":scope > .appshots-window-content");

  function setBackgroundInert(inert) {
    if (!backgroundMain) return;
    if (inert) {
      backgroundMain.setAttribute("inert", "");
      backgroundMain.setAttribute("aria-hidden", "true");
    } else {
      backgroundMain.removeAttribute("inert");
      backgroundMain.removeAttribute("aria-hidden");
    }
  }

  function setOpen(next, { restoreFocus = false } = {}) {
    const open = Boolean(next);
    const wasOpen = !overlay.hidden;
    isPageOpen = open;
    overlay.hidden = !open;
    if (backBtn) backBtn.hidden = !open;
    if (titleGroup) titleGroup.hidden = !open;
    titlebar.setAttribute("data-tm-page-open", open ? "true" : "false");
    entryBtn.setAttribute("aria-expanded", open ? "true" : "false");
    setBackgroundInert(open);

    if (open && !wasOpen) {
      scrollArea.scrollTop = 0;
      backBtn?.focus?.({ preventScroll: true });
    } else if (!open && wasOpen && restoreFocus) {
      entryBtn.focus?.({ preventScroll: true });
    }
  }

  if (isPageOpen) {
    setBackgroundInert(true);
  }

  entryBtn.addEventListener("click", () => {
    setOpen(true);
  });

  backBtn.addEventListener("click", () => {
    setOpen(false, { restoreFocus: true });
  });

  const onWindowKeyDown = (event) => {
    if (!isPageOpen) return;
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      setOpen(false, { restoreFocus: true });
    }
  };
  window.addEventListener("keydown", onWindowKeyDown, true);

  const cleanups = [
    () => window.removeEventListener("keydown", onWindowKeyDown, true),
    () => window.removeEventListener("resize", updateScrollMaxHeight),
    () => setBackgroundInert(false),
    () => settingsWindow.removeAttribute("data-tm-titlebar-active"),
    () => {
      if (titlebar.isConnected) titlebar.remove();
      if (overlay.isConnected) overlay.remove();
    }
  ];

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

    scrollArea.scrollTop = 0;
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

  const controller = { selectTab, setOpen };
  activeController = controller;

  const initialTabId = (lastActiveTabId && resolveTabId(lastActiveTabId)) || tabs[0]?.id;
  if (initialTabId) selectTab(initialTabId);

  const observer = new MutationObserver(() => {
    if (!hostEl.isConnected || !settingsWindow.isConnected) {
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

function findMountContext() {
  const settingsWindow = document.querySelector(".appshots-settings-window");
  if (!settingsWindow) return null;

  // Locate the main 460px column inside ControlPanel's <main>
  const innerColumn = settingsWindow.querySelector("main main > div");
  if (innerColumn) return { settingsWindow, target: innerColumn };

  const settingsStack = settingsWindow.querySelector(".appshots-settings-no-drag");
  if (settingsStack?.parentElement) {
    return { settingsWindow, target: settingsStack.parentElement };
  }

  return null;
}

export function initSettingsHost() {
  const tryMount = () => {
    const ctx = findMountContext();
    if (!ctx) return;

    const { settingsWindow, target } = ctx;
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

    renderModSettingsUI(hostEl, settingsWindow);
  };

  tryMount();

  const observer = new MutationObserver(() => tryMount());
  observer.observe(document.documentElement, { childList: true, subtree: true });
}
