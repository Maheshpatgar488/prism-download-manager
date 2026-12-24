# Cobalt Matte Theme & Mobile Downloads Redesign

**Date:** 2026-12-24
**Scope:** Global color theme replacement (`Cobalt Matte`, `#0A84FF`) + Targeted redesign of the Android Downloads screen (`MobileTopBar`, `MobileDownloadList`, `MobileBottomNav`).
**Status:** Approved via interactive scoping (`Targeted` mode, `Cobalt Matte`, `Help me decide`).

> Note: Mobbin MCP searches returned `Mobbin MCP requires a paid plan`, so external Mobbin screen captures were not available; design changes below strictly apply the user's Cobalt Matte direction, `appllama-app-design-skill` native/anti-slop laws, and local `MobileTopBar`/`MobileDownloadList`/`MobileBottomNav` diagnostics without fabricating external citations.

## Decisions

1. **Cobalt Matte Palette (`tokens.css`, `base.css`, `components.css`, `LogoMark.tsx`, `SettingsSheet.tsx`)**
   - Keep `"prism"` as the stored accent key (`settings.rs` & existing configs preserve compatibility) while redefining `[data-accent="prism"]` (and aliasing `[data-accent="cobalt"]`) to **Cobalt Matte**:
     - Dark: `--accent: #4DA3FF`, `--accent-solid: #0A84FF`, `--accent-solid-hover: #2E96FF`, `--bg-canvas: #090B0E`, `--surface-base: #11141B`, `--surface-raised: #171B24`.
     - Light: `--accent: #0066CC`, `--accent-solid: #0A7AFF`, `--accent-solid-hover: #0066E0`, `--bg-canvas: #F3F5F8`, `--surface-base: #F9FAFC`, `--surface-raised: #FFFFFF`.
   - Remove `--bg-ambient` multi-stop radial purple spotlights, `--progress-fill` gradient glow, primary CTA colored glow shadows, and violet stops from `LogoMark`, `sheets.css` theme thumbnails, and `shell.css`.

2. **MobileTopBar Hierarchy (`MobileTopBar.tsx`, `mobile.css`)**
   - Anchor sticky matte top bar with tighter vertical spacing so active download cards appear higher above the fold.
   - Refine filter chips (compact 30px pills, quiet unselected hairlines, tonal cobalt active fill with tabular-nums counts).

3. **Download Card Clarity & 44px Targets (`MobileDownloadList.tsx`, `mobile.css`)**
   - Standardize card radius (`14px`), file tile radius (`10px`), and pill chips/bars (`999px`).
   - Expand `.m-card__btn` touch targets to `44x44px`; distinguish primary action (tonal circular button) from secondary `⋮` trigger (borderless quiet icon button).
   - Prioritize live speed and percentage typography (`tnum`, primary contrast) over secondary byte/ETA readouts; keep completed items calm without progress bars.

4. **Anchored Native Bottom Tab Bar (`MobileBottomNav.tsx`, `mobile.css`)**
   - Replace floating pill dock + glowing `+` square with an edge-to-edge anchored tab bar (`border-top: 1px solid var(--divider)`, safe-bottom padding, `--m-nav-h: 58px`) and matte cobalt center `+` squircle without drop-shadow bloom.
   - Replace springy tab pill overshoot with fast ease-out color/tonal state transition (`motion.md` frequency gate).
