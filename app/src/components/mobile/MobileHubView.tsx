import { useEffect, useMemo, useRef, useState } from "react";
import { SpeedChart } from "../Visuals";
import { Icon, type IconName } from "../../design/icons";
import { api } from "../../lib/api";
import { formatSpeed } from "../../lib/format";
import { t } from "../../lib/i18n";
import { useMobileNav } from "../../lib/mobileNav";
import { IS_ANDROID, openFolderLabel } from "../../lib/platform";
import { Ring } from "../../lib/ring";
import { hexEncode } from "../../lib/route";
import { openTools, selectedFilePaths } from "../../lib/tools";
import { type AppState, counts, useApp } from "../../lib/store";
import { attempt, toast, useUi } from "../../lib/ui";
import { pickFile } from "../../lib/win";

export function MobileHubView() {
  const capabilities = useApp((s) => s.capabilities);
  const items = useApp((s) => s.items);
  const progress = useApp((s) => s.progress);
  const setTab = useMobileNav((s) => s.setTab);
  const setView = useApp((s) => s.setView);
  const c = useMemo(() => counts({ items } as AppState), [items]);
  const [notifOk, setNotifOk] = useState<boolean | null>(null);

  const ring = useRef(new Ring(40));
  const [samples, setSamples] = useState<number[]>([]);
  useEffect(() => {
    const sample = () => {
      const total = Object.values(useApp.getState().progress).reduce((sum, p) => sum + (p.speed || 0), 0);
      ring.current.push(total);
      setSamples(ring.current.values());
    };
    sample();
    const timer = window.setInterval(sample, 1000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!IS_ANDROID) return;
    void api.androidCheckNotifications().then(setNotifOk, () => setNotifOk(null));
  }, []);

  const totalSpeed = Object.values(progress).reduce((sum, p) => sum + (p.speed || 0), 0);

  const toolsTiles: { icon: IconName; title: string; sub: string; badge?: number; run: () => void | Promise<void> }[] = [
    {
      icon: "compressed",
      title: capabilities.mediaFfmpeg ? t("Tools & converter") : t("Pack into ZIP"),
      sub: capabilities.mediaFfmpeg ? t("Convert, shrink & ZIP") : t("Bundle files into archive"),
      run: () => openTools({ tab: "convert", paths: selectedFilePaths() }),
    },
    {
      icon: "grabber",
      title: t("Site grabber"),
      sub: t("Crawl pages for files"),
      run: () => useUi.getState().openSheet({ kind: "grabber", projectId: null }),
    },
    {
      icon: "model",
      title: t("AI models"),
      sub: t("Hugging Face hub"),
      run: () => void attempt(api.openWindow("model"), t("Could not open AI model downloader")),
    },
    {
      icon: "torrent",
      title: t("Import .torrent"),
      sub: t("Pick local torrent file"),
      run: async () => {
        const path = await pickFile([{ name: t("Torrent files"), extensions: ["torrent"] }]);
        if (path) await attempt(api.openWindow("torrent", hexEncode(path)), t("Could not open the torrent"));
      },
    },
  ];

  const manageTiles: { icon: IconName; title: string; sub: string; badge?: number; run: () => void | Promise<void> }[] = [
    {
      icon: "scheduler",
      title: t("Scheduler"),
      sub: t("Automated queue times"),
      run: () => useUi.getState().openSheet({ kind: "scheduler" }),
    },
    {
      icon: "stats",
      title: t("Statistics"),
      sub: t("Speed & download totals"),
      run: () => useUi.getState().openSheet({ kind: "settings", section: "statistics" }),
    },
    {
      icon: "folder-open",
      title: openFolderLabel(),
      sub: IS_ANDROID ? t("Saved in Downloads/Prism") : t("Open default folder"),
      run: () => void attempt(api.revealPath(""), t("Could not open the folder")),
    },
    {
      icon: "trash",
      title: t("Trash"),
      sub: c.trash ? t("{count} items", { count: c.trash }) : t("Empty"),
      badge: c.trash || undefined,
      run: () => {
        setView({ kind: "trash" });
        setTab("downloads");
      },
    },
  ];

  return (
    <>
      <header className="m-topbar">
        <div className="m-topbar__row" style={{ justifyContent: "space-between" }}>
          <h2 className="m-topbar__title">{t("More")}</h2>
          <button
            type="button"
            className="btn"
            onClick={() => useUi.getState().openSheet({ kind: "settings" })}
          >
            <Icon name="settings" size={16} /> {t("Settings")}
          </button>
        </div>
      </header>
      <div className="m-scroll m-scroll--hub">
        <section className="m-qcard" style={{ marginBottom: 14 }}>
          <div className="m-qcard__top">
            <div className="m-qcard__meta">
              <div className="t-overline">{t("Throughput")}</div>
              <div className="speedcard__val tnum">{totalSpeed ? formatSpeed(totalSpeed) : "0 B/s"}</div>
            </div>
          </div>
          <SpeedChart samples={samples} height={92} labels={false} />
        </section>

        {IS_ANDROID && notifOk === false && (
          <section className="m-banner" style={{ marginBottom: 14 }}>
            <Icon name="bell" size={20} className="text-accent" />
            <div className="m-banner__body">
              <div className="m-banner__title">{t("Enable background notifications")}</div>
              <div className="m-banner__text">{t("Allow notifications so Android keeps download progress visible and lets you pause from the shade.")}</div>
            </div>
            <button
              type="button"
              className="btn btn--primary"
              onClick={async () => {
                const granted = await attempt(api.androidRequestNotifications(), t("Could not request notifications"));
                if (granted) {
                  setNotifOk(true);
                  toast(t("Notifications enabled"), { kind: "success" });
                }
              }}
            >
              {t("Allow")}
            </button>
          </section>
        )}

        <div className="m-section-head">
          <h2>{t("Tools & sources")}</h2>
        </div>
        <div className="m-grid">
          {toolsTiles.map((tile) => (
            <button key={tile.title} type="button" className="m-hubtile" onClick={() => void tile.run()}>
              <div className="m-hubtile__head">
                <Icon name={tile.icon} size={20} className="text-accent" />
                <Icon name="chevron-right" size={15} className="text-tertiary" />
              </div>
              <div className="m-hubtile__title">{tile.title}</div>
              <div className="m-hubtile__sub">{tile.sub}</div>
            </button>
          ))}
        </div>

        <div className="m-section-head">
          <h2>{t("Manage")}</h2>
        </div>
        <div className="m-grid">
          {manageTiles.map((tile) => (
            <button key={tile.title} type="button" className="m-hubtile" onClick={() => void tile.run()}>
              <div className="m-hubtile__head">
                <Icon name={tile.icon} size={20} className="text-secondary" />
                {tile.badge != null ? <span className="count">{tile.badge}</span> : <Icon name="chevron-right" size={15} className="text-tertiary" />}
              </div>
              <div className="m-hubtile__title">{tile.title}</div>
              <div className="m-hubtile__sub">{tile.sub}</div>
            </button>
          ))}
        </div>

        <div className="m-section-head">
          <h2>Prism</h2>
        </div>
        <div className="card m-hublist">
          <button
            type="button"
            className="m-action"
            onClick={() => useUi.getState().openSheet({ kind: "settings" })}
          >
            <Icon name="settings" size={18} className="text-secondary" />
            <span className="m-action__text">{t("Settings")}</span>
            <Icon name="chevron-right" size={16} className="text-tertiary" />
          </button>
          <div className="m-actions__sep" />
          <button
            type="button"
            className="m-action"
            onClick={() => useUi.getState().openSheet({ kind: "guide" })}
          >
            <Icon name="info" size={18} className="text-secondary" />
            <span className="m-action__text">{t("User guide")}</span>
            <Icon name="chevron-right" size={16} className="text-tertiary" />
          </button>
          <div className="m-actions__sep" />
          <button
            type="button"
            className="m-action"
            onClick={() => useUi.getState().openSheet({ kind: "whatsnew" })}
          >
            <Icon name="star" size={18} className="text-secondary" />
            <span className="m-action__text">{t("What's new")}</span>
            <Icon name="chevron-right" size={16} className="text-tertiary" />
          </button>
        </div>
      </div>
    </>
  );
}
