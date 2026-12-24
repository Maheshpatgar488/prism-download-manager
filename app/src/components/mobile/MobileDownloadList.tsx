import { useVirtualizer } from "@tanstack/react-virtual";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { openMenuAt } from "../MenuHost";
import { FileTile, ProgressBar } from "../Visuals";
import { Icon } from "../../design/icons";
import { actions } from "../../lib/actions";
import { api } from "../../lib/api";
import { formatDuration, formatSpeed } from "../../lib/format";
import { t } from "../../lib/i18n";
import { IS_ANDROID } from "../../lib/platform";
import { bytesLine, canPause, canResume, displayName, formatPct, metaLine, progressOf, statusView } from "../../lib/present";
import { useApp } from "../../lib/store";
import { attempt, toast } from "../../lib/ui";
import { EmptyState } from "../../views/EmptyState";
import { PostActionBanner } from "../../views/PostActionBanner";
import { UpdateBanner } from "../../views/UpdateBanner";
import { itemMenu } from "../../views/itemMenu";
import { isMissing, useVisibleIds } from "../../views/useListing";

export function MobileDownloadList() {
  const ids = useVisibleIds();
  const selection = useApp((s) => s.selection);
  const capabilities = useApp((s) => s.capabilities);
  const scrollRef = useRef<HTMLDivElement>(null);
  const selected = useMemo(() => new Set(selection), [selection]);
  const [notifOk, setNotifOk] = useState<boolean | null>(null);

  useEffect(() => {
    if (!IS_ANDROID) return;
    void api.androidCheckNotifications().then(setNotifOk, () => setNotifOk(null));
  }, []);

  const virt = useVirtualizer({
    count: ids.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => 116,
    overscan: 6,
    getItemKey: (i) => ids[i],
  });

  const toggleSelect = useCallback((id: string) => {
    const st = useApp.getState();
    const has = st.selection.includes(id);
    const next = has ? st.selection.filter((x) => x !== id) : [...st.selection, id];
    st.select(next, id);
  }, []);

  return (
    <div ref={scrollRef} className="m-scroll">
      <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        {capabilities.inAppUpdater && <UpdateBanner />}
        <PostActionBanner />
        {IS_ANDROID && notifOk === false && (
          <section className="m-banner">
            <Icon name="bell" size={18} className="text-accent" />
            <div className="m-banner__body">
              <div className="m-banner__title">{t("Allow notifications")}</div>
              <div className="m-banner__text">{t("Keep background download progress visible.")}</div>
            </div>
            <button
              type="button"
              className="btn btn--sm btn--primary"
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
      </div>

      {ids.length === 0 ? (
        <div style={{ paddingTop: 28 }}>
          <EmptyState />
        </div>
      ) : (
        <div className="m-vlist" style={{ height: virt.getTotalSize(), marginTop: 8 }}>
          {virt.getVirtualItems().map((v) => {
            const id = ids[v.index];
            return (
              <div
                key={id}
                ref={virt.measureElement}
                data-index={v.index}
                className="m-vitem"
                style={{ transform: `translateY(${v.start}px)` }}
              >
                <MobileDownloadCard
                  id={id}
                  selected={selected.has(id)}
                  selecting={selection.length > 0}
                  onToggleSelect={toggleSelect}
                />
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

const MobileDownloadCard = memo(function MobileDownloadCard({
  id,
  selected,
  selecting,
  onToggleSelect,
}: {
  id: string;
  selected: boolean;
  selecting: boolean;
  onToggleSelect: (id: string) => void;
}) {
  const item = useApp((s) => s.items[id]);
  const progress = useApp((s) => s.progress[id]);
  const categories = useApp((s) => s.categories);
  const missing = useApp((s) => isMissing(s, id));

  const longPressTimer = useRef<number | null>(null);
  const moved = useRef(false);
  const longPressed = useRef(false);

  if (!item) return null;

  const status = progress?.status ?? item.status;
  const view = statusView(item, progress);
  const { fraction, pct } = progressOf(item, progress);
  const done = status === "completed";
  const speed = progress?.speed ? formatSpeed(progress.speed) : null;
  const eta = progress?.etaSecs ? formatDuration(progress.etaSecs) : null;
  const meta = metaLine(item, categories);
  const bytes = bytesLine(item, progress);
  const showBar = !done;

  const clearTimer = () => {
    if (longPressTimer.current != null) {
      window.clearTimeout(longPressTimer.current);
      longPressTimer.current = null;
    }
  };

  const onPointerDown = () => {
    moved.current = false;
    longPressed.current = false;
    clearTimer();
    longPressTimer.current = window.setTimeout(() => {
      longPressTimer.current = null;
      if (!moved.current) {
        longPressed.current = true;
        onToggleSelect(id);
      }
    }, 420);
  };

  const onPointerMove = () => {
    moved.current = true;
    clearTimer();
  };

  const onCardClick = () => {
    if (longPressed.current) {
      longPressed.current = false;
      return;
    }
    if (selecting) {
      onToggleSelect(id);
      return;
    }
    actions.details(id);
  };

  const openCardMenu = (target: HTMLElement) => {
    useApp.getState().select([id], id);
    openMenuAt(target, itemMenu([id]));
  };

  const primaryAction = () => {
    if (done) {
      actions.open(id);
    } else if (canPause(status)) {
      actions.pause([id]);
    } else if (canResume(status)) {
      actions.resume([id]);
    } else {
      actions.details(id);
    }
  };

  const primaryIcon = done
    ? "open-file"
    : canPause(status)
      ? "pause"
      : status === "failed"
        ? "retry"
        : canResume(status)
          ? "resume"
          : "properties";

  const primaryLabel = done
    ? t("Open")
    : canPause(status)
      ? t("Pause")
      : status === "failed"
        ? t("Retry")
        : canResume(status)
          ? t("Resume")
          : t("Details");

  return (
    <article
      className={`m-card${selected ? " is-selected" : ""}`}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={clearTimer}
      onPointerCancel={clearTimer}
      onClick={onCardClick}
      onContextMenu={(e) => {
        e.preventDefault();
        openCardMenu(e.currentTarget);
      }}
    >
      <div className="m-card__top">
        {selecting && (
          <span className={`m-card__check${selected ? " is-checked" : ""}`} aria-hidden="true">
            {selected && <Icon name="check" size={14} strokeWidth={2.4} />}
          </span>
        )}
        <FileTile item={item} size={40} thumbWidth={56} />
        <div className="m-card__info">
          <div className="m-card__name" title={item.fileName}>
            {item.fileName}
          </div>
          <div className="m-card__sub">
            {meta || (item.category ? displayName(item.category) : "")}
          </div>
        </div>
        <div className="m-card__actions" onClick={(e) => e.stopPropagation()} onPointerDown={(e) => e.stopPropagation()}>
          <button
            type="button"
            className={`m-card__btn m-card__btn--primary${!done && (canPause(status) || canResume(status) || status === "failed") ? " m-card__btn--accent" : ""}`}
            aria-label={primaryLabel}
            onClick={primaryAction}
          >
            <Icon name={primaryIcon} size={17} />
          </button>
          <button
            type="button"
            className="m-card__btn m-card__btn--more"
            aria-label={t("More actions")}
            onClick={(e) => openCardMenu(e.currentTarget)}
          >
            <Icon name="more-vertical" size={17} />
          </button>
        </div>
      </div>

      {showBar && <ProgressBar value={status === "processing" ? null : fraction} state={view.bar} label={item.fileName} />}

      <div className="m-card__foot">
        <span className="m-badge" data-tone={missing ? "warning" : view.tone}>
          {missing || status === "failed" || status === "paused" ? (
            <Icon name={missing ? "warning" : view.icon} size={11} />
          ) : (
            <span className="m-badge__dot" aria-hidden="true" />
          )}
          {missing ? t("Missing") : view.label}
        </span>

        <span className="m-card__metrics tnum">
          {pct != null && !done && <span className="m-card__pct">{formatPct(pct)}</span>}
          {bytes && <span>{bytes}</span>}
          {speed && <span className="m-card__speed">{speed}</span>}
          {eta && <span>{eta}</span>}
        </span>
      </div>
    </article>
  );
});
