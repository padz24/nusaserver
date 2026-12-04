const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

const { createApp } = require('../server');
const { closeDatabase } = require('../config/database');
const systemMonitorService = require('../services/systemMonitorService');
const tunnelService = require('../services/tunnelService');
const pm2Service = require('../services/pm2Service');

const ROOT = path.join(__dirname, '..');
const CSS_PATH = path.join(ROOT, 'public', 'css', 'nusaserver.css');

function extractBlock(css, selector) {
  const idx = css.indexOf(selector);
  assert.notEqual(idx, -1, `Expected block for selector ${selector}`);
  const openIdx = css.indexOf('{', idx);
  let depth = 0;
  for (let i = openIdx; i < css.length; i += 1) {
    if (css[i] === '{') depth += 1;
    else if (css[i] === '}') {
      depth -= 1;
      if (depth === 0) return css.slice(openIdx + 1, i);
    }
  }
  throw new Error(`Unclosed CSS block for ${selector}`);
}

function stripBlock(css, selector) {
  const idx = css.indexOf(selector);
  if (idx === -1) return css;
  const openIdx = css.indexOf('{', idx);
  let depth = 0;
  for (let i = openIdx; i < css.length; i += 1) {
    if (css[i] === '{') depth += 1;
    else if (css[i] === '}') {
      depth -= 1;
      if (depth === 0) return css.slice(0, idx) + css.slice(i + 1);
    }
  }
  throw new Error(`Unclosed CSS block for ${selector}`);
}

function parseTokens(blockCss) {
  const tokens = {};
  const re = /(--[a-zA-Z0-9-]+)\s*:\s*([^;]+);/g;
  let m;
  while ((m = re.exec(blockCss)) !== null) {
    tokens[m[1]] = m[2].replace(/\/\*[\s\S]*?\*\//g, '').trim();
  }
  return tokens;
}

function hexToRgb(hex) {
  const clean = hex.trim().replace('#', '');
  assert.equal(clean.length, 6, `Expected 6-digit hex color, got: ${hex}`);
  return [
    parseInt(clean.slice(0, 2), 16),
    parseInt(clean.slice(2, 4), 16),
    parseInt(clean.slice(4, 6), 16),
  ];
}

function blend(fgRgb, fgAlpha, bgRgb) {
  return [
    fgRgb[0] * fgAlpha + bgRgb[0] * (1 - fgAlpha),
    fgRgb[1] * fgAlpha + bgRgb[1] * (1 - fgAlpha),
    fgRgb[2] * fgAlpha + bgRgb[2] * (1 - fgAlpha),
  ];
}

function relLuminance([r, g, b]) {
  const toLin = (c) => {
    const s = c / 255;
    return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * toLin(r) + 0.7152 * toLin(g) + 0.0722 * toLin(b);
}

function contrastRatio(rgb1, rgb2) {
  const l1 = relLuminance(rgb1);
  const l2 = relLuminance(rgb2);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

test('Apple Liquid Glass Theme Verification Suite (Monochrome Silver · Adaptive · Ultra-Clear)', async (t) => {
  const css = fs.readFileSync(CSS_PATH, 'utf8').replace(/\r\n/g, '\n');
  const rootMarker = ':root,\n[data-lg-theme="light-crystal"] {';
  const adaptiveDarkMarker = '@media (prefers-color-scheme: dark) {';
  const darkMarker = '[data-lg-theme="dark-obsidian"] {';

  const rootBlock = extractBlock(css, rootMarker);
  const adaptiveDarkOuter = extractBlock(css, adaptiveDarkMarker);
  const darkBlock = extractBlock(css, darkMarker);
  const rootTokens = parseTokens(rootBlock);
  const darkTokens = parseTokens(darkBlock);

  await t.test('1. CSS syntax has balanced braces, every var(--*) exists in :root, and zero stray hex colors', () => {
    let depth = 0;
    for (const ch of css) {
      if (ch === '{') depth += 1;
      else if (ch === '}') depth -= 1;
      assert.ok(depth >= 0, 'Unexpected closing brace in nusaserver.css');
    }
    assert.equal(depth, 0, 'Unclosed opening brace in nusaserver.css');

    const varRefs = [...css.matchAll(/var\((--[a-zA-Z0-9-]+)\)/g)].map((m) => m[1]);
    assert.ok(varRefs.length > 80, 'Expected rich centralized --lg-* and semantic token usage');
    const missing = [...new Set(varRefs)].filter((name) => !(name in rootTokens));
    assert.deepEqual(missing, [], `Undefined CSS custom properties: ${missing.join(', ')}`);

    let stripped = stripBlock(css, rootMarker);
    stripped = stripBlock(stripped, adaptiveDarkMarker);
    stripped = stripBlock(stripped, darkMarker);
    stripped = stripped.replace(/\/\*[\s\S]*?\*\//g, '').replace(/url\(#[^)]+\)/g, '');
    const strayHex = stripped.match(/#[0-9a-fA-F]{3,8}\b/g) || [];
    assert.deepEqual(strayHex, [], `Found raw hex color literals outside token definitions: ${strayHex.join(', ')}`);
  });

  await t.test('2. Four-layer optical anatomy + safe cross-browser SVG refraction & single-blur discipline', () => {
    assert.ok(css.includes('-webkit-backdrop-filter: blur(var(--lg-blur)) saturate(var(--lg-saturate)) brightness(var(--lg-brightness));'), 'Missing WebKit Ultra-Clear backdrop-filter');
    assert.ok(css.includes('backdrop-filter: blur(var(--lg-blur)) saturate(var(--lg-saturate)) brightness(var(--lg-brightness));'), 'Missing standard Ultra-Clear backdrop-filter');
    assert.ok(css.includes('mask-composite: exclude;'), 'Missing asymmetric masked specular rim (mask-composite: exclude)');
    assert.ok(css.includes('-webkit-mask-composite: xor;'), 'Missing Safari WebKit specular rim mask-composite');
    assert.ok(css.includes('url(#lg-refract-soft)'), 'Missing progressive Chromium soft SVG lens refraction');
    assert.ok(css.includes('url(#lg-refract-clear)'), 'Missing progressive Chromium clear SVG lens refraction');
    assert.ok(css.includes('.panel .alert-banner'), 'Nested alert-banner inside blurred panel should disable nested backdrop-filter');

    // Verify Ultra-Clear optical parameters
    assert.equal(rootTokens['--lg-blur'], '16px', 'Ultra-Clear blur should be 16px');
    assert.equal(rootTokens['--lg-saturate'], '195%', 'Ultra-Clear saturation should be 195%');

    // Verify translucent directional fill alpha bounds in both themes
    const lightFillAlphas = ['--lg-fill-start', '--lg-fill-mid', '--lg-fill-end'].map((k) => {
      const m = rootTokens[k].match(/rgba\([^)]*,\s*([0-9.]+)\)/);
      assert.ok(m, `Light Crystal ${k} must be rgba`);
      return Number(m[1]);
    });
    assert.ok(lightFillAlphas[0] > lightFillAlphas[1] && lightFillAlphas[1] > lightFillAlphas[2], 'Light Crystal fill should step directionally top-left -> bottom-right');
    assert.ok(lightFillAlphas[0] <= 0.70 && lightFillAlphas[2] >= 0.25, 'Light Crystal fill should stay translucent Ultra-Clear');

    const darkFillAlphas = ['--lg-fill-start', '--lg-fill-mid', '--lg-fill-end'].map((k) => {
      const m = darkTokens[k].match(/rgba\([^)]*,\s*([0-9.]+)\)/);
      assert.ok(m, `Dark Obsidian ${k} must be rgba`);
      return Number(m[1]);
    });
    assert.ok(darkFillAlphas[0] > darkFillAlphas[1] && darkFillAlphas[1] > darkFillAlphas[2], 'Dark Obsidian fill should step directionally top-left -> bottom-right');
    assert.ok(darkFillAlphas[0] <= 0.16 && darkFillAlphas[2] >= 0.02, 'Dark Obsidian fill should stay Ultra-Clear translucent');
  });

  await t.test('3. Adaptive Light Crystal / Dark Obsidian + Monochrome Silver + Clean Minimal canvas', () => {
    assert.ok(adaptiveDarkOuter.includes(':root:not([data-lg-theme="light-crystal"])'), 'Adaptive media query must target :root unless light-crystal is explicitly selected');
    assert.equal(rootTokens['--lg-accent'], '#1e293b', 'Light Crystal Monochrome Silver accent should be slate-graphite');
    assert.equal(darkTokens['--lg-accent'], '#e2e8f0', 'Dark Obsidian Monochrome Silver accent should be luminous silver');
    assert.equal(rootTokens['--lg-on-accent'], '#ffffff');
    assert.equal(darkTokens['--lg-on-accent'], '#0b1220');

    for (const cls of ['.lg-canvas', '.lg-wash-primary', '.lg-wash-secondary', '.lg-arch-ring-a', '.lg-arch-ring-b', '.lg-canvas-grid']) {
      assert.ok(css.includes(cls), `Missing Clean Minimal canvas selector ${cls}`);
    }
  });

  await t.test('4. Ultra-Rounded Squircle & Pill concentric radii, fluid spring motion & responsive containment', () => {
    assert.equal(rootTokens['--lg-radius-xl'], '30px', 'Expected 30px squircle shell radius');
    assert.equal(rootTokens['--lg-radius-lg'], '24px', 'Expected 24px Bento card radius');
    assert.equal(rootTokens['--lg-radius-pill'], '9999px', 'Expected pill radius token');
    assert.ok(rootTokens['--lg-ease-spring'].includes('cubic-bezier(0.34, 1.56, 0.64, 1)'), 'Expected tactile spring easing');
    assert.ok(rootTokens['--lg-ease-fluid'].includes('cubic-bezier(0.22, 1, 0.36, 1)'), 'Expected fluid settle easing');

    assert.ok(extractBlock(css, '.nav-rail {').includes('border-radius: var(--lg-radius-xl)'), 'Floating sidebar should use squircle --lg-radius-xl');
    assert.ok(extractBlock(css, '.top-app-bar {').includes('border-radius: var(--lg-radius-pill)'), 'Floating desktop topbar should use pill capsule contour');
    assert.ok(extractBlock(css, '.auth-topbar {').includes('border-radius: var(--lg-radius-pill)'), 'Floating auth topbar should use pill capsule contour');
    assert.ok(extractBlock(css, '.user-card {').includes('calc(var(--lg-radius-xl) - var(--space-3))'), 'Sidebar user-card must compute concentric inner radius');
    assert.ok(extractBlock(css, '.spec-item {').includes('calc(var(--lg-radius-lg) - 8px)'), 'Recessed spec-item must compute concentric inner radius');
    assert.ok(extractBlock(css, '.kpi-card:hover {').includes('translateY(-3px)'), 'Interactive KPI cards should elevate on hover');
    assert.ok(css.includes('.lg-interactive > .lg-sheen'), 'Missing dynamic pointer specular sheen rule');
    assert.ok(css.includes('.lg-pill-indicator'), 'Missing fluid sliding pill indicator rule');

    // Responsive containment for mobile viewports
    const toolbarBlock = extractBlock(css, '.toolbar-left,\n.toolbar-right {');
    assert.ok(toolbarBlock.includes('min-width: 0;') && toolbarBlock.includes('max-width: 100%;'));
    const filterTabsBlock = extractBlock(css, '.filter-tabs {');
    assert.ok(filterTabsBlock.includes('max-width: 100%;') && filterTabsBlock.includes('overflow-x: auto;'));
    const filterTabBlock = extractBlock(css, '.filter-tab {');
    assert.ok(filterTabBlock.includes('white-space: nowrap;') && filterTabBlock.includes('flex-shrink: 0;'));
  });

  await t.test('5. Mandatory accessibility fallbacks (no backdrop-filter, reduced transparency, reduced motion)', () => {
    assert.ok(css.includes('@supports not ((backdrop-filter: blur(1px)) or (-webkit-backdrop-filter: blur(1px)))'), 'Missing @supports backdrop-filter fallback');
    assert.ok(css.includes('@media (prefers-reduced-transparency: reduce)'), 'Missing prefers-reduced-transparency fallback');
    assert.ok(css.includes('@media (prefers-reduced-motion: reduce)'), 'Missing prefers-reduced-motion fallback');
  });

  await t.test('6. Mathematical WCAG 2.2 AA contrast audit across Clean Minimal canvas in both themes', () => {
    const lightBases = ['#f4f6fa', '#eef2f7', '#e2e8f0'].map(hexToRgb);
    const lightWashes = [
      { rgb: hexToRgb('#ffffff'), a: 0.65 },
      { rgb: hexToRgb('#94a3b8'), a: 0.24 },
      { rgb: hexToRgb('#cbd5e1'), a: 0.35 },
    ];
    const lightSurfaces = [];
    for (const base of lightBases) {
      lightSurfaces.push(blend([255, 255, 255], 0.44, base));
      for (const wash of lightWashes) {
        lightSurfaces.push(blend([255, 255, 255], 0.44, blend(wash.rgb, wash.a, base)));
      }
    }

    const darkBases = ['#05070b', '#090c13', '#0b1018'].map(hexToRgb);
    const darkWashes = [
      { rgb: hexToRgb('#e2e8f0'), a: 0.16 },
      { rgb: hexToRgb('#94a3b8'), a: 0.16 },
      { rgb: hexToRgb('#64748b'), a: 0.16 },
    ];
    const darkSurfaces = [];
    for (const base of darkBases) {
      darkSurfaces.push(blend([255, 255, 255], 0.12, base));
      for (const wash of darkWashes) {
        darkSurfaces.push(blend([255, 255, 255], 0.12, blend(wash.rgb, wash.a, base)));
      }
    }

    const textTokenNames = [
      '--lg-text-primary',
      '--lg-text-secondary',
      '--lg-text-muted',
      '--lg-accent-text',
      '--success',
      '--warning',
      '--danger',
      '--info',
    ];

    for (const name of textTokenNames) {
      const lightRgb = hexToRgb(rootTokens[name]);
      const minLight = Math.min(...lightSurfaces.map((s) => contrastRatio(lightRgb, s)));
      assert.ok(minLight >= 4.5, `Light Crystal ${name} (${rootTokens[name]}) contrast ${minLight.toFixed(2)}:1 < 4.5:1`);

      const darkRgb = hexToRgb(darkTokens[name]);
      const minDark = Math.min(...darkSurfaces.map((s) => contrastRatio(darkRgb, s)));
      assert.ok(minDark >= 4.5, `Dark Obsidian ${name} (${darkTokens[name]}) contrast ${minDark.toFixed(2)}:1 < 4.5:1`);
    }

    // Verify primary Monochrome Silver CTA button contrast in both themes
    const lightBtnCr = contrastRatio(hexToRgb(rootTokens['--lg-on-accent']), hexToRgb(rootTokens['--lg-accent']));
    const darkBtnCr = contrastRatio(hexToRgb(darkTokens['--lg-on-accent']), hexToRgb(darkTokens['--lg-accent']));
    assert.ok(lightBtnCr >= 4.5, `Light Crystal CTA contrast ${lightBtnCr.toFixed(2)}:1 < 4.5:1`);
    assert.ok(darkBtnCr >= 4.5, `Dark Obsidian CTA contrast ${darkBtnCr.toFixed(2)}:1 < 4.5:1`);
  });

  await t.test('7. All rendered EJS pages mount SVG refraction filters, Clean Minimal canvas & Adaptive toggle', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nusaserver-theme-test-'));
    const dbPath = path.join(tmpDir, 'theme-test.db');
    const { server, io } = createApp({ dbPath });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address();
    const baseUrl = `http://127.0.0.1:${port}`;

    try {
      const loginRes = await fetch(`${baseUrl}/login`);
      assert.equal(loginRes.status, 200);
      const loginHtml = await loginRes.text();
      assert.ok(loginHtml.includes('data-lg-shape="squircle"'), '/login missing squircle shape attribute');
      assert.ok(loginHtml.includes('id="lg-refract-soft"') && loginHtml.includes('id="lg-refract-clear"'), '/login missing SVG refraction filters');
      assert.ok(loginHtml.includes('class="lg-canvas" aria-hidden="true"'), '/login missing Clean Minimal canvas');
      assert.ok(loginHtml.includes('Dark Obsidian'), '/login missing Liquid Glass theme toggle label');
      assert.ok(!loginHtml.includes('Aurora Dark'), '/login still contains old Aurora theme label');

      let cookie = '';
      const authRes = await fetch(`${baseUrl}/login`, {
        method: 'POST',
        redirect: 'manual',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ username: 'admin', password: 'nusaserver123' }),
      });
      assert.equal(authRes.status, 302);
      const setCookie = authRes.headers.getSetCookie ? authRes.headers.getSetCookie() : [];
      cookie = setCookie.map((c) => c.split(';')[0]).join('; ');

      for (const route of ['/', '/instances', '/files', '/terminal', '/tunnels', '/telegram', '/system']) {
        const res = await fetch(`${baseUrl}${route}`, { headers: { Cookie: cookie } });
        assert.equal(res.status, 200, `Expected 200 on ${route}`);
        const html = await res.text();
        assert.ok(html.includes('data-lg-shape="squircle"'), `${route} missing squircle shape attribute`);
        assert.ok(html.includes('id="lg-refract-soft"'), `${route} missing SVG refraction filter`);
        assert.ok(html.includes('class="lg-canvas" aria-hidden="true"'), `${route} missing Clean Minimal canvas`);
        assert.ok(html.includes('class="lg-lens lg-lens-clear"'), `${route} missing floating chrome optical lens`);
        assert.ok(html.includes('Dark Obsidian'), `${route} missing Liquid Glass theme toggle`);
        assert.ok(!html.includes('Aurora Dark'), `${route} still has old Aurora Dark label`);
      }

      const appJs = await (await fetch(`${baseUrl}/js/app.js`, { headers: { Cookie: cookie } })).text();
      assert.ok(appJs.includes('Light Crystal') && appJs.includes('Dark Obsidian'), 'app.js missing Liquid Glass theme labels');
      assert.ok(appJs.includes('prefers-color-scheme: dark'), 'app.js missing Adaptive OS scheme synchronization');
      assert.ok(appJs.includes('initLiquidGlassOptics') && appJs.includes('initSlidingPillTabs'), 'app.js missing optical sheen and sliding pill hooks');
      assert.ok(appJs.includes('nusaserver:theme-changed'), 'app.js missing theme-changed event');

      const dashJs = await (await fetch(`${baseUrl}/js/dashboard.js`, { headers: { Cookie: cookie } })).text();
      assert.ok(dashJs.includes('--chart-grid') && dashJs.includes('--series-cpu-fill'), 'dashboard.js should read chart CSS tokens');
      assert.ok(dashJs.includes('isDarkTheme'), 'dashboard.js should respect Adaptive theme helper');

      const termJs = await (await fetch(`${baseUrl}/js/terminal.js`, { headers: { Cookie: cookie } })).text();
      assert.ok(termJs.includes('isDarkTheme'), 'terminal.js should respect Adaptive theme helper');
    } finally {
      systemMonitorService.stopSystemMonitor();
      tunnelService.stopAllTunnels();
      pm2Service.disconnectPm2();
      io.close();
      if (typeof server.closeAllConnections === 'function') {
        server.closeAllConnections();
      }
      await new Promise((resolve) => server.close(resolve));
      closeDatabase();
      fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    }
  });
});
