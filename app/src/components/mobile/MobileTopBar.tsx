import { useMemo, useRef } from "react";
import { LogoMark } from "../LogoMark";
import { openMenuAt } from "../MenuHost";
import { Icon } from "../../design/icons";
import { actions } from "../../lib/actions";
import { api } from "../../lib/api";
import { formatBytes, formatSpeed } from "../../lib/format";
import { t } from "../../lib/i18n";
import { categoryIcon, displayName, matchesFilter } from "../../lib/present";
import { type AppState, counts, type SortKey, useApp } from "../../lib/store";
import { attempt, type MenuEntry, type StatusFilter, useUi } from "../../lib/ui";
import { itemMenu } from "../../views/itemMenu";
import { isMissing, listIds, useViewTitle } from "../../views/useListing";

export function MobileTopBar() {
  const title = useViewTitle();
  const view = useApp((s) => s.view);
  const items = useApp((s) => s.items);
  const progress = useApp((s) => s.progress);
  const missing = useApp((s) => s.missing);
  const categories = useApp((s) => s.categories);
  const queues = useApp((s) => s.queues);
  const projects = useApp((s) => s.grabberProjects);
  const selection = useApp((s) => s.selection);
  const search = useApp((s) => s.search);
  const sort = useApp((s) => s.sort);
  const filter = useUi((s) => s.filter);
  const limiter = useApp((s) => s.settings?.downloads.speedLimiterEnabled ?? false);
  const limit = useApp((s) => s.settings?.downloads.speedLimit ?? 0);

  const searchOpen = useUi((s) => s.mobileSearchOpen);
  const setSearchOpen = useUi((s) => s.setMobileSearchOpen);
  const searchInputRef = useRef<HTMLInputElement>(null);

  const totalSpeed = Object.values(progress).reduce((sum, p) => sum + (p.speed || 0), 0);

  const stats = useMemo(() => {
    const st = useApp.getState();
    const scoped = Object.values(items).filter((i) => {
      if (view.kind === "trash") return i.trashed;
      if (i.trashed) return false;
      if (view.kind === "category") return i.category === view.id;
      if (view.kind === "queue") return i.queueId === view.id;
      if (view.kind === "grabber") return i.grabberProject === view.id;
      if (view.kind === "status") return view.id === "finished" ? i.status === "completed" : view.id === "unfinished" ? i.status !== "completed" : true;
      return true;
    });
    const f = (k: StatusFilter) => scoped.filter((i) => matchesFilter(st.progress[i.id]?.status ?? i.status, k)).length;
    return {
      all: scoped.length,
      active: f("active"),
      queued: f("queued"),
      completed: f("completed"),
      failed: f("failed"),
      missing: scoped.filter((i) => isMissing({ ...st, missing }, i.id)).length,
    };
  }, [items, view, missing]);

  const openViewSwitcher = (el: HTMLElement) => {
    const c = counts({ items } as AppState);
    const entries: MenuEntry[] = [
      {
        label: `${t("All downloads")} (${c.all})`,
        icon: "all",
        checked: view.kind === "all",
        onSelect: () => useApp.getState().setView({ kind: "all" }),
      },
      {
        label: `${t("Unfinished")} (${c.unfinished})`,
        icon: "unfinished",
        checked: view.kind === "status" && view.id === "unfinished",
        onSelect: () => useApp.getState().setView({ kind: "status", id: "unfinished" }),
      },
      {
        label: `${t("Finished")} (${c.finished})`,
        icon: "finished",
        checked: view.kind === "status" && view.id === "finished",
        onSelect: () => useApp.getState().setView({ kind: "status", id: "finished" }),
      },
      { separator: true },
      { heading: t("Categories") },
      ...categories.map((cat) => ({
        label: `${displayName(cat.name)} (${c.byCategory[cat.id] ?? 0})`,
        icon: categoryIcon(cat),
        checked: view.kind === "category" && view.id === cat.id,
        onSelect: () => useApp.getState().setView({ kind: "category", id: cat.id }),
      })),
    ];

    if (queues.length) {
      entries.push({ separator: true }, { heading: t("Queues") });
      for (const q of queues) {
        entries.push({
          label: `${displayName(q.name)} (${c.byQueue[q.id] ?? 0})`,
          icon: q.running ? "play" : "queue",
          checked: view.kind === "queue" && view.id === q.id,
          onSelect: () => useApp.getState().setView({ kind: "queue", id: q.id }),
        });
      }
    }

    if (projects.length) {
      entries.push({ separator: true }, { heading: t("Grabber") });
      for (const p of projects) {
        entries.push({
          label: p.name,
          icon: "grabber-project",
          checked: view.kind === "grabber" && view.id === p.id,
          onSelect: () => useApp.getState().setView({ kind: "grabber", id: p.id }),
        });
      }
    }

    entries.push(
      { separator: true },
      {
        label: `${t("Trash")} (${c.trash})`,
        icon: "trash",
        checked: view.kind === "trash",
        onSelect: () => useApp.getState().setView({ kind: "trash" }),
      },
    );

    openMenuAt(el, entries);
  };

  const openMoreMenu = (el: HTMLElement) => {
    const sortEntries: { key: SortKey; label: string }[] = [
      { key: "added", label: t("Added") },
      { key: "name", label: t("Name") },
      { key: "size", label: t("Size") },
      { key: "status", label: t("Status") },
      { key: "progress", label: t("Progress") },
      { key: "speed", label: t("Speed") },
    ];
    const hasFinished = Object.values(items).some((i) => i.status === "completed" && !i.trashed);
    const hasTrash = Object.values(items).some((i) => i.trashed);

    openMenuAt(el, [
      { label: t("Start all"), icon: "start-all", onSelect: actions.resumeAll },
      { label: t("Stop all"), icon: "stop-all", onSelect: actions.pauseAll },
      {
        label: t("Select all"),
        icon: "check",
        onSelect: () => {
          const st = useApp.getState();
          st.select(listIds(st, useUi.getState().filter));
        },
      },
      { separator: true },
      {
        label: t("Sort by"),
        icon: sort.dir === 1 ? "sort-asc" : "sort-desc",
        submenu: sortEntries.map((s) => ({
          label: s.label,
          checked: sort.key === s.key,
          onSelect: () => useApp.getState().setSort(s.key),
        })),
      },
      {
        label: t("Remove completed from the list"),
        icon: "delete-completed",
        disabled: !hasFinished,
        onSelect: () => void attempt(api.removeCompleted(), t("Could not remove completed downloads")),
      },
      ...(view.kind === "trash"
        ? [
            {
              label: t("Empty trash"),
              icon: "delete" as const,
              danger: true,
              disabled: !hasTrash,
              onSelect: () => void attempt(api.emptyTrash(), t("Could not empty the trash")),
            },
          ]
        : []),
      { separator: true },
      { label: t("Settings"), icon: "settings", onSelect: () => useUi.getState().openSheet({ kind: "settings" }) },
    ]);
  };

  const chips: { value: StatusFilter; label: string; count: number }[] = [
    { value: "all", label: t("All"), count: stats.all },
    { value: "active", label: t("Active"), count: stats.active },
    { value: "queued", label: t("Waiting"), count: stats.queued },
    { value: "completed", label: t("Completed"), count: stats.completed },
    { value: "failed", label: t("Failed"), count: stats.failed },
    ...(stats.missing > 0 || filter === "missing" ? [{ value: "missing" as const, label: t("Missing"), count: stats.missing }] : []),
  ];

  return (
    <header className="m-topbar">
      {selection.length > 0 ? (
        <div className="m-selbar">
          <button
            type="button"
            className="m-iconbtn"
            aria-label={t("Clear selection")}
            onClick={() => useApp.getState().select([])}
          >
            <Icon name="close" size={19} />
          </button>
          <span className="m-selbar__count tnum">{t("{count} selected", { count: selection.length })}</span>
          <button
            type="button"
            className="m-iconbtn"
            aria-label={t("Resume")}
            onClick={() => actions.resume(selection)}
          >
            <Icon name="resume" size={19} />
          </button>
          <button
            type="button"
            className="m-iconbtn"
            aria-label={t("Pause")}
            onClick={() => actions.pause(selection)}
          >
            <Icon name="pause" size={19} />
          </button>
          <button
            type="button"
            className="m-iconbtn"
            aria-label={t("Delete")}
            onClick={() => actions.requestDelete(selection)}
          >
            <Icon name="delete" size={19} />
          </button>
          <button
            type="button"
            className="m-iconbtn"
            aria-label={t("More actions")}
            onClick={(e) => openMenuAt(e.currentTarget, itemMenu(selection))}
          >
            <Icon name="more-vertical" size={19} />
          </button>
        </div>
      ) : (
        <div className="m-topbar__row">
          <button
            type="button"
            className="m-viewpill"
            onClick={(e) => openViewSwitcher(e.currentTarget)}
          >
            <LogoMark size={18} glass="indigo" />
            <span className="m-viewpill__title">{title}</span>
            <Icon name="chevron-down" size={15} className="text-tertiary" />
          </button>
          <span className="spacer" />
          <button
            type="button"
            className={`m-speedpill tnum${limiter ? " is-limited" : ""}${totalSpeed > 0 ? " is-live" : ""}`}
            aria-label={limiter ? t("Speed limiter on · {limit}", { limit: `${formatBytes(limit)}/s` }) : t("Speed limiter off")}
            onClick={() => void actions.toggleLimiter()}
          >
            {totalSpeed > 0 && !limiter ? (
              <span className="m-speedpill__dot" aria-hidden="true" />
            ) : (
              <Icon name={limiter ? "speed-limiter" : "arrow-down"} size={13} />
            )}
            <span>{totalSpeed > 0 ? formatSpeed(totalSpeed) : limiter ? `${formatBytes(limit)}/s` : t("Speed")}</span>
          </button>
          <button
            type="button"
            className="m-iconbtn"
            aria-label={t("Search")}
            aria-pressed={searchOpen}
            onClick={() => {
              const next = !searchOpen;
              setSearchOpen(next);
              if (next) requestAnimationFrame(() => searchInputRef.current?.focus());
              else useApp.getState().setSearch("");
            }}
          >
            <Icon name="search" size={19} />
          </button>
          <button
            type="button"
            className="m-iconbtn"
            aria-label={t("More options")}
            onClick={(e) => openMoreMenu(e.currentTarget)}
          >
            <Icon name="more-vertical" size={19} />
          </button>
        </div>
      )}

      {(searchOpen || search) && (
        <div className="m-searchwrap">
          <label className="input">
            <Icon name="search" size={16} />
            <input
              ref={searchInputRef}
              value={search}
              placeholder={t("Search downloads…")}
              aria-label={t("Search downloads")}
              onChange={(e) => useApp.getState().setSearch(e.target.value)}
            />
            {search && (
              <button
                type="button"
                className="search__clear"
                aria-label={t("Clear search")}
                onClick={() => useApp.getState().setSearch("")}
              >
                <Icon name="close" size={14} />
              </button>
            )}
          </label>
        </div>
      )}

      <div className="m-chips" role="group" aria-label={t("Filter by status")}>
        {chips.map((c) => (
          <button
            key={c.value}
            type="button"
            className="m-chip"
            aria-pressed={filter === c.value}
            onClick={() => useUi.getState().setFilter(c.value)}
          >
            <span>{c.label}</span>
            <span className="m-chip__count">{c.count}</span>
          </button>
        ))}
      </div>
    </header>
  );
}
