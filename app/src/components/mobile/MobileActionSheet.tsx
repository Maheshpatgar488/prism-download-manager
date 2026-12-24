import { useEffect, useState } from "react";
import { Icon } from "../../design/icons";
import { t } from "../../lib/i18n";
import type { MenuEntry } from "../../lib/ui";
import { MobileBottomSheet } from "./MobileBottomSheet";

interface Crumb {
  title: string;
  entries: MenuEntry[];
}

export function MobileActionSheet({
  open,
  title,
  entries,
  onClose,
}: {
  open: boolean;
  title?: string;
  entries: MenuEntry[];
  onClose: () => void;
}) {
  const [crumbs, setCrumbs] = useState<Crumb[]>([]);

  useEffect(() => {
    if (!open) setCrumbs([]);
  }, [open, entries]);

  const active = crumbs[crumbs.length - 1];
  const currentEntries = active?.entries ?? entries;
  const currentTitle = active?.title ?? title ?? t("Actions");

  return (
    <MobileBottomSheet
      open={open}
      onClose={onClose}
      onBack={() => {
        if (crumbs.length > 0) {
          setCrumbs((prev) => prev.slice(0, -1));
          return true;
        }
        return false;
      }}
      title={currentTitle}
      icon={
        crumbs.length > 0 ? (
          <button
            type="button"
            className="m-iconbtn"
            aria-label={t("Back")}
            onClick={() => setCrumbs((prev) => prev.slice(0, -1))}
          >
            <Icon name="chevron-left" size={18} />
          </button>
        ) : undefined
      }
    >
      <div className="m-actions" role="menu">
        {currentEntries.map((entry, idx) => {
          if ("separator" in entry) return <div key={`sep-${idx}`} className="m-actions__sep" role="separator" />;
          if ("heading" in entry) {
            return (
              <div key={`head-${idx}`} className="m-actions__label">
                {entry.heading}
              </div>
            );
          }
          return (
            <button
              key={`item-${idx}`}
              type="button"
              role={entry.checked !== undefined ? "menuitemcheckbox" : "menuitem"}
              aria-checked={entry.checked}
              disabled={entry.disabled}
              className={`m-action${entry.danger ? " m-action--danger" : ""}`}
              onClick={() => {
                if (entry.disabled) return;
                if (entry.submenu) {
                  setCrumbs((prev) => [...prev, { title: entry.label, entries: entry.submenu! }]);
                  return;
                }
                onClose();
                entry.onSelect?.();
              }}
            >
              {entry.checked ? (
                <Icon name="check" size={18} className="text-accent" strokeWidth={2.2} />
              ) : entry.icon ? (
                <Icon name={entry.icon} size={18} className={entry.danger ? "text-danger" : "text-secondary"} />
              ) : (
                <span style={{ width: 18, flex: "none" }} />
              )}
              <span className="m-action__text">{entry.label}</span>
              {entry.submenu && <Icon name="chevron-right" size={16} className="text-tertiary" />}
            </button>
          );
        })}
      </div>
    </MobileBottomSheet>
  );
}
