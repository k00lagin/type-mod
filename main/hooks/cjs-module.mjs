import Module from "node:module";

/**
 * Lightweight zero-touch hook over Node's CommonJS Module._load so plugins can
 * wrap stock CommonJS helper modules inside _app.asar without modifying the archive.
 */
export function installCjsModuleHooks() {
  const hooks = [];
  const hookResults = new Map();
  const originalLoad = Module._load;

  function addModuleHook(hook) {
    // hook: { id, match: RegExp | (normalizedPath, request) => boolean, transform: (exports, ctx) => exports }
    hooks.push(hook);
  }

  function getHookStatuses() {
    return hooks.map((h) => ({
      id: h.id,
      ...(hookResults.get(h.id) || { matched: false, applied: false, filename: null })
    }));
  }

  Module._load = function patchedModuleLoad(request, parent, isMain) {
    const exportsObj = originalLoad.call(this, request, parent, isMain);
    if (hooks.length === 0 || typeof request !== "string") {
      return exportsObj;
    }

    // Fast path: skip built-in modules and bare package names unless a hook matches the request string
    let resolved = null;
    try {
      resolved = Module._resolveFilename(request, parent, isMain);
    } catch {
      return exportsObj;
    }

    if (typeof resolved !== "string") return exportsObj;
    const normalized = resolved.replace(/\\/g, "/");

    let current = exportsObj;
    for (const hook of hooks) {
      let matched = false;
      try {
        if (hook.match instanceof RegExp) matched = hook.match.test(normalized);
        else if (typeof hook.match === "function") matched = Boolean(hook.match(normalized, request));
      } catch {
        matched = false;
      }
      if (!matched) continue;

      const prevStatus = hookResults.get(hook.id);
      if (prevStatus?.applied && prevStatus.filename === normalized) {
        continue;
      }

      try {
        const result = hook.transform(current, { filename: normalized, request });
        if (result !== undefined) {
          current = result;
        }
        hookResults.set(hook.id, {
          matched: true,
          applied: true,
          filename: normalized
        });
      } catch (err) {
        hookResults.set(hook.id, {
          matched: true,
          applied: false,
          filename: normalized,
          note: err?.message || String(err)
        });
        console.error(`[TypeMod] CJS module hook "${hook.id}" threw on ${normalized}:`, err);
      }
    }

    return current;
  };

  return {
    addModuleHook,
    getHookStatuses
  };
}
