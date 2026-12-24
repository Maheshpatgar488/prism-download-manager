import { dispatchBackStack } from "./backStack";
import { type MobileTab, useMobileNav } from "./mobileNav";
import { useApp } from "./store";
import { useUi } from "./ui";

let toolsReturnTab: MobileTab | null = null;
let subscribed = false;

export function ensureMobileBackTracking() {
  if (subscribed) return;
  subscribed = true;
  useMobileNav.subscribe((state, prev) => {
    if (state.tab === "tools" && prev.tab !== "tools") {
      toolsReturnTab = prev.tab;
    } else if (state.tab !== "tools") {
      toolsReturnTab = null;
    }
  });
}

export function setToolsReturnTabForTests(tab: MobileTab | null) {
  toolsReturnTab = tab;
}

export function exitToolsTab() {
  const dest = toolsReturnTab && toolsReturnTab !== "tools" ? toolsReturnTab : "hub";
  toolsReturnTab = null;
  useMobileNav.getState().setTab(dest);
}

/**
 * Handles an Android Back button press or edge back swipe.
 * Returns "handled" if an in-app layer stepped back, or "exit" when at the root screen.
 */
export function handleMobileBack(): "handled" | "exit" {
  ensureMobileBackTracking();

  // 1. Topmost overlay / modal / action sheet / submenu / popover (strict LIFO order)
  if (dispatchBackStack()) return "handled";

  // 2. Fallback store overlays if any exist without a mounted sheet
  const ui = useUi.getState();
  if (ui.menu) {
    ui.closeMenu();
    return "handled";
  }
  if (ui.dialog) {
    ui.closeDialog();
    return "handled";
  }
  if (ui.sheet) {
    ui.closeSheet();
    return "handled";
  }

  // 3. Single-WebView modal route stack (Add URL, Capture, Details, Batch, Video, Torrent, Model, Complete)
  const nav = useMobileNav.getState();
  if (nav.stack.length > 0) {
    nav.popRoute();
    return "handled";
  }

  // 4. Embedded Tools page returns to its caller tab (usually More hub or Downloads)
  if (nav.tab === "tools") {
    exitToolsTab();
    return "handled";
  }

  // 5. Non-home bottom tabs return to Downloads
  if (nav.tab !== "downloads") {
    nav.setTab("downloads");
    return "handled";
  }

  // 6. Downloads home state cleanup: selection -> search -> status chip filter -> scoped view
  const app = useApp.getState();
  if (app.selection.length > 0) {
    app.select([]);
    return "handled";
  }
  if (ui.mobileSearchOpen || app.search.length > 0) {
    ui.setMobileSearchOpen(false);
    if (app.search.length > 0) app.setSearch("");
    return "handled";
  }
  if (ui.filter !== "all") {
    ui.setFilter("all");
    return "handled";
  }
  if (app.view.kind !== "all") {
    app.setView({ kind: "all" });
    return "handled";
  }

  return "exit";
}

declare global {
  interface Window {
    __prismAndroidBack?: () => "handled" | "exit";
  }
}

export function installMobileBackHandler() {
  ensureMobileBackTracking();
  if (typeof window !== "undefined") {
    window.__prismAndroidBack = handleMobileBack;
  }
}
