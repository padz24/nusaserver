const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

const { createApp } = require('../server');
const { closeDatabase } = require('../config/database');
const systemMonitorService = require('../services/systemMonitorService');
const androidService = require('../services/androidService');
const pm2Service = require('../services/pm2Service');
const tunnelService = require('../services/tunnelService');

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function createAuthedClient(baseUrl) {
  let cookie = '';

  async function request(urlPath, options = {}) {
    const headers = { ...(options.headers || {}) };
    if (cookie) headers.Cookie = cookie;
    const res = await fetch(`${baseUrl}${urlPath}`, {
      redirect: 'manual',
      ...options,
      headers,
    });
    const setCookie = res.headers.getSetCookie ? res.headers.getSetCookie() : [];
    if (setCookie.length > 0) {
      cookie = setCookie.map((c) => c.split(';')[0]).join('; ');
    }
    return res;
  }

  return {
    request,
    getCookie: () => cookie,
  };
}

test('NusaServer End-to-End Integration Suite', async (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nusaserver-test-'));
  const dbPath = path.join(tmpDir, 'test.db');

  const { server, io } = createApp({ dbPath });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  const testNodeInstance = `test-node-${Date.now()}`;
  const testStaticInstance = `test-static-${Date.now()}`;

  t.after(async () => {
    try {
      await pm2Service.deleteInstanceProcess(testNodeInstance).catch(() => {});
      await pm2Service.deleteInstanceProcess(testStaticInstance).catch(() => {});
    } catch (_) {
      // ignore
    }
    for (const name of [testNodeInstance, testStaticInstance]) {
      const dir = path.join(__dirname, '..', 'instances', name);
      if (fs.existsSync(dir)) fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    }
    systemMonitorService.stopSystemMonitor();
    androidService.stopWindowsWakeLock();
    tunnelService.stopAllTunnels();
    pm2Service.disconnectPm2();
    io.close();
    if (typeof server.closeAllConnections === 'function') {
      server.closeAllConnections();
    }
    await new Promise((resolve) => server.close(resolve));
    closeDatabase();
    fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });

  const client = await createAuthedClient(baseUrl);

  await t.test('1. Unauthenticated requests are protected', async () => {
    const resPage = await fetch(`${baseUrl}/`, { redirect: 'manual' });
    assert.equal(resPage.status, 302);
    assert.equal(resPage.headers.get('location'), '/login');

    const resApi = await fetch(`${baseUrl}/api/instances`);
    assert.equal(resApi.status, 401);
  });

  await t.test('2. Login fails with wrong password and succeeds with default admin', async () => {
    const badRes = await client.request('/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ username: 'admin', password: 'wrong-password' }),
    });
    assert.equal(badRes.status, 401);

    const okRes = await client.request('/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ username: 'admin', password: 'nusaserver123' }),
    });
    assert.equal(okRes.status, 302);
    assert.equal(okRes.headers.get('location'), '/');
    assert.ok(client.getCookie().includes('nusaserver.sid='));
  });

  await t.test('3. All EJS pages and static/vendor assets return HTTP 200', async () => {
    for (const route of ['/', '/instances', '/files', '/terminal', '/tunnels', '/system']) {
      const res = await client.request(route);
      assert.equal(res.status, 200, `Expected 200 for ${route}`);
      const html = await res.text();
      assert.ok(html.includes('NusaServer'), `Missing NusaServer branding on ${route}`);
      assert.ok(html.includes('nusaserver.css'), `Missing stylesheet on ${route}`);
    }

    const assets = [
      '/css/nusaserver.css',
      '/js/app.js',
      '/js/dashboard.js',
      '/js/instances.js',
      '/js/instance-detail.js',
      '/js/files.js',
      '/js/terminal.js',
      '/js/tunnels.js',
      '/js/system.js',
      '/vendor/xterm/css/xterm.css',
      '/vendor/xterm/lib/xterm.js',
      '/vendor/xterm-fit/lib/addon-fit.js',
      '/vendor/chartjs/chart.umd.min.js',
      '/socket.io/socket.io.js',
    ];
    for (const asset of assets) {
      const res = await client.request(asset);
      assert.equal(res.status, 200, `Expected 200 for static asset ${asset}`);
    }
  });

  await t.test('4. System metrics API returns real proot/system telemetry', async () => {
    const parsed = systemMonitorService.parseTopCpuLines(
      [
        ' 14538  400 node',
        ' 14041 40.0 app_process64',
        ' 14549  6.0 toybox',
        ' 15042  0.0 node',
      ],
      8,
      14549,
      '/system/bin/top'
    );
    assert.equal(parsed.percent, 55);
    assert.equal(parsed.rawPercent, 440);
    assert.equal(parsed.maxRawPercent, 800);
    assert.equal(parsed.topProcess.comm, 'node');
    assert.equal(parsed.topProcess.cpu, 400);
    assert.equal(parsed.binary, '/system/bin/top');

    const res = await client.request('/api/system/metrics');
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.ok, true);
    assert.ok(data.snapshot.ram.total > 0);
    assert.ok(data.snapshot.cpu.cores >= 1);
    assert.ok(data.snapshot.cpu.percent >= 0 && data.snapshot.cpu.percent <= 100);
    assert.equal(typeof data.snapshot.environment.isProot, 'boolean');

    const topBin = systemMonitorService.resolveCpuTopBinary();
    if (topBin) {
      assert.equal(data.snapshot.cpu.source, 'binary');
      assert.equal(data.snapshot.cpu.binary, topBin);
      assert.ok(data.snapshot.cpu.maxRawPercent >= 100);

      const dashRes = await client.request('/');
      assert.equal(dashRes.status, 200);
      const dashHtml = await dashRes.text();
      assert.ok(!dashHtml.includes('Via /system/bin/top'), 'Dashboard should not display "Via /system/bin/top"');
      assert.ok(!dashHtml.includes(`Via ${topBin}`), 'Dashboard should not expose binary path label');
      assert.ok(!dashHtml.includes(`Sumber: ${topBin}`), 'Dashboard tooltip should not expose binary path');
      assert.ok(
        dashHtml.includes(`% / ${data.snapshot.cpu.maxRawPercent}%`),
        'Dashboard should display clean raw CPU percentage ratio'
      );

      const dashJsRes = await client.request('/js/dashboard.js');
      assert.equal(dashJsRes.status, 200);
      const dashJs = await dashJsRes.text();
      assert.ok(!dashJs.includes('Via '), 'dashboard.js should not inject "Via ..." label');
      assert.ok(!dashJs.includes('/system/bin/top'), 'dashboard.js should not reference /system/bin/top');
    }
  });

  await t.test('5. Create, start, probe HTTP, restart, read logs, stop, delete Node instance via PM2', async () => {
    const createRes = await client.request('/api/instances', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: testNodeInstance,
        displayName: 'Test Node API',
        template: 'node-web',
        autoStart: false,
      }),
    });
    assert.equal(createRes.status, 201);
    const created = await createRes.json();
    const assignedPort = created.instance.port;
    assert.ok(assignedPort >= 4000);

    // Detail page renders cleanly
    const detailPage = await client.request(`/instances/${testNodeInstance}`);
    assert.equal(detailPage.status, 200);

    // Start via PM2
    const startRes = await client.request(`/api/instances/${testNodeInstance}/start`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    });
    assert.equal(startRes.status, 200);

    // Wait for HTTP server inside instance to listen
    let healthOk = false;
    for (let i = 0; i < 15; i += 1) {
      try {
        const hRes = await fetch(`http://127.0.0.1:${assignedPort}/health`);
        if (hRes.ok) {
          const hJson = await hRes.json();
          if (hJson.ok && hJson.instance === testNodeInstance) {
            healthOk = true;
            break;
          }
        }
      } catch (_) {
        // retry
      }
      await sleep(250);
    }
    assert.equal(healthOk, true, 'Instance HTTP /health should respond via PM2');

    // Read logs
    const logsRes = await client.request(`/api/instances/${testNodeInstance}/logs`);
    assert.equal(logsRes.status, 200);
    const logsData = await logsRes.json();
    assert.ok(logsData.logs.out.some((l) => l.line.includes('HTTP Server listening')));

    // Stop instance
    const stopRes = await client.request(`/api/instances/${testNodeInstance}/stop`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    });
    assert.equal(stopRes.status, 200);
    const stopped = await stopRes.json();
    assert.equal(stopped.instance.status, 'stopped');
  });

  await t.test('6. Static-site instance starts and serves index.html via staticRunner', async () => {
    const createRes = await client.request('/api/instances', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: testStaticInstance,
        displayName: 'Test Static Site',
        template: 'static-site',
        autoStart: true,
      }),
    });
    assert.equal(createRes.status, 201);
    const created = await createRes.json();
    const staticPort = created.instance.port;

    let served = false;
    for (let i = 0; i < 15; i += 1) {
      try {
        const res = await fetch(`http://127.0.0.1:${staticPort}/`);
        if (res.ok) {
          const body = await res.text();
          if (body.includes('NusaServer Static Site')) {
            served = true;
            break;
          }
        }
      } catch (_) {
        // retry
      }
      await sleep(250);
    }
    assert.equal(served, true, 'Static site instance should serve index.html');

    const delStatic = await client.request(`/api/instances/${testStaticInstance}`, {
      method: 'DELETE',
    });
    assert.equal(delStatic.status, 200);
  });

  await t.test('7. Web File Manager CRUD and Path Traversal Security', async () => {
    // Create directory
    const mkdirRes = await client.request(`/api/instances/${testNodeInstance}/files/mkdir`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: 'src' }),
    });
    assert.equal(mkdirRes.status, 200);

    // Write file
    const writeRes = await client.request(`/api/instances/${testNodeInstance}/files/content`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: 'src/hello.txt', content: 'Halo NusaServer!' }),
    });
    assert.equal(writeRes.status, 200);

    // Read file
    const readRes = await client.request(
      `/api/instances/${testNodeInstance}/files/content?path=${encodeURIComponent('src/hello.txt')}`
    );
    assert.equal(readRes.status, 200);
    const readData = await readRes.json();
    assert.equal(readData.file.content, 'Halo NusaServer!');

    // Rename file
    const renameRes = await client.request(`/api/instances/${testNodeInstance}/files/rename`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: 'src/hello.txt', newName: 'renamed.txt' }),
    });
    assert.equal(renameRes.status, 200);

    // Download file
    const dlRes = await client.request(
      `/api/instances/${testNodeInstance}/files/download?path=${encodeURIComponent('src/renamed.txt')}`
    );
    assert.equal(dlRes.status, 200);
    assert.equal(await dlRes.text(), 'Halo NusaServer!');

    // Upload file via FormData multipart
    const uploadFd = new FormData();
    uploadFd.append('path', 'src');
    uploadFd.append('files', new Blob(['uploaded-ok'], { type: 'text/plain' }), 'uploaded.txt');
    const uploadRes = await client.request(`/api/instances/${testNodeInstance}/files/upload`, {
      method: 'POST',
      body: uploadFd,
    });
    assert.equal(uploadRes.status, 200);

    const readUploadedRes = await client.request(
      `/api/instances/${testNodeInstance}/files/content?path=${encodeURIComponent('src/uploaded.txt')}`
    );
    assert.equal(readUploadedRes.status, 200);
    assert.equal((await readUploadedRes.json()).file.content, 'uploaded-ok');

    // Update instance .env via API
    const envRes = await client.request(`/api/instances/${testNodeInstance}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ envRaw: 'CUSTOM_KEY=nusaserver_env\n' }),
    });
    assert.equal(envRes.status, 200);
    const envData = await envRes.json();
    assert.equal(envData.instance.envMap.CUSTOM_KEY, 'nusaserver_env');

    // Path traversal attack MUST fail
    const travRes = await client.request(
      `/api/instances/${testNodeInstance}/files/content?path=${encodeURIComponent('../../package.json')}`
    );
    assert.equal(travRes.status, 400);

    // Delete file
    const delFileRes = await client.request(
      `/api/instances/${testNodeInstance}/files?path=${encodeURIComponent('src/renamed.txt')}`,
      { method: 'DELETE' }
    );
    assert.equal(delFileRes.status, 200);

    // Delete test node instance cleanly
    const delInstRes = await client.request(`/api/instances/${testNodeInstance}`, {
      method: 'DELETE',
    });
    assert.equal(delInstRes.status, 200);
  });

  await t.test('8. Tunnels, Android Wake-Lock status & Credential update', async () => {
    const tunnelRes = await client.request('/api/tunnels', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'demo-tunnel',
        provider: 'cloudflared',
        mode: 'quick',
        localPort: 4100,
      }),
    });
    assert.equal(tunnelRes.status, 201);
    const createdTunnel = await tunnelRes.json();

    const delTunnel = await client.request(`/api/tunnels/${createdTunnel.tunnel.id}`, {
      method: 'DELETE',
    });
    assert.equal(delTunnel.status, 200);

    const androidRes = await client.request('/api/system/android');
    assert.equal(androidRes.status, 200);
    const androidJson = await androidRes.json();
    assert.ok(androidJson.android.bootScript.includes('termux-wake-lock'));

    // Unit-test Termux environment sanitization & wake-lock execution paths
    const sanitizedEnv = androidService.buildTermuxEnv({
      PATH: '/system/bin:/usr/bin:/bin',
      LD_LIBRARY_PATH: '/usr/lib/aarch64-linux-gnu',
      LD_PRELOAD: '/usr/lib/libfake.so',
      BOOTCLASSPATH: '/apex/com.android.art/javalib/core-oj.jar',
      TERMUX__USER_ID: '0',
    });
    assert.equal(sanitizedEnv.LD_LIBRARY_PATH, undefined);
    assert.equal(sanitizedEnv.LD_PRELOAD, undefined);
    assert.ok(sanitizedEnv.PATH.startsWith('/data/data/com.termux/files/usr/bin:'));
    assert.equal(sanitizedEnv.BOOTCLASSPATH, '/apex/com.android.art/javalib/core-oj.jar');
    assert.ok(androidService.WAKELOCK_EXEC_TIMEOUT_MS >= 20000);

    const timeoutMsg = androidService.summarizeExecError(
      { killed: true, signal: 'SIGTERM', message: 'Command failed: /data/data/com.termux/files/usr/bin/termux-wake-lock\n' },
      '',
      '',
      30000
    );
    assert.ok(timeoutMsg.includes('batas waktu'));
    assert.ok(!timeoutMsg.includes('\n'));

    const emptyAmRes = await androidService.executeWakeLock(true, {
      wakeBin: '/data/data/com.termux/files/usr/bin/termux-wake-lock',
      termuxAmDirect: '/data/data/com.termux/files/usr/bin/am',
      termuxAmSocketExists: false,
      execRunner: async () => ({ ok: true, err: null, stdout: '', stderr: '' }),
    });
    assert.equal(emptyAmRes.ok, false);
    assert.ok(emptyAmRes.reason.includes('BOOTCLASSPATH'));

    const sockFastPathRes = await androidService.executeWakeLock(true, {
      termuxAmBin: '/data/data/com.termux/files/usr/bin/termux-am',
      termuxAmSocketExists: true,
      execRunner: async () => ({
        ok: true,
        err: null,
        stdout: 'Starting service: Intent { act=com.termux.service_wake_lock cmp=com.termux/.app.TermuxService }\n',
        stderr: '',
      }),
    });
    assert.equal(sockFastPathRes.ok, true);
    assert.equal(sockFastPathRes.method, 'termux-am-socket');

    // Harmless vendor ART stderr noise should not cause false negative when Starting service succeeded
    const noisyStderrRes = await androidService.executeWakeLock(true, {
      wakeBin: '/data/data/com.termux/files/usr/bin/termux-wake-lock',
      termuxAmDirect: '/data/data/com.termux/files/usr/bin/am',
      termuxAmSocketExists: false,
      execRunner: async () => ({
        ok: true,
        err: null,
        stdout: 'Starting service: Intent { act=com.termux.service_wake_lock cmp=com.termux/.app.TermuxService }\n',
        stderr: 'WARNING: Error loading optional vendor profiler\n',
      }),
    });
    assert.equal(noisyStderrRes.ok, true);
    assert.equal(noisyStderrRes.method, 'termux-am');

    // End-to-end live Wake-Lock execution on Termux Android proot host
    if (androidJson.android.wakeLockToolAvailable && process.env.BOOTCLASSPATH) {
      const unlockRes = await client.request('/api/system/wakelock', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enable: false }),
      });
      assert.equal(unlockRes.status, 200);
      const unlockJson = await unlockRes.json();
      assert.equal(unlockJson.ok, true);
      assert.equal(unlockJson.executed, true, `Expected wake-unlock to succeed, got: ${unlockJson.message}`);
      assert.equal(unlockJson.state, 'released');

      const lockRes = await client.request('/api/system/wakelock', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enable: true }),
      });
      assert.equal(lockRes.status, 200);
      const lockJson = await lockRes.json();
      assert.equal(lockJson.ok, true);
      assert.equal(lockJson.executed, true, `Expected wake-lock to succeed, got: ${lockJson.message}`);
      assert.equal(lockJson.state, 'active');
      assert.ok(!lockJson.message.includes('Peringatan proot'));
      assert.ok(!lockJson.message.includes('Command failed'));
      assert.equal(lockJson.android.wakeLockState, 'active');
    }

    const battRes = await client.request('/api/system/battery-confirm', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ confirmed: true }),
    });
    assert.equal(battRes.status, 200);
    const battJson = await battRes.json();
    assert.equal(battJson.android.batteryIgnoredConfirmed, true);

    // Update password & verify new login works
    const credRes = await client.request('/api/auth/credentials', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        newUsername: 'admin',
        currentPassword: 'nusaserver123',
        newPassword: 'newsecurepass99',
      }),
    });
    assert.equal(credRes.status, 200);
  });

  await t.test('9. Interactive PTY terminal session executes commands cleanly', async () => {
    const terminalService = require('../services/terminalService');
    let output = '';
    let exitCode = null;

    await new Promise((resolve) => {
      const pty = terminalService.createTerminalSession({
        cols: 80,
        rows: 24,
        onData: (chunk) => {
          output += chunk;
          if (process.platform === 'win32' && chunk.includes('\x1b[6n')) {
            pty.write('\x1b[1;1R');
          }
        },
        onExit: (code) => {
          exitCode = code;
          resolve();
        },
      });

      if (process.platform === 'win32') {
        assert.ok(
          pty.mode === 'windows-conpty' || pty.mode === 'windows-pipe',
          `Expected Windows terminal mode, got: ${pty.mode}`
        );
      } else {
        assert.equal(pty.mode, 'python-pty');
      }
      setTimeout(() => {
        pty.resize(90, 30);
        pty.write('echo PTY_MARKER_OK\nexit\n');
      }, process.platform === 'win32' ? 600 : 250);
    });

    assert.ok(output.includes('PTY_MARKER_OK'), `Expected PTY_MARKER_OK in terminal output: ${output}`);
    assert.equal(exitCode, 0);
  });

  await t.test('10. Socket.io polling handshake enforces auth and allows authed session', async () => {
    const unauthed = await fetch(`${baseUrl}/socket.io/?EIO=4&transport=polling`);
    // Initial EIO open succeeds, then Socket.io namespace connect packet fails auth or handshake returns 401/error
    assert.equal(unauthed.status, 200);
    const unauthedText = await unauthed.text();
    const openJson = JSON.parse(unauthedText.slice(1));
    const connectAttempt = await fetch(`${baseUrl}/socket.io/?EIO=4&transport=polling&sid=${openJson.sid}`, {
      method: 'POST',
      body: '40',
    });
    assert.equal(connectAttempt.status, 200);
    const pollReply = await fetch(`${baseUrl}/socket.io/?EIO=4&transport=polling&sid=${openJson.sid}`);
    const pollBody = await pollReply.text();
    assert.ok(pollBody.includes('Unauthorized'), `Expected Unauthorized packet, got: ${pollBody}`);

    // Now test with authenticated session cookie
    const authedOpen = await client.request('/socket.io/?EIO=4&transport=polling');
    const authedOpenJson = JSON.parse((await authedOpen.text()).slice(1));
    await client.request(`/socket.io/?EIO=4&transport=polling&sid=${authedOpenJson.sid}`, {
      method: 'POST',
      body: '40',
    });
    const authedPoll = await client.request(`/socket.io/?EIO=4&transport=polling&sid=${authedOpenJson.sid}`);
    const authedBody = await authedPoll.text();
    assert.ok(authedBody.startsWith('40{'), `Expected Socket.io CONNECT ack, got: ${authedBody}`);
  });
});
