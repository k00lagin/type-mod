const CHANNEL_ITEMS = [
  {
    key: "posthog",
    title: {
      ru: "Аналитика PostHog",
      en: "PostHog analytics"
    },
    description: {
      ru: "События запуска, диктовок, ошибок и разрешений (<code>eu.i.posthog.com/batch/</code>, <code>queue.jsonl</code>).",
      en: "Launch, dictation, error, and permission events (<code>eu.i.posthog.com/batch/</code>, <code>queue.jsonl</code>)."
    }
  },
  {
    key: "traction",
    title: {
      ru: "Продуктовая статистика Traction",
      en: "Traction product analytics"
    },
    description: {
      ru: "Прямая отправка событий в хаб статистики (<code>stats.multitool.works/p/gigatype/events</code>, <code>traction-queue.jsonl</code>).",
      en: "Direct event ingest to stats hub (<code>stats.multitool.works/p/gigatype/events</code>, <code>traction-queue.jsonl</code>)."
    }
  },
  {
    key: "autoProblemReports",
    title: {
      ru: "Автоотчёты о сбоях",
      en: "Automatic problem reports"
    },
    description: {
      ru: "Фоновая отправка логов и диагностики при сбоях модели/рендерера (<code>stats.multitool.works/p/gigatype/reports</code>, <code>AUTO_PROBLEM_REPORTS</code>).",
      en: "Unattended diagnostics uploads on fatal model/renderer errors (<code>stats.multitool.works/p/gigatype/reports</code>, <code>AUTO_PROBLEM_REPORTS</code>)."
    }
  },
  {
    key: "productPresence",
    title: {
      ru: "Кросс-продуктовый маркер присутствия",
      en: "Cross-product presence marker"
    },
    description: {
      ru: "Файл <code>telemetry/product-presence.json</code> с <code>device_id</code>, который другие продукты читают для связывания устройств.",
      en: "Writes <code>telemetry/product-presence.json</code> with <code>device_id</code> so sibling apps can link installations."
    }
  }
];

function createSwitchButton({ checked, ariaLabel, onToggle }) {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.role = "switch";
  btn.className = "tm-switch appshots-settings-no-drag";
  btn.setAttribute("aria-label", ariaLabel);
  btn.innerHTML = `
    <span class="tm-switch-track">
      <span class="tm-switch-thumb"></span>
    </span>
  `;

  function setChecked(val) {
    const isOn = Boolean(val);
    btn.setAttribute("aria-checked", isOn ? "true" : "false");
    if (isOn) btn.setAttribute("data-checked", "");
    else btn.removeAttribute("data-checked");
  }

  setChecked(checked);
  btn.addEventListener("click", () => {
    const current = btn.getAttribute("aria-checked") === "true";
    onToggle(!current);
  });

  return { el: btn, setChecked };
}

export function createTelemetrySettingsSection() {
  return {
    id: "telemetry-settings",
    tabId: "telemetry",
    tabTitle: {
      ru: "Приватность",
      en: "Privacy"
    },
    title: {
      ru: "Приватность и телеметрия",
      en: "Privacy & Telemetry"
    },

    mount(parent, { lang }) {
      const api = window.typeMod;
      const t = (ru, en) => (lang === "en" ? en : ru);

      let config = {
        telemetry: {
          enabled: false,
          posthog: false,
          traction: false,
          autoProblemReports: false,
          productPresence: false
        },
        privacy: {
          disableDictationTextFiles: true
        }
      };

      let stats = {
        blockedTotal: 0,
        blockedByCategory: {},
        requiresRestart: false,
        queue: { exists: false, eventCount: 0, bytes: 0 }
      };

      let detailsExpanded = false;

      const section = document.createElement("div");
      section.className = "tm-section";

      // Restart notice banner (hidden unless boot was disabled and user turned telemetry ON)
      const restartBanner = document.createElement("div");
      restartBanner.className = "tm-banner";
      restartBanner.hidden = true;
      restartBanner.innerHTML = `
        <div class="tm-banner-text">
          ${t(
            "Type запущен с отключённой аналитикой. Чтобы полностью активировать сбор событий, перезапустите приложение.",
            "Type started with analytics disabled. Restart the app to fully enable event collection."
          )}
        </div>
      `;
      const restartBtn = document.createElement("button");
      restartBtn.type = "button";
      restartBtn.className = "tm-btn tm-btn-primary appshots-settings-no-drag";
      restartBtn.textContent = t("Перезапустить", "Restart");
      restartBtn.addEventListener("click", () => {
        api?.relaunch?.();
      });
      restartBanner.appendChild(restartBtn);
      section.appendChild(restartBanner);

      const group = document.createElement("div");
      group.className = "tm-group";
      section.appendChild(group);

      // 1) Master Switch Row
      const masterRow = document.createElement("div");
      masterRow.className = "tm-row";

      const masterMain = document.createElement("div");
      masterMain.className = "tm-row-main";

      const masterTitle = document.createElement("div");
      masterTitle.className = "tm-row-title";
      const masterTitleSpan = document.createElement("span");
      masterTitleSpan.textContent = t("Отправлять телеметрию и аналитику", "Send telemetry & analytics");
      const masterStateBadge = document.createElement("span");
      masterStateBadge.className = "tm-badge";
      masterTitle.appendChild(masterTitleSpan);
      masterTitle.appendChild(masterStateBadge);

      const masterDesc = document.createElement("p");
      masterDesc.className = "tm-row-desc";
      masterDesc.textContent = t(
        "Отключено по умолчанию. Блокирует PostHog, Traction, автоотчёты о сбоях и кросс-продуктовый маркер присутствия.",
        "Disabled by default. Blocks PostHog, Traction, automatic crash reports, and cross-product presence."
      );

      masterMain.appendChild(masterTitle);
      masterMain.appendChild(masterDesc);

      const masterActions = document.createElement("div");
      masterActions.className = "tm-row-actions";

      const masterSwitch = createSwitchButton({
        checked: false,
        ariaLabel: t("Отправлять телеметрию и аналитику", "Send telemetry & analytics"),
        onToggle: (nextEnabled) => {
          const cur = config.telemetry;
          const patch = { enabled: nextEnabled };
          if (nextEnabled && CHANNEL_ITEMS.every((item) => !cur[item.key])) {
            for (const item of CHANNEL_ITEMS) {
              patch[item.key] = true;
            }
          }
          void savePatch(patch);
        }
      });

      masterActions.appendChild(masterSwitch.el);
      masterRow.appendChild(masterMain);
      masterRow.appendChild(masterActions);
      group.appendChild(masterRow);

      // 2) Expandable Per-Channel Disclosure
      const disclosureBtn = document.createElement("button");
      disclosureBtn.type = "button";
      disclosureBtn.className = "tm-disclosure-btn appshots-settings-no-drag";
      disclosureBtn.setAttribute("aria-expanded", "false");
      disclosureBtn.innerHTML = `
        <span class="tm-disclosure-left">
          <svg class="tm-chevron" viewBox="0 0 16 16" fill="none" aria-hidden="true">
            <path d="M6 3.5L10.5 8L6 12.5" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>
          </svg>
          <span>${t("Детальная настройка каналов", "Per-channel controls")}</span>
        </span>
        <span class="tm-badge" data-tm-channel-summary></span>
      `;
      const summaryBadge = disclosureBtn.querySelector("[data-tm-channel-summary]");

      const sublist = document.createElement("div");
      sublist.className = "tm-sublist";
      sublist.hidden = true;

      disclosureBtn.addEventListener("click", () => {
        detailsExpanded = !detailsExpanded;
        disclosureBtn.setAttribute("aria-expanded", detailsExpanded ? "true" : "false");
        sublist.hidden = !detailsExpanded;
      });

      const subSwitches = new Map();

      for (const item of CHANNEL_ITEMS) {
        const row = document.createElement("div");
        row.className = "tm-row";

        const main = document.createElement("div");
        main.className = "tm-row-main";

        const title = document.createElement("div");
        title.className = "tm-row-title";
        const titleSpan = document.createElement("span");
        titleSpan.textContent = item.title[lang];
        const countPill = document.createElement("span");
        countPill.className = "tm-pill";
        countPill.hidden = true;
        title.appendChild(titleSpan);
        title.appendChild(countPill);

        const desc = document.createElement("p");
        desc.className = "tm-row-desc";
        desc.innerHTML = item.description[lang];

        main.appendChild(title);
        main.appendChild(desc);

        const actions = document.createElement("div");
        actions.className = "tm-row-actions";

        const sw = createSwitchButton({
          checked: false,
          ariaLabel: item.title[lang],
          onToggle: (nextVal) => {
            const cur = config.telemetry;
            const patch = { [item.key]: nextVal };
            if (nextVal && !cur.enabled) {
              patch.enabled = true;
            } else if (!nextVal && cur.enabled) {
              const anyStillOn = CHANNEL_ITEMS.some((other) =>
                other.key === item.key ? false : Boolean(cur[other.key])
              );
              if (!anyStillOn) patch.enabled = false;
            }
            void savePatch(patch);
          }
        });

        actions.appendChild(sw.el);
        row.appendChild(main);
        row.appendChild(actions);
        sublist.appendChild(row);
        subSwitches.set(item.key, { sw, countPill });
      }

      group.appendChild(disclosureBtn);
      group.appendChild(sublist);

      // 3) Live Statistics & Local Queue Management Row
      const statsRow = document.createElement("div");
      statsRow.className = "tm-row tm-divider";

      const statsMain = document.createElement("div");
      statsMain.className = "tm-row-main";

      const statsTitle = document.createElement("div");
      statsTitle.className = "tm-row-title";
      const statsTitleSpan = document.createElement("span");
      statsTitleSpan.textContent = t("Статистика блокировки и очереди", "Block statistics & local queues");
      statsTitle.appendChild(statsTitleSpan);

      const statsDesc = document.createElement("p");
      statsDesc.className = "tm-row-desc";
      statsDesc.innerHTML = t(
        "Локальные файлы в <code>telemetry/</code> (<code>queue.jsonl</code>, <code>traction-queue.jsonl</code>, <code>problem-reports.jsonl</code>).",
        "Local files in <code>telemetry/</code> (<code>queue.jsonl</code>, <code>traction-queue.jsonl</code>, <code>problem-reports.jsonl</code>)."
      );

      const pillsWrap = document.createElement("div");
      pillsWrap.className = "tm-pills";

      const blockedPill = document.createElement("span");
      blockedPill.className = "tm-pill";
      const queuePill = document.createElement("span");
      queuePill.className = "tm-pill";
      pillsWrap.appendChild(blockedPill);
      pillsWrap.appendChild(queuePill);

      statsMain.appendChild(statsTitle);
      statsMain.appendChild(statsDesc);
      statsMain.appendChild(pillsWrap);

      const statsActions = document.createElement("div");
      statsActions.className = "tm-row-actions";

      const clearBtn = document.createElement("button");
      clearBtn.type = "button";
      clearBtn.className = "tm-btn appshots-settings-no-drag";
      clearBtn.textContent = t("Очистить", "Clear");
      clearBtn.addEventListener("click", async () => {
        if (!api?.clearTelemetryQueue) return;
        clearBtn.disabled = true;
        try {
          await api.clearTelemetryQueue();
          clearBtn.textContent = t("Очищено", "Cleared");
          setTimeout(() => {
            clearBtn.textContent = t("Очистить", "Clear");
            render();
          }, 1200);
        } finally {
          clearBtn.disabled = false;
        }
      });

      statsActions.appendChild(clearBtn);
      statsRow.appendChild(statsMain);
      statsRow.appendChild(statsActions);
      group.appendChild(statsRow);

      // 4) Local Text Files Privacy Card (Dictation TXT Guard)
      const textFilesGroup = document.createElement("div");
      textFilesGroup.className = "tm-group";
      section.appendChild(textFilesGroup);

      const textFilesRow = document.createElement("div");
      textFilesRow.className = "tm-row";

      const textFilesMain = document.createElement("div");
      textFilesMain.className = "tm-row-main";

      const textFilesTitle = document.createElement("div");
      textFilesTitle.className = "tm-row-title";
      const textFilesTitleSpan = document.createElement("span");
      textFilesTitleSpan.textContent = t(
        "Не сохранять расшифровки в текстовые файлы",
        "Don't save transcriptions as text files"
      );
      const textFilesBadge = document.createElement("span");
      textFilesBadge.className = "tm-badge";
      textFilesTitle.appendChild(textFilesTitleSpan);
      textFilesTitle.appendChild(textFilesBadge);

      const textFilesDesc = document.createElement("p");
      textFilesDesc.className = "tm-row-desc";
      textFilesDesc.innerHTML = t(
        "Включено по умолчанию. Отключает автоматическую запись TXT-файлов расшифровок на диск (<code>dictation-text/*.txt</code>).",
        "Enabled by default. Disables automatic writing of transcription TXT files to disk (<code>dictation-text/*.txt</code>)."
      );

      textFilesMain.appendChild(textFilesTitle);
      textFilesMain.appendChild(textFilesDesc);

      const textFilesActions = document.createElement("div");
      textFilesActions.className = "tm-row-actions";

      const textFilesSwitch = createSwitchButton({
        checked: true,
        ariaLabel: t(
          "Не сохранять расшифровки в текстовые файлы",
          "Don't save transcriptions as text files"
        ),
        onToggle: (nextDisabled) => {
          void savePrivacyPatch({ disableDictationTextFiles: nextDisabled });
        }
      });

      textFilesActions.appendChild(textFilesSwitch.el);
      textFilesRow.appendChild(textFilesMain);
      textFilesRow.appendChild(textFilesActions);
      textFilesGroup.appendChild(textFilesRow);

      parent.appendChild(section);

      function render() {
        const tel = config.telemetry || {};
        const masterOn = Boolean(tel.enabled);
        masterSwitch.setChecked(masterOn);

        const activeCount = masterOn
          ? CHANNEL_ITEMS.filter((item) => Boolean(tel[item.key])).length
          : 0;

        masterStateBadge.textContent = masterOn
          ? t("Включено", "Enabled")
          : t("Заблокировано", "Blocked");
        masterStateBadge.className = masterOn
          ? "tm-badge tm-badge-warn"
          : "tm-badge tm-badge-ok";

        summaryBadge.textContent = masterOn
          ? t(`${activeCount} из ${CHANNEL_ITEMS.length} активно`, `${activeCount} of ${CHANNEL_ITEMS.length} active`)
          : t("Все выкл.", "All off");

        sublist.classList.toggle("tm-master-off", !masterOn);

        for (const item of CHANNEL_ITEMS) {
          const entry = subSwitches.get(item.key);
          if (!entry) continue;
          entry.sw.setChecked(masterOn && Boolean(tel[item.key]));
          const blockedInCat = stats.blockedByCategory?.[item.key] || 0;
          if (blockedInCat > 0) {
            entry.countPill.hidden = false;
            entry.countPill.textContent = t(`забл.: ${blockedInCat}`, `blocked: ${blockedInCat}`);
          } else {
            entry.countPill.hidden = true;
          }
        }

        restartBanner.hidden = !stats.requiresRestart;

        const qCount = stats.queue?.eventCount || 0;
        const qExists = Boolean(stats.queue?.exists);
        blockedPill.textContent = t(
          `Заблокировано: ${stats.blockedTotal || 0}`,
          `Blocked: ${stats.blockedTotal || 0}`
        );
        queuePill.textContent = qExists
          ? t(`На диске: ${qCount}`, `Queued on disk: ${qCount}`)
          : t("Очереди: пусто", "Disk queues: empty");
        clearBtn.disabled = !qExists;

        const disableTxt = config.privacy?.disableDictationTextFiles !== false;
        textFilesSwitch.setChecked(disableTxt);
        textFilesBadge.textContent = disableTxt
          ? t("Не сохраняются", "Not saved")
          : t("Сохраняются", "Saved");
        textFilesBadge.className = disableTxt
          ? "tm-badge tm-badge-ok"
          : "tm-badge tm-badge-warn";
      }

      async function savePatch(telemetryPatch) {
        if (!api?.setConfig) return;
        config = await api.setConfig({ telemetry: telemetryPatch });
        if (api.getTelemetryStats) {
          stats = await api.getTelemetryStats();
        }
        render();
      }

      async function savePrivacyPatch(privacyPatch) {
        if (!api?.setConfig) return;
        config = await api.setConfig({ privacy: privacyPatch });
        render();
      }

      render();

      const unsubs = [];
      if (api) {
        Promise.all([api.getConfig?.(), api.getTelemetryStats?.()])
          .then(([cfg, st]) => {
            if (cfg) config = cfg;
            if (st) stats = st;
            render();
          })
          .catch((err) => console.warn("[TypeMod] Failed to load telemetry state:", err));

        if (api.onConfigChanged) {
          unsubs.push(
            api.onConfigChanged((next) => {
              config = next;
              render();
            })
          );
        }
        if (api.onTelemetryStats) {
          unsubs.push(
            api.onTelemetryStats((next) => {
              stats = next;
              render();
            })
          );
        }
      }

      return () => {
        for (const fn of unsubs) fn();
      };
    }
  };
}
