// Single-WebView mobile navigation store (tabs + overlay sheet stack) matching native Android navigation.

import { useEffect, useState } from "react";
import { create } from "zustand";
import { IS_ANDROID, isMobileViewport, MOBILE_MEDIA_QUERY } from "./platform";
import { hexDecode, type Route } from "./route";
import type { ToolsRequest } from "./media";

export type MobileTab = "downloads" | "queues" | "tools" | "send" | "hub";

export function useIsMobileLayout(): boolean {
  const [mobile, setMobile] = useState(() => isMobileViewport());
  useEffect(() => {
    const sync = () => {
      const next = isMobileViewport();
      setMobile(next);
      document.documentElement.dataset.mobile = IS_ANDROID || next ? "1" : "0";
      document.documentElement.dataset.android = IS_ANDROID ? "1" : "0";
    };
    sync();
    const mq = window.matchMedia?.(MOBILE_MEDIA_QUERY);
    mq?.addEventListener?.("change", sync);
    window.addEventListener("resize", sync);
    return () => {
      mq?.removeEventListener?.("change", sync);
      window.removeEventListener("resize", sync);
    };
  }, []);
  return mobile;
}

export interface OpenRoutePayload {
  kind: string;
  id?: string | null;
  request?: Record<string, unknown> | null;
}

export function mapOpenRoutePayload(payload: OpenRoutePayload): Route | null {
  const { kind, id, request } = payload;
  switch (kind) {
    case "addurl":
      return { name: "addurl" };
    case "capture":
    case "batch":
    case "video":
    case "complete":
    case "details":
    case "progress":
    case "torrentfiles":
      return id ? { name: kind, id } : null;
    case "torrent":
      return id ? { name: "torrent", source: hexDecode(id) } : null;
    case "model":
      return { name: "model", source: id ? hexDecode(id) : "" };
    case "tools": {
      const r = (request ?? {}) as Partial<ToolsRequest>;
      const tab = r.tab === "shrink" ? "shrink" : "convert";
      return { name: "tools", request: { ...r, tab } };
    }
    case "send": {
      const pathsRaw = request?.paths;
      const paths = Array.isArray(pathsRaw) ? pathsRaw.filter((p): p is string => typeof p === "string") : [];
      return { name: "send", paths };
    }
    case "main":
      return { name: "main" };
    default:
      return null;
  }
}

interface MobileNavState {
  tab: MobileTab;
  stack: Route[];
  lastToolsRequest: ToolsRequest;
  lastSendPaths: string[];
  setTab: (tab: MobileTab) => void;
  pushRoute: (route: Route) => void;
  replaceTopRoute: (route: Route) => void;
  popRoute: () => void;
  closeRouteKind: (name: Route["name"]) => void;
  clearRoutes: () => void;
  openPayload: (payload: OpenRoutePayload) => void;
}

export const useMobileNav = create<MobileNavState>((set, get) => ({
  tab: "downloads",
  stack: [],
  lastToolsRequest: { tab: "convert" },
  lastSendPaths: [],

  setTab: (tab) => set({ tab }),

  pushRoute: (route) => {
    if (route.name === "main") {
      set({ stack: [] });
      return;
    }
    if (route.name === "tools") {
      set({ tab: "tools", stack: [], lastToolsRequest: route.request });
      return;
    }
    if (route.name === "send") {
      set({ tab: "send", stack: [], lastSendPaths: route.paths });
      return;
    }
    const prev = get().stack;
    // Deduplicate identical consecutive route or details/progress for the same download.
    const top = prev[prev.length - 1];
    if (top && JSON.stringify(top) === JSON.stringify(route)) return;
    set({ stack: [...prev, route] });
  },

  replaceTopRoute: (route) => {
    const prev = get().stack;
    if (!prev.length) {
      get().pushRoute(route);
      return;
    }
    set({ stack: [...prev.slice(0, -1), route] });
  },

  popRoute: () => set((s) => ({ stack: s.stack.slice(0, -1) })),

  closeRouteKind: (name) =>
    set((s) => {
      const idx = s.stack.findLastIndex((r) => r.name === name);
      if (idx < 0) return s;
      return { stack: [...s.stack.slice(0, idx), ...s.stack.slice(idx + 1)] };
    }),

  clearRoutes: () => set({ stack: [] }),

  openPayload: (payload) => {
    const route = mapOpenRoutePayload(payload);
    if (route) get().pushRoute(route);
  },
}));
