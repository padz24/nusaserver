# NusaServer Glassmorphism Design System

> **Design Intent:** Deliver an authentic, high-contrast, multi-layered Glassmorphism interface (`Aurora Light` & `Aurora Dark`) aligned with `AGENT.md` and built on floating Bento cards over a vibrant gradient & abstract-shape canvas while preserving WCAG 2.2 AA accessibility across desktop and mobile viewports.

---

## 1. Context and Goals

NusaServer provides fast, reliable operational visibility and process control for individuals, teams, and communities running self-hosted Mini-VPS instances (`PM2`, `Debian PRoot`, Web File Manager, Web Terminal, Telegram MTProto 2.0 Bot, and Public Tunnels).

### Core Glassmorphism Characteristics (`AGENT.md`)
1. **Efek Transparansi & Blur Latar Belakang:** Primary glass surfaces (`--glass-bg`, `--glass-bg-sidebar`, `--glass-bg-topbar`, `--glass-bg-console`, `--glass-bg-elevated`) combine translucent alpha stops (`0.38–0.64` Light, `0.50–0.64` Dark) with `backdrop-filter: blur(22px–30px) saturate(190%–200%)` so background colors and silhouettes bleed through softly without sacrificing legibility.
2. **Garis Tepi Tipis & Terang (Subtle 1px White Border):** Every glass layer is framed by a crisp `1px solid` semi-transparent white border (`rgba(255, 255, 255, 0.64)` Light / `rgba(255, 255, 255, 0.24)` Dark) paired with directional top/left specular light bevels (`--glass-border-bright`) and a `1px` top specular rim sheen (`::before`).
3. **Hierarki Multi-Lapisan (5-Layer Floating Depth):** Elements float in clear spatial tiers above the backdrop:
   - **Layer 0 (`z-index: 0`):** Fixed vibrant multi-stop gradient + organic abstract orbs & geometric prisms (`views/partials/ambient-bg.ejs` -> `.glass-backdrop-scene`).
   - **Layer 1 (`z-index: 30–40`):** Floating rounded frosted shell chrome (`.nav-rail`, `.top-app-bar`, `.auth-topbar`) detached from viewport edges so the colorful canvas flows around and underneath them.
   - **Layer 2:** Primary floating Bento cards, KPI cards (with `-3px` hover lift), consoles, telemetry strips, and file manager workspaces.
   - **Layer 3:** Raised interior glass compartments (`.spec-item`, `.wakelock-strip`, `.tunnel-item`, `.tg-bot-card`, `.user-card`, `.kpi-icon`, `.live-pill`, `.btn-secondary`) using translucent white veils, `1px` luminous inner borders (`--glass-border-inner`), and `--shadow-inner-float` (zero nested `backdrop-filter` for mobile GPU performance).
   - **Layer 4 (`z-index: 100–150`):** Elevated thick-glass modals (`.modal-card`) and toast notifications (`.toast`) floating above a softly blurred scrim.
4. **Latar Belakang Berwarna Cerah / Bergradasi & Bentuk Abstrak:** Both **Aurora Light** (default) and **Aurora Dark** (`[data-theme="slate"]`) pair rich multi-stop chromatic gradients with 4 organic gradient orbs (`.glass-orb-*`) and 2 crisp translucent geometric prisms (`.glass-prism-*`) so `backdrop-filter: blur()` produces unmistakable optical contrast.
5. **Bayangan Lembut Ber-Spread Luas (Soft Wide-Spread Shadows):** Every glass tier uses multi-layered soft ambient shadows with positive spread (`1px` to `12px`) and wide blur radii (`20px` to `82px`) to reinforce the floating-above-screen illusion.

---

## 2. Design Tokens and Foundations

Engineers must consume semantic CSS tokens defined in `public/css/nusaserver.css` rather than raw hex or `rgba()` values inside component rules.

### 2.1 Color Palette & WCAG 2.2 AA Safeguards (Verified Over Vibrant Orbs)

All minimum contrast ratios below are verified via alpha-compositing primary translucent glass (`0.50` white Light / `0.58` navy-violet Dark) directly over the highest-chroma abstract orbs (`Cobalt`, `Orchid`, `Violet`, `Cyan-Mint`, `Coral-Amber`).

| Role | Raw Foundation Token | Aurora Light (`:root`) | Aurora Dark (`[data-theme="slate"]`) | Worst-Case Contrast Over Vivid Orbs |
| :--- | :--- | :--- | :--- | :--- |
| **Primary** | `--palette-primary: #1856FF` | `--accent: #1856FF`<br>`--accent-text: #0D3EC9` | `--accent: #3B72FF`<br>`--accent-text: #A8C6FF` | `#FFFFFF` on `#1856FF` = **5.50:1** (AA). `--accent-text`: **>= 5.26:1** Light, **>= 7.20:1** Dark. |
| **Secondary** | `--palette-secondary: #3A344E` | `--secondary: #3A344E`<br>`--text-secondary: #26213A` | `--secondary: #5A517A`<br>`--text-secondary: #ECEEFF` | `--text-secondary`: **>= 9.85:1** Light (AAA), **>= 10.78:1** Dark (AAA). |
| **Success** | `--palette-success: #07CA6B` | `--success-dot: #07CA6B`<br>`--success: #025C30` | `--success-dot: #07CA6B`<br>`--success: #5FF5A8` | **Conflict Flagged:** Raw `#07CA6B` text fails AA on light glass; use `#07CA6B` for dots/bars and `--success` (**>= 5.20:1** Light, **>= 8.93:1** Dark) for text. |
| **Warning** | `--palette-warning: #E89558` | `--warning-dot: #E89558`<br>`--warning: #7D3A07` | `--warning-dot: #E89558`<br>`--warning: #FFCA9E` | **Conflict Flagged:** Raw `#E89558` text fails AA on light glass; use `#E89558` for dots/fills and `--warning` (**>= 5.40:1** Light, **>= 8.39:1** Dark) for text. |
| **Danger** | `--palette-danger: #EA2143` | `--danger-dot: #EA2143`<br>`--danger: #A60E2A` | `--danger-dot: #EA2143`<br>`--danger: #FFA1B2` | Use `#EA2143` for dots/borders and `--danger` (**>= 4.93:1** Light, **>= 6.50:1** Dark) for text. |
| **Info** | `--palette-info: #0284C7` | `--info: #025282` | `--info: #8CE0FF` | **>= 5.29:1** Light, **>= 8.41:1** Dark. |
| **Surface** | `--palette-surface: #FFFFFF` | `--glass-bg` (`rgba(255,255,255,0.58 -> 0.38)`) | `--glass-bg` (`rgba(30,36,78,0.62 -> 0.50)`) | Translucent frosted crystal surfaces over vibrant aurora canvas + abstract shapes. |
| **Text** | `--palette-text: #141414` | `--text-primary: #111322`<br>`--text-muted: #3C3654` | `--text-primary: #FFFFFF`<br>`--text-muted: #CFD4F0` | `--text-primary`: **>= 11.76:1** Light / **>= 12.41:1** Dark. `--text-muted`: **>= 7.25:1** Light / **>= 8.47:1** Dark. |

### 2.2 Typography Scale (Mobile-First Compact)
- **Primary & Display Font:** `Plus Jakarta Sans` (variable weights `200..800`)
- **Monospace & Label-Caps Font:** `JetBrains Mono` (weights `400, 500, 600, 700`)

| Token | Font Family | Size | Weight | Line Height / Tracking | Usage |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `--text-h1` | `Plus Jakarta Sans` | `clamp(1.75rem, 1.35rem + 1.8vw, 3rem)` | `800` | `1.12` / `-0.035em` | Auth/display hero headings |
| `--text-page-title` | `Plus Jakarta Sans` | `clamp(1.0625rem, 1rem + 0.25vw, 1.2rem)` | `800` | `1.2` / `-0.025em` | Sticky floating topbar `<h1>` |
| `--text-h2` | `Plus Jakarta Sans` | `clamp(1.02rem, 0.96rem + 0.3vw, 1.18rem)` | `800` | `1.25` / `-0.02em` | Bento card section titles |
| `--text-body-md` | `Plus Jakarta Sans` | `1rem` (`16px`) | `400–500` | `1.5` | Base document body |
| `--text-body-sm` | `Plus Jakarta Sans` | `0.875rem` (`14px`) | `500–700` | `1.45` | Controls, tables, nav links |
| `--text-label-caps` | `JetBrains Mono` | `0.75rem` (`12px`) | `600–700` | `1.3` / `+0.07em–0.08em` uppercase | `.kicker`, `.kpi-label`, `.nav-group-label`, `.telemetry-label`, `thead th` |

Numeric telemetry (percentages, ports, RAM, uptime, counts) **must** apply `.tabular` (`font-variant-numeric: tabular-nums`).

### 2.3 Spacing & Radius System (Comfortable Density Mode)
- **Spacing tokens:** `--space-1: 4px`, `--space-2: 8px`, `--space-3: 12px`, `--space-4: 16px`, `--space-5: 20px`, `--space-6: 24px`, `--space-8: 32px`.
- **Glass Radii:** `--radius-xs: 6px`, `--radius-sm: 10px`, `--radius-md: 14px`, `--radius-lg: 20px` (Bento cards, floating topbar & workspaces), `--radius-xl: 24px` (floating sidebar, modals & auth card), `--radius-pill: 9999px`.

---

## 3. Component-Level Rules

### 3.1 Floating Shell Chrome (`.nav-rail`, `.top-app-bar`, `.auth-topbar`)
- Detached from viewport edges on desktop (`margin: 16px`, rounded `20px–24px` corners) with `1px solid var(--glass-border)`, directional top/left `--glass-border-bright` bevel, `::before` specular sheen, `backdrop-filter: blur(22px) saturate(190%)`, and wide-spread `--shadow-glass-shell`.
- Collapses cleanly at `<= 900px` into a floating glass mobile drawer (`.nav-rail.open`) over a softly blurred `.drawer-overlay` while keeping zero horizontal overflow down to `360px`.

### 3.2 Bento Cards & Interactive Cards (`.panel.bento-card`, `.kpi-card`, `.instance-card`)
- Translucent frosted glass (`--glass-bg`), `1px` semi-transparent white border + directional specular rim, `::before` top rim sheen, and wide soft floating shadow (`--shadow-glass`).
- Interactive cards (`.kpi-card`, `.instance-card`) lift smoothly (`translateY(-3px)`) on hover with brighter translucent fill (`--glass-bg-hover`), luminous border (`--glass-border-hover`), and expanded floating shadow (`--shadow-glass-hover`).
- Every grid child includes `min-width: 0; max-width: 100%` to prevent horizontal overflow on long slugs, paths, or wide tables.

### 3.3 Action Buttons, Form Controls & Badges
- **Buttons (`.btn`):** Explicit `default`, `hover`, `focus-visible`, `active` (`scale(0.98)`), `disabled`, and `loading` (`.is-loading` / `[aria-busy="true"]`) states. Touch targets remain `>= 28px–38px` (exceeding WCAG 2.2 AA `24x24px`).
- **Inputs (`.input-field`, `.select-field`, `.textarea-field`):** Frosted translucent input surface (`--bg-input`) with WCAG-compliant `--border-default` and crisp double-ring `--focus-ring` / `--focus-halo`.
- **Status Badges (`.status-badge`, `.live-pill`):** Always combine a color-coded `.status-dot` with explicit text over high-contrast frosted pill fills (`--success-soft`, `--warning-soft`, `--danger-soft`, `--info-soft`).

### 3.4 Modals, Dialogs, Toasts, Consoles & File Manager
- **Overlays (`.modal-card`, `.toast`):** Layer-4 thick frosted glass (`blur(30px) saturate(200%)`), `--glass-border-bright`, and wide soft shadow (`--shadow-lg`), with Escape-to-close and focus restoration (`app.js`).
- **Consoles & Live Charts:** `dashboard.js` reads Chart.js series, grid, and tooltip colors directly from CSS custom properties; `terminal.js` updates `xterm.js` ANSI colors over transparent frosted `.console-frame` immediately on `nusaserver:theme-changed`.
- **Fallback & Reduced Motion:** `@supports not (backdrop-filter: ...)` switches all glass layers to `--glass-bg-solid-fallback`; `@media (prefers-reduced-motion: reduce)` collapses transitions and animations to `0.01ms`.

---

## 4. Accessibility Requirements and Testable Acceptance Criteria

1. **Contrast Thresholds (SC 1.4.3 / 1.4.11):** Every semantic text token measures `>= 4.5:1` over worst-case blended glass surfaces across all colorful gradient & abstract orb intersections in both `Aurora Light` and `Aurora Dark`.
2. **Keyboard-First Navigation (SC 2.1.1 / 2.4.1 / 2.4.7 / 2.4.11):** `.skip-link` becomes visible on first `Tab`; all controls display `2px` `--focus-ring` + `4px` `--focus-halo`.
3. **Target Size Minimum (SC 2.5.8):** All interactive controls render `>= 24x24px` (`28px–40px` default).
4. **Live Regions & Semantics (SC 4.1.2 / 4.1.3):** KPI bars expose `role="progressbar"` + `aria-valuenow`; connection status pill exposes `role="status"` + `aria-live="polite"`; theme toggle updates `aria-pressed`; decorative `.glass-backdrop-scene` exposes `aria-hidden="true"`.
5. **Degradation & Motion Safety (SC 2.3.3):** Full legibility without `backdrop-filter` and instant transitions under `prefers-reduced-motion: reduce`.

---

## 5. Content and Tone Standards

**Voice:** Concise, confident, helpful, clear, friendly, and professional (Bahasa Indonesia UI with standard technical identifiers such as `PM2`, `CPU`, `RAM`, `PTY`, `HTTPS`).

- **Primary CTAs:** Action-oriented (`Buat Instance`, `Simpan Konfigurasi`, `Masuk ke NusaServer`).
- **Destructive Actions:** Explicit target and impact (`Hapus instance "api-toko"?` -> `Hapus Permanen`).
- **Empty States:** Concise headline + 1-sentence guidance + next action button.

---

## 6. Anti-Patterns and Migration Notes

### Prohibited Implementations
- **Do not** nest `backdrop-filter` inside an already-blurred `.panel`/`.bento-card` (use Layer-3 `--bg-surface` + `--glass-border-inner` + `--shadow-inner-float` instead).
- **Do not** wrap glass cards in dark opaque outer rings (`0 0 0 1px rgba(0,0,0,...)`) that hide the `1px` semi-transparent white reflective glass rim.
- **Do not** use flat monochrome gray/pitch-black backgrounds that hide the optical blur effect of glassmorphism.
- **Do not** use negative-spread pinched shadows (`spread < 0`) on primary floating glass layers.
- **Do not** hardcode raw hex values in templates or JS chart logic outside CSS tokens.

### Migration Notes (Previous Liquid Light / Obsidian Glass -> `AGENT.md` Aurora Glassmorphism)
1. **Vibrant Backdrop & Abstract Shapes:** Replaced flat `#EEF2F9` / `#090A11` backgrounds with vibrant multi-stop chromatic gradients + `views/partials/ambient-bg.ejs` (4 organic abstract orbs + 2 geometric prisms) across `layout.ejs`, `login.ejs`, and starter instance templates in `services/instanceService.js`.
2. **True Translucent Glass:** Lowered card opacity from `0.84` / `0.78` to translucent `0.58 -> 0.38` (Light) and `0.62 -> 0.50` (Dark) with `blur(22px–30px) saturate(190%–200%)` while deepening text ink tokens so WCAG 2.2 AA contrast holds across every orb.
3. **1px Luminous White Borders:** Removed outer dark hairlines and applied crisp `1px solid` semi-transparent white rims with directional top/left specular light bevels.
4. **Floating 5-Layer Depth:** Detached desktop `.nav-rail`, `.top-app-bar`, and `.auth-topbar` into floating rounded glass layers; upgraded interior compartments to Layer-3 raised frosted sub-cards; added smooth `-3px` hover elevation on interactive cards.
5. **Wide-Spread Soft Shadows:** Replaced negative-spread shadows (`-12px`) with wide positive-spread soft ambient shadows (`+1px` to `+12px` spread, `20px–82px` blur).
6. **Theme Naming:** Renamed toggle labels to **Aurora Light** and **Aurora Dark** while preserving `localStorage` key `nusaserver_theme` (`light` | `slate`) and `[data-theme="slate"]` for full backward compatibility.

---

## 7. Code Review QA Checklist

- [ ] **All 5 `AGENT.md` characteristics verified:** Translucent `backdrop-filter: blur()`, `1px` semi-transparent white border, 5-layer floating hierarchy, vibrant gradient + abstract shapes backdrop, and wide-spread soft shadows.
- [ ] **Tokens only:** Every `var(--...)` in `public/css/nusaserver.css` resolves cleanly in `:root` and `[data-theme="slate"]`.
- [ ] **Contrast AA:** Text contrast is `>= 4.5:1` over worst-case colorful orbs in both `Aurora Light` and `Aurora Dark`.
- [ ] **Single-blur rule:** Only Layer-1, Layer-2, and Layer-4 containers declare `backdrop-filter`.
- [ ] **Responsive integrity:** Zero horizontal overflow at `360px`, `768px`, `900px`, `1024px`, and `1440px`.
- [ ] **Live widgets synced:** Chart.js and `xterm.js` respond immediately to `nusaserver:theme-changed`.
- [ ] **Regression & theme tests pass:** `npm test` passes 100%.
