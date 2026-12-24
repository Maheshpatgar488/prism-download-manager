import { AnimatePresence, motion, type PanInfo, useDragControls } from "motion/react";
import { type ReactNode, useEffect } from "react";
import { createPortal } from "react-dom";
import { Icon } from "../../design/icons";
import { t } from "../../lib/i18n";

export interface MobileBottomSheetProps {
  open: boolean;
  onClose: () => void;
  title?: ReactNode;
  subtitle?: ReactNode;
  icon?: ReactNode;
  headerExtra?: ReactNode;
  footer?: ReactNode;
  fullHeight?: boolean;
  className?: string;
  children: ReactNode;
}

export function MobileBottomSheet({
  open,
  onClose,
  title,
  subtitle,
  icon,
  headerExtra,
  footer,
  fullHeight,
  className,
  children,
}: MobileBottomSheetProps) {
  const dragControls = useDragControls();

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [open, onClose]);

  const onDragEnd = (_: MouseEvent | TouchEvent | PointerEvent, info: PanInfo) => {
    if (info.offset.y > 110 || info.velocity.y > 550) onClose();
  };

  return createPortal(
    <AnimatePresence>
      {open && (
        <motion.div
          className="m-sheet-scrim"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.18 }}
          onPointerDown={(e) => {
            if (e.target === e.currentTarget) onClose();
          }}
        >
          <motion.section
            role="dialog"
            aria-modal="true"
            aria-label={typeof title === "string" ? title : t("Dialog")}
            className={`m-sheet glass-strong${fullHeight ? " m-sheet--full" : ""}${className ? ` ${className}` : ""}`}
            initial={{ y: "100%" }}
            animate={{ y: 0 }}
            exit={{ y: "100%" }}
            transition={{ type: "spring", stiffness: 420, damping: 38, mass: 0.9 }}
            drag="y"
            dragControls={dragControls}
            dragListener={false}
            dragConstraints={{ top: 0 }}
            dragElastic={{ top: 0.04, bottom: 0.45 }}
            onDragEnd={onDragEnd}
          >
            <div
              className="m-sheet__handle-area"
              onPointerDown={(e) => dragControls.start(e)}
              aria-hidden="true"
            >
              <div className="m-sheet__handle" />
            </div>

            {(title || icon || headerExtra) && (
              <header className="m-sheet__head">
                {icon}
                <div className="m-sheet__titles">
                  {title && <h2 className="m-sheet__title">{title}</h2>}
                  {subtitle && <div className="m-sheet__sub">{subtitle}</div>}
                </div>
                {headerExtra}
                <button
                  type="button"
                  className="m-iconbtn"
                  aria-label={t("Close")}
                  onClick={onClose}
                >
                  <Icon name="close" size={18} />
                </button>
              </header>
            )}

            <div className="m-sheet__body">{children}</div>
            {footer && <footer className="m-sheet__footer">{footer}</footer>}
          </motion.section>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body,
  );
}
