import { useMemo } from "react";
import { Icon } from "../../design/icons";
import { api } from "../../lib/api";
import { formatBytes } from "../../lib/format";
import { t } from "../../lib/i18n";
import { useMobileNav } from "../../lib/mobileNav";
import { displayName } from "../../lib/present";
import { type AppState, counts, useApp } from "../../lib/store";
import { attempt, useUi } from "../../lib/ui";
import { scheduleSummary } from "../../views/sheets/SchedulerSheet";

export function MobileQueuesView() {
  const queues = useApp((s) => s.queues);
  const items = useApp((s) => s.items);
  const setView = useApp((s) => s.setView);
  const setTab = useMobileNav((s) => s.setTab);
  const c = useMemo(() => counts({ items } as AppState), [items]);

  return (
    <>
      <header className="m-topbar">
        <div className="m-topbar__row" style={{ justifyContent: "space-between" }}>
          <h2 style={{ fontSize: 19, fontWeight: 650, letterSpacing: "var(--tracking-tight)" }}>
            {t("Queues")}
          </h2>
          <button
            type="button"
            className="btn btn--sm btn--primary"
            onClick={() => useUi.getState().openSheet({ kind: "scheduler", queueId: "new" })}
          >
            <Icon name="plus" size={15} /> {t("New queue")}
          </button>
        </div>
      </header>
      <div className="m-scroll m-scroll--list">

      {queues.map((q) => {
        const count = c.byQueue[q.id] ?? 0;
        return (
          <section key={q.id} className="m-qcard">
            <div className="m-qcard__top">
              <span
                className="file-tile"
                style={{
                  ["--tint" as string]: q.running ? "var(--success)" : "var(--accent)",
                  width: 38,
                  height: 38,
                  borderRadius: 12,
                }}
              >
                <Icon name={q.running ? "play" : q.schedule.enabled ? "status-scheduled" : "queue"} size={18} />
              </span>
              <div className="m-qcard__meta">
                <div className="m-qcard__title">{displayName(q.name)}</div>
                <div className="m-qcard__sub tnum">
                  {t("{count} items", { count })}
                  {q.running ? ` · ${t("Running")}` : q.schedule.enabled ? ` · ${scheduleSummary(q)}` : ` · ${t("Manual start")}`}
                  {q.speedLimit > 0 ? ` · ${formatBytes(q.speedLimit)}/s` : ""}
                </div>
              </div>
            </div>
            <div className="m-qcard__actions">
              {q.running ? (
                <button
                  type="button"
                  className="btn btn--sm"
                  onClick={() => void attempt(api.stopQueue(q.id), t("Could not stop queue"))}
                >
                  <Icon name="stop-queue" size={15} /> {t("Stop queue")}
                </button>
              ) : (
                <button
                  type="button"
                  className="btn btn--sm btn--primary"
                  onClick={() => void attempt(api.startQueue(q.id), t("Could not start queue"))}
                >
                  <Icon name="start-queue" size={15} /> {t("Start queue")}
                </button>
              )}
              <button
                type="button"
                className="btn btn--sm"
                onClick={() => {
                  setView({ kind: "queue", id: q.id });
                  setTab("downloads");
                }}
              >
                <Icon name="list" size={15} /> {t("Show items")}
              </button>
              <button
                type="button"
                className="btn btn--sm"
                onClick={() => useUi.getState().openSheet({ kind: "scheduler", queueId: q.id })}
              >
                <Icon name="scheduler" size={15} /> {t("Schedule")}
              </button>
            </div>
          </section>
        );
      })}
      </div>
    </>
  );
}
