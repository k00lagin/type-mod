import { BrowserWindow, ipcMain } from "electron";

export function installIpcHooks() {
  const onInterceptors = new Map();
  const handleInterceptors = new Map();

  const originalOn = ipcMain.on.bind(ipcMain);
  const originalHandle = ipcMain.handle.bind(ipcMain);

  function interceptOn(channel, fn) {
    const list = onInterceptors.get(channel) || [];
    list.push(fn);
    onInterceptors.set(channel, list);
  }

  function interceptHandle(channel, fn) {
    const list = handleInterceptors.get(channel) || [];
    list.push(fn);
    handleInterceptors.set(channel, list);
  }

  ipcMain.on = function patchedIpcOn(channel, listener) {
    return originalOn(channel, (event, ...args) => {
      const chain = onInterceptors.get(channel);
      if (chain && chain.length > 0) {
        for (const interceptor of chain) {
          try {
            const verdict = interceptor(event, ...args);
            if (verdict && verdict.block === true) {
              return;
            }
          } catch (err) {
            console.error(`[TypeMod] ipcMain.on interceptor error on "${channel}":`, err);
          }
        }
      }
      return listener(event, ...args);
    });
  };

  ipcMain.handle = function patchedIpcHandle(channel, listener) {
    return originalHandle(channel, async (event, ...args) => {
      const chain = handleInterceptors.get(channel);
      if (chain && chain.length > 0) {
        for (const interceptor of chain) {
          try {
            const verdict = await interceptor(event, ...args);
            if (verdict && verdict.block === true) {
              return verdict.value;
            }
          } catch (err) {
            console.error(`[TypeMod] ipcMain.handle interceptor error on "${channel}":`, err);
          }
        }
      }
      return listener(event, ...args);
    });
  };

  function handleMod(channel, listener) {
    return originalHandle(channel, listener);
  }

  function broadcast(channel, payload) {
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) {
        try {
          win.webContents.send(channel, payload);
        } catch {
        }
      }
    }
  }

  return {
    interceptOn,
    interceptHandle,
    handleMod,
    broadcast
  };
}
