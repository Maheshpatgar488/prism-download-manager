import { MotionConfig } from "motion/react";
import { lazy, Suspense, useEffect, useState } from "react";
import { MenuHost } from "./components/MenuHost";
import { ToastHost } from "./components/ToastHost";
import { TooltipHost } from "./components/TooltipHost";
import { setCalendar, setLanguage, t } from "./lib/i18n";
import { installMobileBackHandler } from "./lib/mobileBack";
import { type OpenRoutePayload, useIsMobileLayout, useMobileNav } from "./lib/mobileNav";
import { IS_ANDROID } from "./lib/platform";
import { applyPreviewParams } from "./lib/previewParams";
import { type Route, parseRoute } from "./lib/route";
import { patchSettings } from "./lib/actions";
import { api, onAppEvent } from "./lib/api";
import { watchAsleep } from "./lib/asleep";
import { useApp } from "./lib/store";
import { attempt } from "./lib/ui";
import { stepScale } from "./lib/zoom";
import { MainWindow } from "./views/MainWindow";

installMobileBackHandler();

// Secondary windows are separate webviews; each only loads its own chunk.
const CaptureWindow = lazy(() => import("./windows/CaptureWindow"));
const AddUrlWindow = lazy(() => import("./windows/AddUrlWindow"));
const BatchWindow = lazy(() => import("./windows/BatchWindow"));
const VideoWindow = lazy(() => import("./windows/VideoWindow"));
const TorrentWindow = lazy(() => import("./windows/TorrentWindow"));
const ModelWindow = lazy(() => import("./windows/ModelWindow"));
const ToolsWindow = lazy(() => import("./windows/ToolsWindow"));
const SendWindow = lazy(() => import("./windows/SendWindow"));
const CompleteWindow = lazy(() => import("./windows/CompleteWindow"));
const DetailsWindow = lazy(() => import("./windows/DetailsWindow"));
const MiniWindow = lazy(() => import("./windows/MiniWindow"));
const DropzoneWindow = lazy(() => import("./windows/DropzoneWindow"));

function View({ route }: { route: Route }) {
  switch (route.name) {
    case "main":
      return <MainWindow />;
    case "capture":
      return <CaptureWindow id={route.id} />;
    case "addurl":
      return <AddUrlWindow />;
    case "batch":
      return <BatchWindow id={route.id} />;
    case "video":
      return <VideoWindow id={route.id} />;
    case "torrent":
      return <TorrentWindow source={route.source} />;
    case "torrentfiles":
      return <TorrentWindow itemId={route.id} />;
    case "model":
      return <ModelWindow source={route.source} />;
    case "tools":
      return <ToolsWindow request={route.request} />;
    case "send":
      return <SendWindow route={{ paths: route.paths }} />;
    case "complete":
      return <CompleteWindow id={route.id} />;
    case "details":
      return <DetailsWindow id={route.id} />;
    case "progress":
      return <DetailsWindow id={route.id} simple />;
    case "mini":
      return <MiniWindow />;
    case "dropzone":
      return <DropzoneWindow />;
  }
}

/** Ctrl+plus, Ctrl+minus and Ctrl+0 change the interface size (#86) from any window, as they
 *  zoom a page in a browser. The keys' place counts too: on a Czech keyboard Ctrl+0 types "é". */
function useZoomKeys() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
      const dir =
        e.key === "+" || e.key === "=" || e.code === "NumpadAdd"
          ? 1
          : e.key === "-" || e.code === "NumpadSubtract"
            ? -1
            : e.key === "0" || e.code === "Digit0" || e.code === "Numpad0"
              ? 0
              : null;
      const settings = useApp.getState().settings;
      if (dir === null || !settings) return;
      e.preventDefault();
      const now = settings.appearance.uiScale ?? 100;
      const next = stepScale(now, dir);
      if (next !== now) void patchSettings({ appearance: { uiScale: next } });
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
}

export function App() {
  const [route, setRoute] = useState(() => parseRoute(location.hash));
  const ready = useApp((s) => s.ready);
  const mobile = useIsMobileLayout();
  const mobileStack = useMobileNav((s) => s.stack);
  // Lightweight mode (#396) reduces motion too.
  const reduced = useApp((s) => (s.settings?.appearance.lightweight ? "reduced" : s.settings?.appearance.motion));
  // Set before the views render; changing the language or calendar remounts them in the new one.
  const lang = setLanguage(useApp((s) => s.settings?.general.language));
  const cal = setCalendar(useApp((s) => s.settings?.general.calendar));
  useZoomKeys();

  useEffect(() => {
    const on = () => setRoute(parseRoute(location.hash));
    window.addEventListener("hashchange", on);
    watchAsleep();
    void attempt(useApp.getState().init(), t("Prism could not start")).then(applyPreviewParams);
    return () => window.removeEventListener("hashchange", on);
  }, []);

  useEffect(() => {
    document.documentElement.dataset.window = route.name;
  }, [route.name]);

  // Single-WebView mobile routing: Android emits open-route / close-route to "main".
  useEffect(() => {
    if (route.name !== "main" || (!IS_ANDROID && !mobile)) return;
    let gone = false;
    let offOpen: (() => void) | undefined;
    let offClose: (() => void) | undefined;
    void onAppEvent<OpenRoutePayload>("open-route", (payload) => {
      useMobileNav.getState().openPayload(payload);
    }).then((u) => (gone ? u() : (offOpen = u)));
    void onAppEvent<{ kind: string }>("close-route", (payload) => {
      if (payload?.kind) useMobileNav.getState().closeRouteKind(payload.kind as Route["name"]);
    }).then((u) => (gone ? u() : (offClose = u)));
    return () => {
      gone = true;
      offOpen?.();
      offClose?.();
    };
  }, [route.name, mobile]);

  // Consume deep links, magnets, .torrent files, or share intents delivered to PrismActivity on Android,
  // and keep native status-bar / nav-bar / display-cutout insets synced to CSS vars.
  useEffect(() => {
    if (!IS_ANDROID) return;
    const syncInsets = () => {
      void api.androidGetSafeInsets().then((ins) => {
        if (!ins) return;
        if (ins.top <= 0 && ins.bottom <= 0 && ins.left <= 0 && ins.right <= 0) return;
        const s = document.documentElement.style;
        s.setProperty("--android-safe-top", `${Math.max(0, ins.top)}px`);
        s.setProperty("--android-safe-bottom", `${Math.max(0, ins.bottom)}px`);
        s.setProperty("--android-safe-left", `${Math.max(0, ins.left)}px`);
        s.setProperty("--android-safe-right", `${Math.max(0, ins.right)}px`);
        s.setProperty("--android-safe-ime", `${Math.max(0, ins.ime)}px`);
      }).catch(() => {});
    };
    syncInsets();
    const timer = window.setTimeout(syncInsets, 250);
    const onResize = () => syncInsets();
    const onVis = () => {
      if (document.visibilityState === "visible") {
        syncInsets();
        if (ready) void api.androidTakeIntent().catch(() => {});
      }
    };
    if (ready) void api.androidTakeIntent().catch(() => {});
    window.addEventListener("resize", onResize);
    window.addEventListener("orientationchange", onResize);
    document.addEventListener("visibilitychange", onVis);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("resize", onResize);
      window.removeEventListener("orientationchange", onResize);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [ready, route.name]);

  // The tray menu and notifications follow the language the main window uses.
  useEffect(() => {
    if (ready && route.name === "main") void api.setUiLanguage(lang).catch(() => {});
  }, [ready, route.name, lang]);

  return (
    <MotionConfig reducedMotion={reduced === "reduced" ? "always" : reduced === "full" ? "never" : "user"}>
      {ready && (
        <Suspense fallback={null}>
          <View key={`${lang}-${cal}`} route={route} />
          {route.name === "main" &&
            mobileStack.map((r, i) => (
              <Suspense key={`${r.name}-${"id" in r ? r.id : "source" in r ? r.source : i}`} fallback={null}>
                <View route={r} />
              </Suspense>
            ))}
        </Suspense>
      )}
      <TooltipHost />
      <MenuHost />
      <ToastHost />
    </MotionConfig>
  );
}
