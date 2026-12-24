import { beforeEach, describe, expect, it } from "vitest";
import { mapOpenRoutePayload, useMobileNav } from "./mobileNav";
import { hexEncode } from "./route";

describe("mobileNav", () => {
  beforeEach(() => {
    useMobileNav.setState({
      tab: "downloads",
      stack: [],
      lastToolsRequest: { tab: "convert" },
      lastSendPaths: [],
    });
  });

  it("maps open-route payloads to typed routes", () => {
    expect(mapOpenRoutePayload({ kind: "addurl" })).toEqual({ name: "addurl" });
    expect(mapOpenRoutePayload({ kind: "details", id: "abc" })).toEqual({ name: "details", id: "abc" });
    const encoded = hexEncode("magnet:?xt=urn:btih:123");
    expect(mapOpenRoutePayload({ kind: "torrent", id: encoded })).toEqual({
      name: "torrent",
      source: "magnet:?xt=urn:btih:123",
    });
    expect(mapOpenRoutePayload({ kind: "send", request: { paths: ["/tmp/a.zip"] } })).toEqual({
      name: "send",
      paths: ["/tmp/a.zip"],
    });
  });

  it("routes tools and send directly to bottom nav tabs while stacking modal views", () => {
    useMobileNav.getState().openPayload({ kind: "capture", id: "c1" });
    expect(useMobileNav.getState().stack).toEqual([{ name: "capture", id: "c1" }]);

    useMobileNav.getState().openPayload({ kind: "tools", request: { tab: "convert", paths: ["/a.txt"] } });
    expect(useMobileNav.getState().tab).toBe("tools");
    expect(useMobileNav.getState().stack).toEqual([]);
    expect(useMobileNav.getState().lastToolsRequest.paths).toEqual(["/a.txt"]);

    useMobileNav.getState().openPayload({ kind: "details", id: "d9" });
    expect(useMobileNav.getState().stack).toEqual([{ name: "details", id: "d9" }]);
    useMobileNav.getState().popRoute();
    expect(useMobileNav.getState().stack).toEqual([]);
  });
});
