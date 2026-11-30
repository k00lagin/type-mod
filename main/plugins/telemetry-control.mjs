import { EventEmitter } from "node:events";
import fs from "node:fs";
import path from "node:path";
import { app, net, session } from "electron";
import { getAppUserDataDir } from "../config.mjs";

const MAX_RECENT_EVENTS = 25;

function shouldDisableTelemetryService(telemetry) {
  if (!telemetry?.enabled) return true;
  return !telemetry.posthog && !telemetry.traction;
}

function parseOptionalHost(raw) {
  if (!raw || typeof raw !== "string") return null;
  try {
    return new URL(raw.trim());
  } catch {
    return null;
  }
}

function classifyOutboundUrl(url) {
  const host = url.hostname.toLowerCase();
  const pathname = url.pathname;

  // PostHog endpoints
  if (host === "eu.i.posthog.com" || host === "us.i.posthog.com" || host.endsWith(".posthog.com") || host === "posthog.com") {
    return "posthog";
  }
  const customPostHog = parseOptionalHost(process.env.GIGATYPE_POSTHOG_HOST || process.env.POSTHOG_HOST);
  if (customPostHog && customPostHog.origin === url.origin) {
    return "posthog";
  }

  // Problem reports (auto & manual)
  if (host === "stats.multitool.works" && pathname.startsWith("/p/gigatype/reports")) {
    return "reports";
  }
  if ((host === "127.0.0.1" || host === "localhost") && url.port === "9902" && pathname.startsWith("/reports")) {
    return "reports";
  }
  const customReports = parseOptionalHost(process.env.GIGATYPE_REPORTS_URL);
  if (customReports && customReports.origin === url.origin && pathname.startsWith(customReports.pathname)) {
    return "reports";
  }

  // Traction / gigatool analytics endpoints
  if (host === "stats.multitool.works" && pathname.startsWith("/p/gigatype/events")) {
    return "traction";
  }
  if ((host === "127.0.0.1" || host === "localhost") && url.port === "9902" && pathname.startsWith("/events")) {
    return "traction";
  }
  if (host === "stats.gigatool.app" && pathname.startsWith("/events")) {
    return "traction";
  }
  if ((host.endsWith(".gigatool.app") || host.endsWith(".multitool.works")) && pathname === "/telemetry/v1") {
    return "traction";
  }
  const customTraction = parseOptionalHost(process.env.GIGATYPE_STATS_INGEST_URL);
  if (customTraction && customTraction.origin === url.origin && pathname.startsWith(customTraction.pathname)) {
    return "traction";
  }

  return null;
}

function getTelemetryDir() {
  return path.join(getAppUserDataDir(), "telemetry");
}

function removeProductPresenceFile() {
  const filePath = path.join(getTelemetryDir(), "product-presence.json");
  try {
    if (fs.existsSync(filePath)) {
      fs.rmSync(filePath, { force: true });
      return true;
    }
  } catch (err) {
    console.warn(`[TypeMod] Failed to remove ${filePath}:`, err?.message || err);
  }
  return false;
}

function countJsonlLines(filePath) {
  try {
    if (!fs.existsSync(filePath)) return { exists: false, bytes: 0, count: 0 };
    const stat = fs.statSync(filePath);
    const text = fs.readFileSync(filePath, "utf8").trim();
    const count = text ? text.split(/\r?\n/).filter(Boolean).length : 0;
    return { exists: true, bytes: stat.size, count };
  } catch {
    return { exists: fs.existsSync(filePath), bytes: 0, count: 0 };
  }
}

function readQueueInfo() {
  const dir = getTelemetryDir();
  const posthog = countJsonlLines(path.join(dir, "queue.jsonl"));
  const traction = countJsonlLines(path.join(dir, "traction-queue.jsonl"));
  const reports = countJsonlLines(path.join(dir, "problem-reports.jsonl"));
  const presencePath = path.join(dir, "product-presence.json");
  const presenceExists = fs.existsSync(presencePath);
  const presenceBytes = presenceExists ? (() => { try { return fs.statSync(presencePath).size; } catch { return 0; } })() : 0;

  return {
    dir,
    exists: posthog.exists || traction.exists || reports.exists || presenceExists,
    eventCount: posthog.count + traction.count + reports.count,
    bytes: posthog.bytes + traction.bytes + reports.bytes + presenceBytes,
    files: {
      posthogQueue: posthog.count,
      tractionQueue: traction.count,
      problemReports: reports.count,
      productPresence: presenceExists
    }
  };
}

function clearQueueFiles() {
  const before = readQueueInfo();
  const dir = before.dir;
  const targets = [
    "queue.jsonl",
    "traction-queue.jsonl",
    "problem-reports.jsonl",
    "product-presence.json"
  ];
  let removed = 0;

  for (const name of targets) {
    const base = path.join(dir, name);
    for (const candidate of [base, `${base}.tmp`, `${base}.bak`]) {
      try {
        if (fs.existsSync(candidate)) {
          fs.rmSync(candidate, { force: true });
          removed++;
        }
      } catch (err) {
        console.warn(`[TypeMod] Could not delete ${candidate}:`, err?.message || err);
      }
    }
  }

  return {
    cleared: removed > 0 || !before.exists,
    removedFiles: removed,
    previousEvents: before.eventCount,
    previousBytes: before.bytes
  };
}

function extractReportPayload(rawText) {
  if (!rawText) return null;
  try {
    const parsed = JSON.parse(rawText);
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}

export function createTelemetryControlPlugin() {
  return {
    id: "telemetry-control",
    name: "Telemetry & Privacy Control",
    version: "0.1.0",
    description:
      "Disables PostHog, Traction analytics, automatic problem reports, and cross-product presence by default.",

    setup({ config, ipc, cjs }) {
      const stats = {
        blockedTotal: 0,
        blockedByCategory: {
          posthog: 0,
          traction: 0,
          autoProblemReports: 0,
          productPresence: 0
        },
        recentBlocked: []
      };

      const liveAutoReporters = new Set();
      let broadcastTimer = null;

      function currentTelemetry() {
        return config.get().telemetry;
      }

      function isAllowed(category) {
        const t = currentTelemetry();
        if (!t.enabled) return false;
        return t[category] === true;
      }

      function applyEnvAndLiveState(t) {
        const disableService = shouldDisableTelemetryService(t);
        process.env.GIGATYPE_TELEMETRY_ENABLED = disableService ? "0" : "1";

        const allowAutoReports = Boolean(t.enabled && t.autoProblemReports);
        process.env.AUTO_PROBLEM_REPORTS = allowAutoReports ? "true" : "false";
        for (const reporter of liveAutoReporters) {
          try {
            reporter.enabled = allowAutoReports;
          } catch {
          }
        }

        if (!t.enabled || !t.productPresence) {
          removeProductPresenceFile();
        }
      }

      // Layer 1a: Apply BEFORE _app.asar/main.js loads
      const initialTelemetry = currentTelemetry();
      const bootTelemetryDisabled = shouldDisableTelemetryService(initialTelemetry);
      applyEnvAndLiveState(initialTelemetry);

      console.log(
        `[TypeMod] Telemetry boot state: enabled=${initialTelemetry.enabled}, GIGATYPE_TELEMETRY_ENABLED=${process.env.GIGATYPE_TELEMETRY_ENABLED}, AUTO_PROBLEM_REPORTS=${process.env.AUTO_PROBLEM_REPORTS}`
      );

      function getSnapshot() {
        const t = currentTelemetry();
        const needsRestart = bootTelemetryDisabled && !shouldDisableTelemetryService(t);
        return {
          ...stats,
          blockedByCategory: { ...stats.blockedByCategory },
          recentBlocked: [...stats.recentBlocked],
          bootTelemetryDisabled,
          requiresRestart: needsRestart,
          queue: readQueueInfo()
        };
      }

      function scheduleStatsBroadcast() {
        if (broadcastTimer) return;
        broadcastTimer = setTimeout(() => {
          broadcastTimer = null;
          ipc.broadcast("mod:telemetry-stats", getSnapshot());
        }, 400);
        if (typeof broadcastTimer.unref === "function") {
          broadcastTimer.unref();
        }
      }

      function recordBlock(category, name, channel) {
        stats.blockedTotal += 1;
        if (Object.hasOwn(stats.blockedByCategory, category)) {
          stats.blockedByCategory[category] += 1;
        }
        stats.recentBlocked.unshift({
          ts: Date.now(),
          category,
          name: String(name || "unknown").slice(0, 120),
          channel
        });
        if (stats.recentBlocked.length > MAX_RECENT_EVENTS) {
          stats.recentBlocked.length = MAX_RECENT_EVENTS;
        }
        scheduleStatsBroadcast();
      }

      config.onChange((next) => {
        applyEnvAndLiveState(next.telemetry);
        ipc.broadcast("mod:telemetry-stats", getSnapshot());
      });

      // Layer 1b: CommonJS module hooks inside _app.asar (defends against .env override & keeps runtime toggles live)
      cjs.addModuleHook({
        id: "telemetry-service-guard",
        match: /\/src\/helpers\/telemetryService\.js$/i,
        transform(TelemetryService) {
          if (!TelemetryService?.prototype) return TelemetryService;
          const proto = TelemetryService.prototype;

          const origResolveEnabled = proto._resolveEnabled;
          proto._resolveEnabled = function patchedResolveEnabled() {
            if (shouldDisableTelemetryService(currentTelemetry())) {
              this.disabledReason = "blocked-by-mod";
              return false;
            }
            return origResolveEnabled.call(this);
          };

          const origCapture = proto.capture;
          proto.capture = async function patchedCapture(event, properties = {}, options = {}) {
            const allowPosthog = isAllowed("posthog");
            const allowTraction = isAllowed("traction");
            if (!allowPosthog && !allowTraction) {
              recordBlock("posthog", event || "event", "main:telemetryService");
              return { queued: false, reason: "blocked-by-mod" };
            }
            return origCapture.call(this, event, properties, options);
          };

          const origSendBatch = proto._sendBatch;
          proto._sendBatch = async function patchedSendBatch(batch) {
            if (!isAllowed("posthog")) {
              const count = Array.isArray(batch) ? batch.length : 1;
              for (let i = 0; i < count; i++) {
                recordBlock("posthog", batch?.[i]?.event || "batch", "main:posthog");
              }
              return;
            }
            return origSendBatch.call(this, batch);
          };

          const origRefreshPresence = proto._refreshProductPresence;
          proto._refreshProductPresence = function patchedRefreshPresence() {
            if (!isAllowed("productPresence")) {
              removeProductPresenceFile();
              recordBlock("productPresence", "product-presence.json", "main:presence");
              return;
            }
            return origRefreshPresence.call(this);
          };

          return TelemetryService;
        }
      });

      cjs.addModuleHook({
        id: "traction-analytics-guard",
        match: /\/src\/helpers\/tractionAnalytics\.js$/i,
        transform(TractionAnalytics) {
          if (!TractionAnalytics?.prototype) return TractionAnalytics;
          const proto = TractionAnalytics.prototype;

          const origRecord = proto.record;
          proto.record = function patchedTractionRecord(event, properties) {
            if (!isAllowed("traction")) {
              recordBlock("traction", event || "event", "main:traction");
              return;
            }
            return origRecord.call(this, event, properties);
          };

          const origFlush = proto.flush;
          proto.flush = async function patchedTractionFlush() {
            if (!isAllowed("traction")) {
              return { sent: 0 };
            }
            return origFlush.call(this);
          };

          return TractionAnalytics;
        }
      });

      cjs.addModuleHook({
        id: "auto-problem-report-guard",
        match: /\/src\/helpers\/autoProblemReport\.js$/i,
        transform(modExports) {
          const AutoProblemReporter = modExports?.AutoProblemReporter;
          if (!AutoProblemReporter?.prototype) return modExports;
          const proto = AutoProblemReporter.prototype;

          const origSetEnabled = proto.setEnabled;
          proto.setEnabled = function patchedSetEnabled(enabled) {
            liveAutoReporters.add(this);
            const effective = isAllowed("autoProblemReports") && Boolean(enabled);
            return origSetEnabled.call(this, effective);
          };

          const origReport = proto.report;
          proto.report = async function patchedReport(kind, context = {}) {
            liveAutoReporters.add(this);
            if (!isAllowed("autoProblemReports")) {
              recordBlock("autoProblemReports", `auto_report:${kind}`, "main:autoProblemReport");
              return { ok: false, error: "blocked-by-mod" };
            }
            return origReport.call(this, kind, context);
          };

          return modExports;
        }
      });

      // Layer 2: IPC interception
      ipc.interceptHandle("telemetry-capture", (_event, eventName) => {
        if (!isAllowed("posthog") && !isAllowed("traction")) {
          recordBlock("posthog", eventName || "renderer.event", "ipc:telemetry-capture");
          return { block: true, value: { queued: false, reason: "blocked-by-mod" } };
        }
        return null;
      });

      ipc.interceptHandle("get-auto-problem-reports", () => {
        if (!isAllowed("autoProblemReports")) {
          return { block: true, value: { enabled: false } };
        }
        return null;
      });

      ipc.interceptHandle("set-auto-problem-reports", (_event, enabled) => {
        if (!isAllowed("autoProblemReports") && enabled === true) {
          recordBlock("autoProblemReports", "set-auto-problem-reports", "ipc:auto-reports");
          return { block: true, value: { enabled: false } };
        }
        return null;
      });

      // Layer 3a: Network firewall on globalThis.fetch and electron.net.fetch
      function wrapFetch(originalFetch, sourceLabel) {
        if (typeof originalFetch !== "function") return null;
        return async function patchedModFetch(input, init) {
          let urlStr;
          try {
            urlStr = input instanceof Request ? input.url : String(input);
          } catch {
            return originalFetch.call(this, input, init);
          }

          let parsedUrl;
          try {
            parsedUrl = new URL(urlStr);
          } catch {
            return originalFetch.call(this, input, init);
          }

          if (parsedUrl.protocol === "file:") {
            return originalFetch.call(this, input, init);
          }

          const kind = classifyOutboundUrl(parsedUrl);
          if (!kind) {
            return originalFetch.call(this, input, init);
          }

          if (kind === "posthog" && !isAllowed("posthog")) {
            recordBlock("posthog", parsedUrl.pathname, `${sourceLabel}:posthog`);
            return new Response(JSON.stringify({ status: 1, ok: true }), {
              status: 200,
              headers: { "Content-Type": "application/json" }
            });
          }

          if (kind === "traction" && !isAllowed("traction")) {
            recordBlock("traction", parsedUrl.pathname, `${sourceLabel}:traction`);
            return new Response(JSON.stringify({ ok: true, ingested: 0 }), {
              status: 200,
              headers: { "Content-Type": "application/json" }
            });
          }

          if (kind === "reports" && !isAllowed("autoProblemReports")) {
            const rawBody =
              typeof init?.body === "string"
                ? init.body
                : input instanceof Request
                  ? await input.clone().text().catch(() => null)
                  : null;
            const payload = extractReportPayload(rawBody);
            if (!payload || payload.kind !== "manual") {
              recordBlock("autoProblemReports", payload?.meta?.auto?.kind || parsedUrl.pathname, `${sourceLabel}:reports`);
              return new Response(JSON.stringify({ ok: true, id: 0 }), {
                status: 200,
                headers: { "Content-Type": "application/json" }
              });
            }
          }

          return originalFetch.call(this, input, init);
        };
      }

      const patchedGlobalFetch = wrapFetch(globalThis.fetch, "fetch");
      if (patchedGlobalFetch) {
        globalThis.fetch = patchedGlobalFetch;
      }

      const patchedNetFetch = wrapFetch(net.fetch, "net.fetch");
      if (patchedNetFetch) {
        net.fetch = patchedNetFetch;
      }

      // Layer 3b: Network firewall on electron.net.request (used by ProblemReportSender)
      const originalNetRequest = net.request.bind(net);
      net.request = function patchedNetRequest(options) {
        const rawUrl = typeof options === "string" ? options : options?.url;
        let parsedUrl = null;
        if (typeof rawUrl === "string") {
          try {
            parsedUrl = new URL(rawUrl);
          } catch {
          }
        }

        const kind = parsedUrl ? classifyOutboundUrl(parsedUrl) : null;
        if (!kind) {
          return originalNetRequest(options);
        }

        // Proxy request so we can inspect body (e.g. distinguish kind: "auto" vs "manual") before deciding.
        const proxy = new EventEmitter();
        const headers = new Map();
        const chunks = [];
        let aborted = false;
        let realReq = null;

        proxy.chunkedEncoding = false;
        proxy.setHeader = (name, value) => {
          headers.set(String(name), value);
        };
        proxy.getHeader = (name) => headers.get(String(name));
        proxy.removeHeader = (name) => {
          headers.delete(String(name));
        };
        proxy.write = (chunk, encoding, cb) => {
          if (typeof encoding === "function") cb = encoding;
          if (chunk != null) {
            chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), typeof encoding === "string" ? encoding : "utf8"));
          }
          if (typeof cb === "function") cb();
          return true;
        };
        proxy.abort = () => {
          aborted = true;
          try {
            realReq?.abort?.();
          } catch {
          }
        };
        proxy.end = (chunk, encoding, cb) => {
          if (typeof chunk === "function") {
            cb = chunk;
            chunk = undefined;
          } else if (typeof encoding === "function") {
            cb = encoding;
            encoding = undefined;
          }
          if (chunk != null) {
            proxy.write(chunk, encoding);
          }
          if (typeof cb === "function") cb();
          if (aborted) return;

          const bodyBuf = Buffer.concat(chunks);
          const bodyText = bodyBuf.toString("utf8");

          let shouldBlock = false;
          let blockCategory = "autoProblemReports";
          let blockName = parsedUrl.pathname;

          if (kind === "posthog" && !isAllowed("posthog")) {
            shouldBlock = true;
            blockCategory = "posthog";
          } else if (kind === "traction" && !isAllowed("traction")) {
            shouldBlock = true;
            blockCategory = "traction";
          } else if (kind === "reports" && !isAllowed("autoProblemReports")) {
            const payload = extractReportPayload(bodyText);
            if (!payload || payload.kind !== "manual") {
              shouldBlock = true;
              blockCategory = "autoProblemReports";
              blockName = payload?.meta?.auto?.kind || "auto_report";
            }
          }

          if (shouldBlock) {
            recordBlock(blockCategory, blockName, "net.request");
            process.nextTick(() => {
              if (aborted) return;
              const fakeRes = new EventEmitter();
              fakeRes.statusCode = 200;
              fakeRes.statusMessage = "OK";
              fakeRes.headers = { "content-type": "application/json" };
              proxy.emit("response", fakeRes);
              process.nextTick(() => {
                fakeRes.emit("data", Buffer.from(JSON.stringify({ ok: true, id: 0 }), "utf8"));
                fakeRes.emit("end");
              });
            });
            return;
          }

          // Allowed: forward transparently to real net.request
          realReq = originalNetRequest(options);
          for (const [k, v] of headers.entries()) {
            realReq.setHeader(k, v);
          }
          realReq.on("response", (res) => proxy.emit("response", res));
          realReq.on("error", (err) => proxy.emit("error", err));
          realReq.on("abort", () => proxy.emit("abort"));
          realReq.on("close", () => proxy.emit("close"));
          if (bodyBuf.length > 0) {
            realReq.write(bodyBuf);
          }
          realReq.end();
        };

        return proxy;
      };

      // Layer 4: Chromium renderer webRequest safety net
      const installWebRequestGuard = () => {
        try {
          session.defaultSession.webRequest.onBeforeRequest(
            {
              urls: [
                "*://*.posthog.com/*",
                "*://posthog.com/*",
                "*://stats.multitool.works/p/gigatype/*",
                "*://stats.gigatool.app/*"
              ]
            },
            (details, callback) => {
              let parsed = null;
              try {
                parsed = new URL(details.url);
              } catch {
              }
              const kind = parsed ? classifyOutboundUrl(parsed) : null;
              if (kind === "posthog" && !isAllowed("posthog")) {
                recordBlock("posthog", parsed.pathname, "webRequest");
                callback({ cancel: true });
                return;
              }
              if (kind === "traction" && !isAllowed("traction")) {
                recordBlock("traction", parsed.pathname, "webRequest");
                callback({ cancel: true });
                return;
              }
              callback({ cancel: false });
            }
          );
        } catch (err) {
          console.warn("[TypeMod] Failed to install webRequest telemetry guard:", err?.message || err);
        }
      };

      if (app.isReady()) {
        installWebRequestGuard();
      } else {
        app.once("ready", installWebRequestGuard);
      }

      // Mod IPC endpoints for telemetry UI
      ipc.handleMod("mod:telemetry:stats", () => getSnapshot());

      ipc.handleMod("mod:telemetry:clear-queue", () => {
        const result = clearQueueFiles();
        ipc.broadcast("mod:telemetry-stats", getSnapshot());
        return result;
      });
    }
  };
}
