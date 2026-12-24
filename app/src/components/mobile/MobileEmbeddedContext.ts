import { createContext, useContext } from "react";

/** True when a secondary route component (ToolsWindow, SendWindow) renders inline inside a mobile bottom tab instead of an overlay sheet. */
export const MobileEmbeddedContext = createContext(false);

export function useIsMobileEmbedded(): boolean {
  return useContext(MobileEmbeddedContext);
}
