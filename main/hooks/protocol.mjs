import fs from "node:fs";
import path from "node:path";
import { app, net, protocol } from "electron";

const MIME_TYPES = {
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".webp": "image/webp",
  ".html": "text/html; charset=utf-8"
};

const MOD_MARKER = "/__mod__/";

export function installProtocolHooks({ modRoot }) {
  const rendererDir = path.join(modRoot, "renderer");
  const chunkPatches = [];
  const patchResults = new Map();

  // Capture unwrapped net.fetch before any plugin wraps network APIs.
  const rawNetFetch = net.fetch.bind(net);

  function addChunkPatch(patch) {
    // patch: { id, match: RegExp | (pathname) => boolean, transform: (code, ctx) => { code, applied, note? } }
    chunkPatches.push(patch);
  }

  function getPatchStatuses() {
    return chunkPatches.map((p) => ({
      id: p.id,
      ...(patchResults.get(p.id) || { matched: false, applied: false, pathname: null })
    }));
  }

  function serveModAsset(relPath) {
    const rel = decodeURIComponent(relPath).replace(/^\/+/, "");
    const target = path.resolve(rendererDir, rel);
    const relativeToRoot = path.relative(rendererDir, target);
    if (relativeToRoot.startsWith("..") || path.isAbsolute(relativeToRoot)) {
      return new Response("Forbidden", { status: 403 });
    }
    if (!fs.existsSync(target) || !fs.statSync(target).isFile()) {
      return new Response("Not Found", { status: 404 });
    }
    const ext = path.extname(target).toLowerCase();
    const contentType = MIME_TYPES[ext] || "application/octet-stream";
    const body = fs.readFileSync(target);
    return new Response(body, {
      status: 200,
      headers: {
        "Content-Type": contentType,
        "Cache-Control": "no-store",
        "Access-Control-Allow-Origin": "*"
      }
    });
  }

  function injectIntoIndexHtml(html) {
    if (html.includes("/__mod__/bootstrap.js")) return html;
    const injection = [
      `    <link rel="stylesheet" href="./__mod__/mod.css" />`,
      `    <script type="module" crossorigin src="./__mod__/bootstrap.js"></script>`
    ].join("\n");
    if (html.includes("</head>")) {
      return html.replace("</head>", `${injection}\n  </head>`);
    }
    return `${html}\n${injection}`;
  }

  function extractDistRelativePath(pathname) {
    const normalized = pathname.replace(/\\/g, "/");
    const lower = normalized.toLowerCase();
    const marker = "/src/dist/";
    const idx = lower.lastIndexOf(marker);
    if (idx === -1) return null;
    return "/" + normalized.slice(idx + marker.length);
  }

  function registerFileProtocol() {
    try {
      protocol.handle("file", async (request) => {
        let url;
        try {
          url = new URL(request.url);
        } catch {
          return rawNetFetch(request, { bypassCustomProtocolHandlers: true });
        }

        const modIdx = url.pathname.indexOf(MOD_MARKER);
        if (modIdx !== -1) {
          return serveModAsset(url.pathname.slice(modIdx + MOD_MARKER.length));
        }

        const response = await rawNetFetch(request, { bypassCustomProtocolHandlers: true });
        if (!response || !response.ok) {
          return response;
        }

        const distPath = extractDistRelativePath(url.pathname);
        if (!distPath) {
          return response;
        }

        // Inject mod stylesheet and bootstrap module into main renderer HTML.
        if (distPath.toLowerCase() === "/index.html") {
          const html = await response.text();
          const patched = injectIntoIndexHtml(html);
          const headers = new Headers(response.headers);
          headers.delete("content-length");
          headers.set("cache-control", "no-store");
          return new Response(patched, {
            status: response.status,
            statusText: response.statusText,
            headers
          });
        }

        // Apply registered in-memory JS/CSS chunk patches.
        const matchingPatches = chunkPatches.filter((p) => {
          if (p.match instanceof RegExp) return p.match.test(distPath);
          if (typeof p.match === "function") return p.match(distPath);
          return false;
        });

        if (matchingPatches.length === 0) {
          return response;
        }

        let code = await response.text();
        let anyModified = false;

        for (const patch of matchingPatches) {
          try {
            const result = patch.transform(code, { pathname: distPath });
            const applied = Boolean(result?.applied);
            patchResults.set(patch.id, {
              matched: true,
              applied,
              pathname: distPath,
              note: result?.note || null
            });
            if (applied && typeof result.code === "string") {
              code = result.code;
              anyModified = true;
            } else {
              console.warn(
                `[TypeMod] Patch "${patch.id}" matched ${distPath} but did not apply: ${result?.note || "anchor not found"}`
              );
            }
          } catch (err) {
            patchResults.set(patch.id, {
              matched: true,
              applied: false,
              pathname: distPath,
              note: err?.message || String(err)
            });
            console.error(`[TypeMod] Patch "${patch.id}" threw on ${distPath}:`, err);
          }
        }

        const headers = new Headers(response.headers);
        headers.delete("content-length");
        if (anyModified) {
          headers.set("cache-control", "no-store");
        }
        return new Response(code, {
          status: response.status,
          statusText: response.statusText,
          headers
        });
      });

      console.log("[TypeMod] Installed file:// protocol hook");
    } catch (err) {
      console.error("[TypeMod] Failed to install file:// protocol hook:", err);
    }
  }

  if (app.isReady()) {
    registerFileProtocol();
  } else {
    app.once("ready", registerFileProtocol);
  }

  return {
    addChunkPatch,
    getPatchStatuses
  };
}
