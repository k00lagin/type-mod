export function createPluginManager(context) {
  const plugins = [];

  function register(plugin) {
    if (!plugin || typeof plugin.id !== "string") {
      throw new Error("Plugin must have a string id");
    }
    plugins.push(plugin);
  }

  async function initAll() {
    for (const plugin of plugins) {
      try {
        if (typeof plugin.setup === "function") {
          await plugin.setup(context);
        }
        console.log(`[TypeMod] Plugin loaded: ${plugin.id}`);
      } catch (err) {
        console.error(`[TypeMod] Plugin "${plugin.id}" failed to initialize:`, err);
      }
    }
  }

  function list() {
    return plugins.map((p) => ({
      id: p.id,
      name: p.name || p.id,
      version: p.version || "0.1.0",
      description: p.description || ""
    }));
  }

  return {
    register,
    initAll,
    list
  };
}
