# NusaServer — Apple-Style Liquid Glass Design System

> **Design Intent:** Deliver an optically tactile, macOS Tahoe & iOS 26 inspired **Liquid Glass** interface in **Monochrome Silver** with **Adaptive Light Crystal / Dark Obsidian** theming, **Ultra-Clear Refractive** optics over a **Clean Minimal** architectural canvas, **Ultra-Rounded Squircle & Pill** concentric geometry, and **Fluid Spring + Dynamic Specular** motion while preserving WCAG 2.2 AA accessibility across desktop and mobile viewports.

---

## 1. Liquid Glass Preset Configuration

| Dimension | Selected Preset | Specification |
| :--- | :--- | :--- |
| **Theme Mode** | **Adaptive (Auto Light/Dark)** | Follows `prefers-color-scheme` automatically (`Light Crystal` / `Dark Obsidian`) with an explicit manual toggle (`data-lg-theme`) persisted in `localStorage`. |
| **Color Palette** | **Monochrome Silver** | Neutral titanium/mercury chrome (`#1e293b` Light / `#e2e8f0` Dark) with refined semantic hues reserved strictly for server health indicators (`running`, `warning`, `danger`, `info`). |
| **Glass Intensity** | **Ultra-Clear (Refractive)** | `--lg-blur: 16px`, `--lg-saturate: 195%`, `--lg-brightness: 1.04` (Light) / `1.08` (Dark), lower translucent fill opacity, asymmetric specular rim, and progressive Chromium SVG `<feDisplacementMap>` lens refraction (`#lg-refract-soft` & `#lg-refract-clear`). |
| **Background Canvas** | **Clean Minimal** | Architectural pearl/obsidian surface (`.lg-canvas`) with two soft monochrome radial washes (`.lg-wash-*`), delicate geometric silver arcs (`.lg-arch-ring-*`), and a faint `1px` architectural grid (`.lg-canvas-grid`) that bends cleanly beneath refractive glass. |
| **Component Shape** | **Ultra-Rounded Squircle & Pill** | `30px` shells/modals (`--lg-radius-xl`), `24px` Bento cards (`--lg-radius-lg`), full pill (`9999px`) topbars, nav items, segmented controls & buttons, and concentric inner wells (`R_inner = max(8px, R_outer - padding)`). |
| **Motion** | **Fluid Spring + Dynamic Specular** | Spring easing (`cubic-bezier(0.34, 1.56, 0.64, 1)`), fluid settling (`cubic-bezier(0.22, 1, 0.36, 1)`), sliding pill selection indicator (`.lg-pill-indicator`), and `requestAnimationFrame`-throttled pointer-following specular sheen (`.lg-sheen`). |

---

## 2. Four-Layer Physical Glass Anatomy

Every primary floating glass surface (`.lg-surface`, `.nav-rail`, `.top-app-bar`, `.auth-topbar`, `.panel`, `.bento-card`, `.console-frame`, `.fm-workspace`, `.telemetry-strip`) combines four coordinated optical layers:

1. **Directional Translucent Fill:** `linear-gradient(135deg, var(--lg-fill-start) 0%, var(--lg-fill-mid) 52%, var(--lg-fill-end) 100%)` simulating an overhead top-left light source.
2. **Cross-Browser-Safe Blur + Progressive SVG Refraction:** Universal `-webkit-backdrop-filter` and `backdrop-filter: blur(var(--lg-blur)) saturate(var(--lg-saturate)) brightness(var(--lg-brightness))` on the surface itself, paired with a dedicated `.lg-lens` child applying `url(#lg-refract-soft)` / `url(#lg-refract-clear)` so Chromium gains live optical edge displacement while Safari and Firefox retain full crisp backdrop blur without rejection.
3. **Asymmetric Specular Rim Highlight:** Masked `1px` gradient ring (`::before` with `mask-composite: exclude` / `-webkit-mask-composite: xor`) catching bright specular light along top-left & bottom-right bevels, reinforced by multi-layer inset highlights (`--lg-inner-highlight` top, `--lg-rim-soft` left, `--lg-inner-shadow` bottom thickness).
4. **Ambient Elevation Shadow:** Soft multi-layer depth shadow (`--lg-ambient-shadow`, `--lg-ambient-shadow-shell`, `--lg-ambient-shadow-hover`, `--lg-ambient-shadow-lg`) separating glass from the architectural canvas.

### Single-Blur & Glass Discipline
- Glass is reserved for floating chrome (`.nav-rail`, `.top-app-bar`, `.auth-topbar`, `.filter-tabs`), Bento panels, consoles, workspaces, and elevated modals/toasts.
- Underlying tables, code editors, logs, and inner recessed compartments (`.spec-item`, `.wakelock-strip`, `.tunnel-item`, `.tg-bot-card`, `.user-card`, `.panel .alert-banner`) **never** apply nested `backdrop-filter`, using clean translucent recessed wells (`--lg-well-surface` / `--lg-well-bg`) with concentric corner radii instead.

---

## 3. Centralized Design Tokens (`--lg-*`) & WCAG 2.2 AA Verification

All colors are centralized in `:root`, `@media (prefers-color-scheme: dark)`, and `[data-lg-theme="dark-obsidian"]` inside `public/css/nusaserver.css` with zero raw hex color literals outside token definitions.

| Role | Light Crystal (`:root`) | Dark Obsidian (`[data-lg-theme="dark-obsidian"]`) | Worst-Case Contrast Over Canvas |
| :--- | :--- | :--- | :--- |
| **Primary Text** | `--lg-text-primary: #0b1220` | `--lg-text-primary: #f8fafc` | **>= 15.33:1** Light / **>= 8.38:1** Dark |
| **Secondary Text** | `--lg-text-secondary: #293548` | `--lg-text-secondary: #dce4ef` | **>= 10.13:1** Light / **>= 6.84:1** Dark |
| **Muted Text** | `--lg-text-muted: #475569` | `--lg-text-muted: #bcc7d8` | **>= 6.20:1** Light / **>= 5.13:1** Dark |
| **Accent & CTA** | `--lg-accent: #1e293b` (`#ffffff` text) | `--lg-accent: #e2e8f0` (`#0b1220` text) | **14.63:1** Light CTA / **15.19:1** Dark CTA |
| **Success** | `--success: #046c4e` (`--success-dot: #10b981`) | `--success: #86efac` (`--success-dot: #34d399`) | **>= 5.27:1** Light / **>= 6.24:1** Dark |
| **Warning** | `--warning: #92400e` (`--warning-dot: #f59e0b`) | `--warning: #fde68a` (`--warning-dot: #fbbf24`) | **>= 5.80:1** Light / **>= 7.04:1** Dark |
| **Danger** | `--danger: #9f1239` (`--danger-dot: #ef4444`) | `--danger: #fecdd3` (`--danger-dot: #fb7185`) | **>= 6.56:1** Light / **>= 6.21:1** Dark |
| **Info** | `--info: #075985` (`--info-dot: #0ea5e9`) | `--info: #bae6fd` (`--info-dot: #38bdf8`) | **>= 6.19:1** Light / **>= 6.61:1** Dark |

---

## 4. Concentric Geometry & Accessibility Guards

- **Concentric Formula:** `R_inner = max(8px, R_outer - padding)`
  - Sidebar `.nav-rail` (`30px`, padding `12px`) → `.user-card` (`18px`), `.nav-item` (`9999px` pill)
  - Bento `.panel` / `.bento-card` (`24px`, inner gap `8px`) → `.spec-item`, `.wakelock-strip`, `.tunnel-item`, `.tg-bot-card`, `.code-block` (`16px`)
  - Floating `.top-app-bar` & `.auth-topbar` (`9999px` capsule) → `.live-pill` & `.btn` (`9999px` pill)
- **Capability & User Preference Fallbacks:**
  - `@supports not ((backdrop-filter: blur(1px)) or (-webkit-backdrop-filter: blur(1px)))` switches surfaces to `--lg-solid-fallback` and hides `.lg-lens`.
  - `@media (prefers-reduced-transparency: reduce)` forces high-contrast `--lg-solid-fallback` surfaces and removes `backdrop-filter` and `.lg-lens`.
  - `@media (prefers-reduced-motion: reduce)` disables all animations, transitions, hover/active transforms, sliding pill springs, and pointer sheen tracking.
- **Live JS Widget Synchronization:** `public/js/app.js` manages Adaptive OS `prefers-color-scheme` changes and manual toggle overrides, dispatches `nusaserver:theme-changed`, updates `Chart.js` telemetry (`public/js/dashboard.js`) and `xterm.js` terminal palettes (`public/js/terminal.js`), drives the sliding `.lg-pill-indicator`, and tracks pointer specular sheen at 60fps via `requestAnimationFrame`.
