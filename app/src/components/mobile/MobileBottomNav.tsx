import { motion } from "motion/react";
import { useMemo, useState } from "react";
import { Icon, type IconName } from "../../design/icons";
import { actions } from "../../lib/actions";
import { api } from "../../lib/api";
import { t } from "../../lib/i18n";
import { type MobileTab, useMobileNav } from "../../lib/mobileNav";
import { hexEncode } from "../../lib/route";
import { isActive, useApp } from "../../lib/store";
import { attempt, toast, useUi } from "../../lib/ui";
import { pickFile, readClipboardText } from "../../lib/win";
import { MobileBottomSheet } from "./MobileBottomSheet";

export function MobileBottomNav() {
  const tab = useMobileNav((s) => s.tab);
  const setTab = useMobileNav((s) => s.setTab);
  const clearRoutes = useMobileNav((s) => s.clearRoutes);
  const [quickOpen, setQuickOpen] = useState(false);

  const items = useApp((s) => s.items);
  const queues = useApp((s) => s.queues);
  const sendTransfers = useApp((s) => s.sendTransfers);

  const counts = useMemo(() => {
    const activeDownloads = Object.values(items).filter((i) => !i.trashed && isActive(i.status)).length;
    const runningQueues = queues.some((q) => q.running);
    const activeSends = Object.values(sendTransfers).filter((tr) => tr.state === "transferring" || tr.state === "waiting" || tr.state === "connecting").length;
    return { activeDownloads, runningQueues, activeSends };
  }, [items, queues, sendTransfers]);

  const selectTab = (next: MobileTab) => {
    clearRoutes();
    setTab(next);
  };

  const quickActions: { icon: IconName; label: string; hint: string; run: () => void | Promise<void> }[] = [
    {
      icon: "link",
      label: t("Add URL or magnet"),
      hint: t("HTTP, HTTPS, FTP, magnet, or playlist link"),
      run: () => actions.openAddUrl(),
    },
    {
      icon: "clipboard",
      label: t("Paste from clipboard"),
      hint: t("Read link from clipboard and start downloading"),
      run: async () => {
        const clip = (await readClipboardText()).trim();
        if (!clip) {
          toast(t("Clipboard is empty"), { ms: 2000 });
          actions.openAddUrl();
          return;
        }
        await actions.addUrl(clip);
      },
    },
    {
      icon: "torrent",
      label: t("Open .torrent file"),
      hint: t("Pick a torrent file from device storage"),
      run: async () => {
        const path = await pickFile([{ name: t("Torrent files"), extensions: ["torrent"] }]);
        if (path) await attempt(api.openWindow("torrent", hexEncode(path)), t("Could not open the torrent"));
      },
    },
    {
      icon: "batch",
      label: t("Batch download"),
      hint: t("Add many numbered or pasted links at once"),
      run: () => useUi.getState().openDialog({ kind: "batch" }),
    },
    {
      icon: "grabber",
      label: t("Site grabber"),
      hint: t("Crawl a webpage and pick files to download"),
      run: () => useUi.getState().openSheet({ kind: "grabber", projectId: null }),
    },
    {
      icon: "model",
      label: t("Download AI model"),
      hint: t("Hugging Face repository or direct file"),
      run: () => void attempt(api.openWindow("model"), t("Could not open AI model downloader")),
    },
  ];

  return (
    <>
      <nav className="m-nav-wrap" aria-label={t("Primary navigation")}>
        <div className="m-nav glass-strong">
          <button
            type="button"
            className={`m-nav__item${tab === "downloads" ? " is-active" : ""}`}
            aria-current={tab === "downloads" ? "page" : undefined}
            onClick={() => selectTab("downloads")}
          >
            {tab === "downloads" && <motion.span layoutId="m-nav-pill" className="m-nav__pill" transition={{ type: "spring", stiffness: 500, damping: 38 }} />}
            <span className="m-nav__icon">
              <Icon name="download" size={20} />
              {counts.activeDownloads > 0 && <span className="m-nav__badge">{counts.activeDownloads}</span>}
            </span>
            <span className="m-nav__label">{t("Downloads")}</span>
          </button>

          <button
            type="button"
            className={`m-nav__item${tab === "queues" ? " is-active" : ""}`}
            aria-current={tab === "queues" ? "page" : undefined}
            onClick={() => selectTab("queues")}
          >
            {tab === "queues" && <motion.span layoutId="m-nav-pill" className="m-nav__pill" transition={{ type: "spring", stiffness: 500, damping: 38 }} />}
            <span className="m-nav__icon">
              <Icon name="queue" size={20} />
              {counts.runningQueues && <span className="m-nav__dot" />}
            </span>
            <span className="m-nav__label">{t("Queues")}</span>
          </button>

          <button
            type="button"
            className="m-nav__add"
            aria-label={t("Add download")}
            onClick={() => setQuickOpen(true)}
          >
            <Icon name="plus" size={22} strokeWidth={2.3} />
          </button>

          <button
            type="button"
            className={`m-nav__item${tab === "send" ? " is-active" : ""}`}
            aria-current={tab === "send" ? "page" : undefined}
            onClick={() => selectTab("send")}
          >
            {tab === "send" && <motion.span layoutId="m-nav-pill" className="m-nav__pill" transition={{ type: "spring", stiffness: 500, damping: 38 }} />}
            <span className="m-nav__icon">
              <Icon name="send" size={20} />
              {counts.activeSends > 0 && <span className="m-nav__badge">{counts.activeSends}</span>}
            </span>
            <span className="m-nav__label">{t("Send")}</span>
          </button>

          <button
            type="button"
            className={`m-nav__item${tab === "hub" || tab === "tools" ? " is-active" : ""}`}
            aria-current={tab === "hub" || tab === "tools" ? "page" : undefined}
            onClick={() => selectTab("hub")}
          >
            {(tab === "hub" || tab === "tools") && <motion.span layoutId="m-nav-pill" className="m-nav__pill" transition={{ type: "spring", stiffness: 500, damping: 38 }} />}
            <span className="m-nav__icon">
              <Icon name="more" size={20} />
            </span>
            <span className="m-nav__label">{t("More")}</span>
          </button>
        </div>
      </nav>

      <MobileBottomSheet
        open={quickOpen}
        onClose={() => setQuickOpen(false)}
        title={t("New download")}
        subtitle={t("Choose how you want to add files")}
        icon={<Icon name="plus" size={18} className="text-accent" />}
      >
        <div className="m-quickgrid">
          {quickActions.map((a) => (
            <button
              key={a.label}
              type="button"
              className="m-quickitem"
              onClick={() => {
                setQuickOpen(false);
                void a.run();
              }}
            >
              <span className="file-tile" style={{ ["--tint" as string]: "var(--accent)", width: 40, height: 40, borderRadius: 12 }}>
                <Icon name={a.icon} size={20} />
              </span>
              <div className="m-quickitem__txt">
                <div className="m-quickitem__t1">{a.label}</div>
                <div className="m-quickitem__t2">{a.hint}</div>
              </div>
              <Icon name="chevron-right" size={16} className="text-tertiary" />
            </button>
          ))}
        </div>
      </MobileBottomSheet>
    </>
  );
}
