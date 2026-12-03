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

test('Glassmorphism Theme Verification Suite (AGENT.md + WCAG 2.2 AA)', async (t) => {
  const css = fs.readFileSync(CSS_PATH, 'utf8').replace(/\r\n/g, '\n');
  const rootBlock = extractBlock(css, ':root {');
  const darkBlock = extractBlock(css, '[data-theme="slate"] {');
  const rootTokens = parseTokens(rootBlock);
  const darkTokens = parseTokens(darkBlock);

  await t.test('1. CSS syntax has balanced braces and every var(--token) is defined in :root', () => {
    let depth = 0;
    for (const ch of css) {
      if (ch === '{') depth += 1;
      else if (ch === '}') depth -= 1;
      assert.ok(depth >= 0, 'Unexpected closing brace in nusaserver.css');
    }
    assert.equal(depth, 0, 'Unclosed opening brace in nusaserver.css');

    const varRefs = [...css.matchAll(/var\((--[a-zA-Z0-9-]+)\)/g)].map((m) => m[1]);
    assert.ok(varRefs.length > 50, 'Expected semantic token usage throughout CSS');
    const missing = [...new Set(varRefs)].filter((name) => !(name in rootTokens));
    assert.deepEqual(missing, [], `Undefined CSS custom properties: ${missing.join(', ')}`);

    // Verify zero hardcoded hex colors outside :root and [data-theme="slate"] token blocks
    const cssWithoutTokenBlocks = css
      .replace(`:root {${rootBlock}}`, '')
      .replace(`[data-theme="slate"] {${darkBlock}}`, '')
      .replace(/\/\*[\s\S]*?\*\//g, '');
    const strayHex = cssWithoutTokenBlocks.match(/#[0-9a-fA-F]{3,8}\b/g) || [];
    assert.deepEqual(strayHex, [], `Found raw hex color literals outside token definitions: ${strayHex.join(', ')}`);
  });

  await t.test('2. Trait 1 (AGENT.md): Translucent glass + backdrop-filter blur & fallback', () => {
    assert.ok(css.includes('backdrop-filter: blur(var(--glass-blur))'), 'Missing standard backdrop-filter blur');
    assert.ok(css.includes('-webkit-backdrop-filter: blur(var(--glass-blur))'), 'Missing Safari/WebKit backdrop-filter blur');
    assert.ok(css.includes('@supports not ((backdrop-filter: blur(1px)) or (-webkit-backdrop-filter: blur(1px)))'), 'Missing graceful fallback');
    assert.ok(css.includes('.panel .alert-banner'), 'Nested alert-banner inside blurred panel should disable nested backdrop-filter');

    for (const [mode, tokens] of [['Aurora Light', rootTokens], ['Aurora Dark', darkTokens]]) {
      const alphas = [...tokens['--glass-bg'].matchAll(/rgba\([^)]*,\s*([0-9.]+)\)/g)].map((m) => Number(m[1]));
      assert.ok(alphas.length >= 2, `${mode} --glass-bg should use translucent rgba gradient stops`);
      for (const a of alphas) {
        assert.ok(a >= 0.30 && a <= 0.65, `${mode} --glass-bg alpha ${a} should stay translucent (0.30-0.65)`);
      }
    }
  });

  await t.test('3. Trait 2 (AGENT.md): Subtle 1px semi-transparent white border without muddy outer dark ring', () => {
    for (const [mode, tokens] of [['Aurora Light', rootTokens], ['Aurora Dark', darkTokens]]) {
      for (const key of ['--glass-border', '--glass-border-bright', '--glass-border-inner']) {
        const m = tokens[key].match(/^rgba\(255,\s*255,\s*255,\s*([0-9.]+)\)$/);
        assert.ok(m, `${mode} ${key} must be semi-transparent white rgba(255,255,255,a), got: ${tokens[key]}`);
        const alpha = Number(m[1]);
        assert.ok(alpha > 0.1 && alpha < 1, `${mode} ${key} alpha ${alpha} must be semi-transparent`);
      }
      assert.ok(!tokens['--shadow-glass'].includes('var(--glass-hairline)'), `${mode} --shadow-glass must not paint dark outer ring`);
      assert.ok(!tokens['--shadow-glass-shell'].includes('var(--glass-hairline)'), `${mode} --shadow-glass-shell must not paint dark outer ring`);
    }
    assert.ok(css.includes('border: 1px solid var(--glass-border);'), 'Glass containers must use 1px semi-transparent white border');
  });

  await t.test('4. Trait 3 & 4 (AGENT.md): Multi-layer floating hierarchy + colorful gradient & abstract shapes', () => {
    for (const cls of [
      '.glass-backdrop-scene',
      '.glass-orb-cobalt',
      '.glass-orb-magenta',
      '.glass-orb-cyan',
      '.glass-orb-amber',
      '.glass-prism-a',
      '.glass-prism-b',
    ]) {
      assert.ok(css.includes(cls), `Missing abstract backdrop shape selector ${cls}`);
    }

    assert.ok(rootTokens['--bg-canvas-gradient'].includes('linear-gradient'), 'Light canvas must include vibrant multi-stop gradient');
    assert.ok(darkTokens['--bg-canvas-gradient'].includes('linear-gradient'), 'Dark canvas must include vibrant multi-stop gradient');
    assert.ok(extractBlock(css, '.nav-rail {').includes('border-radius: var(--radius-xl)'), 'Desktop sidebar should float with rounded corners');
    assert.ok(extractBlock(css, '.top-app-bar {').includes('border-radius: var(--radius-lg)'), 'Topbar should float with rounded corners');
    assert.ok(extractBlock(css, '.auth-topbar {').includes('border-radius: var(--radius-lg)'), 'Auth topbar should float with rounded corners');
    assert.ok(extractBlock(css, '.kpi-card:hover {').includes('translateY(-3px)'), 'Interactive KPI cards should elevate on hover');
    assert.ok(extractBlock(css, '.spec-item {').includes('var(--shadow-inner-float)'), 'Interior compartments should form Layer-3 depth');

    // Verify responsive containment for filter-tabs & toolbars so mobile screens never overflow horizontally
    const toolbarLeftBlock = extractBlock(css, '.toolbar-left,\n.toolbar-right {');
    assert.ok(toolbarLeftBlock.includes('min-width: 0;'), '.toolbar-left/.toolbar-right must enforce min-width: 0');
    assert.ok(toolbarLeftBlock.includes('max-width: 100%;'), '.toolbar-left/.toolbar-right must enforce max-width: 100%');
    const filterTabsBlock = extractBlock(css, '.filter-tabs {');
    assert.ok(filterTabsBlock.includes('max-width: 100%;') && filterTabsBlock.includes('overflow-x: auto;'), '.filter-tabs must clamp to 100% width and scroll horizontally');
    const filterTabBlock = extractBlock(css, '.filter-tab {');
    assert.ok(filterTabBlock.includes('white-space: nowrap;') && filterTabBlock.includes('flex-shrink: 0;'), '.filter-tab must stay single-line without vertical text crushing');
  });

  await t.test('5. Trait 5 (AGENT.md): Wide-spread soft floating shadows (positive spread, wide blur)', () => {
    const shadowKeys = ['--shadow-glass', '--shadow-glass-shell', '--shadow-glass-hover', '--shadow-glass-sm', '--shadow-inner-float', '--shadow-lg'];
    for (const [mode, tokens] of [['Aurora Light', rootTokens], ['Aurora Dark', darkTokens]]) {
      for (const key of shadowKeys) {
        const val = tokens[key];
        assert.ok(val, `${mode} missing shadow token ${key}`);
        // Extract non-inset drop shadows: "<x> <y> <blur>px <spread>px rgba(...)"
        const drops = [...val.matchAll(/(?<!inset\s)(?:\b0|\d+px)\s+\d+px\s+(\d+)px\s+(-?\d+)px\s+rgba\(/g)];
        assert.ok(drops.length >= 1, `${mode} ${key} should include soft drop shadow with explicit blur and spread`);
        const hasWidePositiveSpread = drops.some(([, blur, spread]) => Number(blur) >= 20 && Number(spread) >= 1);
        assert.ok(hasWidePositiveSpread, `${mode} ${key} must have soft blur (>=20px) and positive spread (>=1px), got: ${val}`);
        const hasNegativeSpread = drops.some(([, , spread]) => Number(spread) < 0);
        assert.equal(hasNegativeSpread, false, `${mode} ${key} must not pinch shadows with negative spread`);
      }
    }
  });

  await t.test('6. Mathematical WCAG 2.2 AA contrast audit across vibrant orbs in both themes', () => {
    const lightBases = ['#CFE4FF', '#E5D9FF', '#FFD6EC', '#C2F4F8'].map(hexToRgb);
    const lightOrbs = [
      { rgb: hexToRgb('#2E6BFF'), a: 0.56 },
      { rgb: hexToRgb('#EC4899'), a: 0.50 },
      { rgb: hexToRgb('#8B5CF6'), a: 0.52 },
      { rgb: hexToRgb('#06B6D4'), a: 0.48 },
      { rgb: hexToRgb('#F97316'), a: 0.46 },
    ];
    const lightSurfaces = [];
    for (const base of lightBases) {
      lightSurfaces.push(blend([255, 255, 255], 0.50, base));
      for (const orb of lightOrbs) {
        lightSurfaces.push(blend([255, 255, 255], 0.50, blend(orb.rgb, orb.a, base)));
      }
    }

    const darkBases = ['#0D1538', '#1D1344', '#291145', '#0B2440'].map(hexToRgb);
    const darkOrbs = [
      { rgb: hexToRgb('#1856FF'), a: 0.55 },
      { rgb: hexToRgb('#D946EF'), a: 0.46 },
      { rgb: hexToRgb('#06B6D4'), a: 0.44 },
      { rgb: hexToRgb('#F43F5E'), a: 0.44 },
      { rgb: hexToRgb('#7C3AED'), a: 0.50 },
    ];
    const darkSurfaces = [];
    for (const base of darkBases) {
      darkSurfaces.push(blend([18, 22, 52], 0.58, base));
      for (const orb of darkOrbs) {
        darkSurfaces.push(blend([18, 22, 52], 0.58, blend(orb.rgb, orb.a, base)));
      }
    }

    const textTokenNames = [
      '--text-primary',
      '--text-secondary',
      '--text-muted',
      '--accent-text',
      '--success',
      '--warning',
      '--danger',
      '--info',
    ];

    for (const name of textTokenNames) {
      const lightRgb = hexToRgb(rootTokens[name]);
      const minLight = Math.min(...lightSurfaces.map((s) => contrastRatio(lightRgb, s)));
      assert.ok(minLight >= 4.5, `Aurora Light ${name} (${rootTokens[name]}) contrast ${minLight.toFixed(2)}:1 < 4.5:1`);

      const darkRgb = hexToRgb(darkTokens[name]);
      const minDark = Math.min(...darkSurfaces.map((s) => contrastRatio(darkRgb, s)));
      assert.ok(minDark >= 4.5, `Aurora Dark ${name} (${darkTokens[name]}) contrast ${minDark.toFixed(2)}:1 < 4.5:1`);
    }
  });

  await t.test('7. All rendered EJS pages mount abstract glass backdrop and Aurora theme toggle', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nusaserver-theme-test-'));
    const dbPath = path.join(tmpDir, 'theme-test.db');
    const { server, io } = createApp({ dbPath });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address();
    const baseUrl = `http://127.0.0.1:${port}`;

    try {
      // Check unauthenticated /login page first
      const loginRes = await fetch(`${baseUrl}/login`);
      assert.equal(loginRes.status, 200);
      const loginHtml = await loginRes.text();
      assert.ok(loginHtml.includes('class="glass-backdrop-scene" aria-hidden="true"'), '/login missing abstract glass backdrop');
      assert.ok(loginHtml.includes('glass-orb-cobalt'), '/login missing abstract orbs');
      assert.ok(loginHtml.includes('glass-prism-a'), '/login missing geometric prisms');
      assert.ok(loginHtml.includes('Aurora Dark'), '/login missing updated theme toggle label');
      assert.ok(!loginHtml.includes('Obsidian Glass'), '/login still contains old theme label');

      // Authenticate and check all main pages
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
        assert.ok(html.includes('class="glass-backdrop-scene" aria-hidden="true"'), `${route} missing abstract glass backdrop`);
        assert.ok(html.includes('glass-orb-magenta'), `${route} missing abstract orbs`);
        assert.ok(html.includes('glass-prism-b'), `${route} missing geometric prisms`);
        assert.ok(html.includes('Aurora Dark'), `${route} missing Aurora Dark toggle`);
        assert.ok(!html.includes('Obsidian Glass'), `${route} still has old Obsidian Glass label`);
      }

      // Verify JS widget theme synchronization assets
      const appJs = await (await fetch(`${baseUrl}/js/app.js`, { headers: { Cookie: cookie } })).text();
      assert.ok(appJs.includes('Aurora Light') && appJs.includes('Aurora Dark'), 'app.js missing Aurora theme labels');
      assert.ok(appJs.includes('nusaserver:theme-changed'), 'app.js missing theme-changed event');

      const dashJs = await (await fetch(`${baseUrl}/js/dashboard.js`, { headers: { Cookie: cookie } })).text();
      assert.ok(dashJs.includes('--chart-grid') && dashJs.includes('--series-cpu-fill'), 'dashboard.js should read chart CSS tokens');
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
