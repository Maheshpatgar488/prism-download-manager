import { beforeEach, describe, expect, it, vi } from "vitest";
import { registerBackHandler, resetBackStackForTests } from "./backStack";
import { exitToolsTab, handleMobileBack, setToolsReturnTabForTests } from "./mobileBack";
import { useMobileNav } from "./mobileNav";
import { useApp } from "./store";
import { useUi } from "./ui";

describe("mobileBack", () => {
  beforeEach(() => {
    resetBackStackForTests();
    setToolsReturnTabForTests(null);
    useMobileNav.setState({
      tab: "downloads",
      stack: [],
      lastToolsRequest: { tab: "convert" },
      lastSendPaths: [],
    });
    useUi.setState({
      sheet: null,
      dialog: null,
      menu: null,
      mobileSearchOpen: false,
      filter: "all",
    });
    useApp.setState({
      selection: [],
      search: "",
      view: { kind: "all" },
    });
  });

  it("closes registered LIFO overlays (nested modals / action submenus) strictly top-down", () => {
    const order: string[] = [];
    const r1 = registerBackHandler(() => {
      order.push("settings");
      return true;
    });
    const r2 = registerBackHandler(() => {
      order.push("category");
      return true;
    });

    expect(handleMobileBack()).toBe("handled");
    expect(order).toEqual(["category"]);
    r2.unregister();

    expect(handleMobileBack()).toBe("handled");
    expect(order).toEqual(["category", "settings"]);
    r1.unregister();

    expect(handleMobileBack()).toBe("exit");
  });

  it("pops route stack before switching tabs", () => {
    useMobileNav.getState().pushRoute({ name: "addurl" });
    useMobileNav.getState().pushRoute({ name: "details", id: "item-1" });

    expect(handleMobileBack()).toBe("handled");
    expect(useMobileNav.getState().stack).toEqual([{ name: "addurl" }]);

    expect(handleMobileBack()).toBe("handled");
    expect(useMobileNav.getState().stack).toEqual([]);
    expect(handleMobileBack()).toBe("exit");
  });

  it("returns from tools to previous hub tab via Back or exitToolsTab", () => {
    useMobileNav.getState().setTab("hub");
    useMobileNav.getState().openPayload({ kind: "tools", request: { tab: "convert" } });
    expect(useMobileNav.getState().tab).toBe("tools");

    expect(handleMobileBack()).toBe("handled");
    expect(useMobileNav.getState().tab).toBe("hub");

    expect(handleMobileBack()).toBe("handled");
    expect(useMobileNav.getState().tab).toBe("downloads");

    useMobileNav.getState().setTab("hub");
    useMobileNav.getState().openPayload({ kind: "tools", request: { tab: "shrink" } });
    exitToolsTab();
    expect(useMobileNav.getState().tab).toBe("hub");
  });

  it("steps back cleanly through downloads selection, search, chip filter, scoped view, and root exit", () => {
    const setSearch = vi.spyOn(useApp.getState(), "setSearch");
    useApp.setState({ selection: ["a"], search: "ubuntu", view: { kind: "trash" } });
    useUi.setState({ mobileSearchOpen: true, filter: "active" });

    expect(handleMobileBack()).toBe("handled");
    expect(useApp.getState().selection).toEqual([]);

    expect(handleMobileBack()).toBe("handled");
    expect(useUi.getState().mobileSearchOpen).toBe(false);
    expect(setSearch).toHaveBeenCalledWith("");
    expect(useApp.getState().search).toBe("");

    expect(handleMobileBack()).toBe("handled");
    expect(useUi.getState().filter).toBe("all");

    expect(handleMobileBack()).toBe("handled");
    expect(useApp.getState().view).toEqual({ kind: "all" });

    expect(handleMobileBack()).toBe("exit");
    setSearch.mockRestore();
  });
});
