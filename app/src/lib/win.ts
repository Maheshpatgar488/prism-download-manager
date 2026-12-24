// Current-window controls. All are no-ops outside Tauri (browser preview).

import { api, inTauri } from "./api";
import { demoHost } from "./demoHost";
import { exitToolsTab } from "./mobileBack";
import { useMobileNav } from "./mobileNav";
import { IS_ANDROID, isMobileViewport } from "./platform";

async function current() {
  if (!inTauri) return null;
  const { getCurrentWindow } = await import("@tauri-apps/api/window");
  return getCurrentWindow();
}

export const win = {
  show: async () => {
    if (IS_ANDROID) return;
    const w = await current();
    if (w) {
      await w.show();
      await w.setFocus();
    }
  },
  /** Closes this window for good (dialogs are destroyed, not kept hidden); the main window
   * goes through the normal close request (to the tray, if enabled). On single-WebView mobile
   * it pops the top route sheet or returns from embedded tool views instead. */
  close: async () => {
    if (IS_ANDROID || isMobileViewport()) {
      const nav = useMobileNav.getState();
      if (nav.stack.length > 0) {
        nav.popRoute();
        return;
      }
      if (nav.tab === "tools") {
        exitToolsTab();
        return;
      }
      if (nav.tab !== "downloads") {
        nav.setTab("downloads");
        return;
      }
    }
    demoHost()?.close(window);
    const w = await current();
    if (!w) return;
    if (w.label === "main") await w.close();
    else await api.disposeWindow().catch(() => w.destroy());
  },
  minimize: async () => {
    if (IS_ANDROID) return;
    return (await current())?.minimize();
  },
  toggleMaximize: async () => {
    if (IS_ANDROID) return;
    return (await current())?.toggleMaximize();
  },
  isMaximized: async () => {
    if (IS_ANDROID) return false;
    return (await (await current())?.isMaximized()) ?? false;
  },
  onResized: async (cb: () => void) => {
    if (IS_ANDROID) return undefined;
    return (await current())?.onResized(cb);
  },
  setAlwaysOnTop: async (on: boolean) => {
    if (IS_ANDROID) return;
    return (await current())?.setAlwaysOnTop(on);
  },
};

function mimeTypesFromFilters(filters?: { name: string; extensions: string[] }[]): string[] {
  if (!filters?.length) return ["*/*"];
  const mimes = new Set<string>();
  for (const f of filters) {
    for (const ext of f.extensions) {
      switch (ext.toLowerCase()) {
        case "torrent":
          mimes.add("application/x-bittorrent");
          break;
        case "json":
          mimes.add("application/json");
          break;
        case "txt":
        case "log":
          mimes.add("text/plain");
          break;
        default:
          mimes.add("*/*");
          break;
      }
    }
  }
  return [...mimes];
}

/** Folder picker (plugin-dialog). Returns null when cancelled, outside Tauri, or on Scoped Storage Android. */
export async function pickFolder(defaultPath?: string): Promise<string | null> {
  if (!inTauri || IS_ANDROID) return null;
  const { open } = await import("@tauri-apps/plugin-dialog");
  const r = await open({ directory: true, multiple: false, defaultPath });
  return typeof r === "string" ? r : null;
}

export async function pickFile(filters: { name: string; extensions: string[] }[]): Promise<string | null> {
  if (!inTauri) return null;
  if (IS_ANDROID) {
    const picked = await api.androidPickFiles(false, mimeTypesFromFilters(filters));
    return picked[0] ?? null;
  }
  const { open } = await import("@tauri-apps/plugin-dialog");
  const r = await open({ directory: false, multiple: false, filters });
  return typeof r === "string" ? r : null;
}

export async function pickFiles(mimeTypes: string[] = ["*/*"]): Promise<string[]> {
  if (!inTauri) return [];
  if (IS_ANDROID) {
    return api.androidPickFiles(true, mimeTypes);
  }
  const { open } = await import("@tauri-apps/plugin-dialog");
  const r = await open({ directory: false, multiple: true });
  return Array.isArray(r) ? r : typeof r === "string" ? [r] : [];
}

export async function pickSavePath(defaultPath: string, filters: { name: string; extensions: string[] }[]): Promise<string | null> {
  if (!inTauri || IS_ANDROID) return null;
  const { save } = await import("@tauri-apps/plugin-dialog");
  return save({ defaultPath, filters });
}

// The clipboard goes through Rust in the app: WebView2 would show a permission prompt
// for navigator.clipboard.readText().
export async function copyText(text: string) {
  try {
    if (inTauri) {
      const { invoke } = await import("@tauri-apps/api/core");
      await invoke("clipboard_write", { text });
    } else {
      await navigator.clipboard.writeText(text);
    }
    return true;
  } catch {
    return false;
  }
}

export async function readClipboardText(): Promise<string> {
  try {
    if (inTauri) {
      const { invoke } = await import("@tauri-apps/api/core");
      return await invoke<string>("clipboard_read");
    }
    // The website's demo never asks to read the visitor's clipboard.
    if (demoHost()) return "";
    return await navigator.clipboard.readText();
  } catch {
    return "";
  }
}
