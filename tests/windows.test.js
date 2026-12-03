const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

const { ROOT_DIR, DATA_DIR } = require('../config/env');
const platform = require('../config/platform');
const { initDatabase, closeDatabase } = require('../config/database');
const systemMonitorService = require('../services/systemMonitorService');
const androidService = require('../services/androidService');
const pm2Service = require('../services/pm2Service');
const terminalService = require('../services/terminalService');
const tunnelService = require('../services/tunnelService');
const instanceService = require('../services/instanceService');
const { execShellCommand } = require('../services/telegram/nusaBotCommands');

test('Cross-Platform Windows Compatibility & Termux/Debian PRoot Preservation Suite', async (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nusaserver-win-test-'));
  const dbPath = path.join(tmpDir, 'win-test.db');
  initDatabase(dbPath);

  t.after(() => {
    androidService.stopWindowsWakeLock();
    systemMonitorService.stopSystemMonitor();
    tunnelService.stopAllTunnels();
    pm2Service.disconnectPm2();
    closeDatabase();
    fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });

  await t.test('1. setup.sh preserves all Termux & Debian proot-distro commands with LF line endings', () => {
    const setupShPath = path.join(ROOT_DIR, 'setup.sh');
    const raw = fs.readFileSync(setupShPath, 'utf8');
    assert.ok(!raw.includes('\r\n'), 'setup.sh must use Unix LF line endings for Termux/Debian');

    const requiredCommands = [
      'termux-wake-lock',
      'pkg update -y && pkg upgrade -y',
      'pkg install -y proot-distro curl git',
      'proot-distro list',
      'proot-distro install debian',
      'proot-distro login debian --shared-tmp',
      'apt-get update -y',
      'apt-get install -y --no-install-recommends',
      '/usr/local/bin/cloudflared',
      'chmod +x /usr/local/bin/cloudflared',
      'cloudflared-windows-amd64.exe',
    ];
    for (const snippet of requiredCommands) {
      assert.ok(raw.includes(snippet), `setup.sh missing required snippet: ${snippet}`);
    }
  });

  await t.test('2. Windows native setup & start scripts exist and are properly configured', () => {
    const setupPs1 = fs.readFileSync(path.join(ROOT_DIR, 'setup.ps1'), 'utf8');
    const setupBat = fs.readFileSync(path.join(ROOT_DIR, 'setup.bat'), 'utf8');
    const startBat = fs.readFileSync(path.join(ROOT_DIR, 'start.bat'), 'utf8');

    assert.ok(setupPs1.includes('-WithCloudflared') || setupPs1.includes('$WithCloudflared'));
    assert.ok(setupPs1.includes('cloudflared-windows-amd64.exe'));
    assert.ok(setupPs1.includes('npm install'));
    assert.ok(setupBat.includes('setup.ps1'));
    assert.ok(startBat.includes('npm start'));
  });

  await t.test('3. Platform helper detects host accurately and enforces sandbox paths', () => {
    const info = platform.getHostPlatformInfo();
    assert.equal(info.platform, process.platform);
    assert.equal(info.isWindows, process.platform === 'win32');
    assert.ok(info.osLabel.length > 0);

    const parent = path.resolve(tmpDir, 'sandbox-root');
    const child = path.join(parent, 'nested', 'file.txt');
    const outside = path.resolve(tmpDir, 'sandbox-root-evil', 'secret.txt');
    assert.equal(platform.isPathInside(parent, parent), true);
    assert.equal(platform.isPathInside(parent, child), true);
    assert.equal(platform.isPathInside(parent, outside), false);

    if (platform.IS_WINDOWS) {
      assert.equal(platform.isPathInside(parent.toUpperCase(), child.toLowerCase()), true);
      assert.ok(platform.resolvePowerShellBinary(), 'PowerShell should resolve on Windows');
      assert.ok(platform.resolveCmdBinary(), 'cmd.exe should resolve on Windows');
    }
  });

  await t.test('4. PM2 runtime resolver supports Node, Python, Bash, PowerShell, CMD & Static', () => {
    const instDir = path.join(tmpDir, 'inst');
    const nodeCmd = pm2Service.resolveRuntimeCommand('node', 'index.js', instDir);
    assert.equal(nodeCmd.interpreter, process.execPath);

    const pyCmd = pm2Service.resolveRuntimeCommand('python', 'app.py', instDir);
    assert.ok(pyCmd.interpreter.length > 0);
    if (!platform.IS_WINDOWS) {
      assert.equal(pyCmd.interpreter, 'python3');
    }

    const bashCmd = pm2Service.resolveRuntimeCommand('bash', 'start.sh', instDir);
    assert.ok(bashCmd.interpreter.length > 0);
    if (!platform.IS_WINDOWS) {
      assert.equal(bashCmd.interpreter, 'bash');
    }

    const psCmd = pm2Service.resolveRuntimeCommand('powershell', 'start.ps1', instDir);
    assert.equal(psCmd.interpreter, process.execPath);
    assert.ok(psCmd.script.endsWith('shellRunner.js'));
    assert.deepEqual(psCmd.args, ['powershell', 'start.ps1']);

    const cmdRun = pm2Service.resolveRuntimeCommand('cmd', 'start.bat', instDir);
    if (platform.IS_WINDOWS) {
      assert.equal(cmdRun.interpreter, process.execPath);
      assert.ok(cmdRun.script.endsWith('shellRunner.js'));
      assert.deepEqual(cmdRun.args, ['cmd', 'start.bat']);
    } else {
      assert.equal(cmdRun.interpreter, 'bash');
    }

    const staticCmd = pm2Service.resolveRuntimeCommand('static', 'index.html', instDir);
    assert.ok(staticCmd.script.endsWith('staticRunner.js'));
  });

  await t.test('5. Android/Termux commands preserved AND Windows Keep-Awake works live', async () => {
    const st = androidService.getAndroidEnvironmentStatus();
    assert.ok(st.bootScript.includes('termux-wake-lock'));
    assert.ok(st.bootScript.includes('proot-distro login debian'));
    assert.equal(st.termuxCommands.acquireWakeLock, 'termux-wake-lock');
    assert.equal(st.termuxCommands.releaseWakeLock, 'termux-wake-unlock');
    assert.equal(st.termuxCommands.installTermuxApi, 'pkg install termux-api');
    assert.ok(st.termuxCommands.startInProot.includes('proot-distro login debian'));

    assert.ok(st.windowsBootScript.includes('Register-ScheduledTask'));
    assert.ok(st.windowsCommands.setup.includes('setup.ps1'));
    assert.ok(st.windowsCommands.disableSleepAc.includes('powercfg'));

    if (platform.IS_WINDOWS) {
      const onRes = await androidService.toggleWakeLock(true);
      assert.equal(onRes.executed, true, `Expected Windows Keep-Awake enable to succeed: ${onRes.message}`);
      assert.equal(onRes.state, 'active');
      assert.equal(onRes.method, 'windows-execution-state');

      const offRes = await androidService.toggleWakeLock(false);
      assert.equal(offRes.executed, true);
      assert.equal(offRes.state, 'released');
    }
  });

  await t.test('6. System telemetry collects fast accurate metrics on host OS', async () => {
    const start = Date.now();
    const snap = await systemMonitorService.collectMetricsSnapshot();
    const elapsedMs = Date.now() - start;

    assert.ok(snap.ram.total > 0);
    assert.ok(snap.storage.total > 0, 'Expected disk storage total > 0');
    assert.ok(snap.cpu.cores >= 1);
    assert.ok(snap.cpu.percent >= 0 && snap.cpu.percent <= 100);
    assert.equal(snap.environment.isWindows, platform.IS_WINDOWS);

    if (platform.IS_WINDOWS) {
      assert.ok(elapsedMs < 3000, `Expected fast Windows telemetry (<3s), took ${elapsedMs}ms`);
      assert.equal(snap.environment.osLabel, 'Windows Host');
    }
  });

  await t.test('7. Telegram /exec shell helper executes cleanly cross-platform', async () => {
    const res = await execShellCommand('echo NUSA_CROSS_PLATFORM_EXEC_OK');
    assert.equal(res.code, 0);
    assert.ok(
      res.stdout.includes('NUSA_CROSS_PLATFORM_EXEC_OK'),
      `Expected marker in stdout, got: ${res.stdout} | stderr: ${res.stderr}`
    );
  });

  await t.test('8. Tunnel binary discovery supports Windows data/bin .exe lookup', () => {
    if (!platform.IS_WINDOWS) return;
    const binDir = path.join(DATA_DIR, 'bin');
    fs.mkdirSync(binDir, { recursive: true });
    const mockExe = path.join(binDir, 'nusa-mock-tunnel.exe');
    fs.writeFileSync(mockExe, 'mock', 'utf8');
    try {
      const found = tunnelService.findBinary('nusa-mock-tunnel');
      assert.equal(found?.toLowerCase(), mockExe.toLowerCase());
    } finally {
      fs.rmSync(mockExe, { force: true });
    }
  });

  await t.test('9. Windows terminal supports both ConPTY (PowerShell & CMD) and pipe fallback', async () => {
    if (!platform.IS_WINDOWS) return;

    const runSession = (opts, marker) =>
      new Promise((resolve, reject) => {
        let output = '';
        let resolvedMode = '';
        const timer = setTimeout(() => {
          session.kill();
          reject(new Error(`Timeout waiting for terminal (${resolvedMode}): ${output.slice(0, 200)}`));
        }, 10000);

        const session = terminalService.createTerminalSession({
          cols: 90,
          rows: 26,
          ...opts,
          onData: (chunk) => {
            output += chunk;
            if (chunk.includes('\x1b[6n')) {
              session.write('\x1b[1;1R');
            }
          },
          onExit: (code) => {
            clearTimeout(timer);
            resolve({ mode: resolvedMode, code, output });
          },
        });
        resolvedMode = session.mode;

        setTimeout(() => {
          session.resize(100, 30);
          session.write(`echo ${marker}\nexit\n`);
        }, 500);
      });

    // Test ConPTY with cmd (and PowerShell when Python is installed)
    const cmdRes = await runSession({ shell: 'cmd' }, 'WIN_CMD_CONPTY_OK');
    assert.equal(cmdRes.code, 0);
    assert.ok(cmdRes.output.includes('WIN_CMD_CONPTY_OK'));
    if (platform.resolvePythonBinary()) {
      assert.equal(cmdRes.mode, 'windows-conpty');
      const psRes = await runSession({ shell: 'powershell' }, 'WIN_PS_CONPTY_OK');
      assert.equal(psRes.mode, 'windows-conpty');
      assert.equal(psRes.code, 0);
      assert.ok(psRes.output.includes('WIN_PS_CONPTY_OK'));
    }

    // Test windows-pipe fallback (for machines without Python)
    const pipeRes = await runSession({ shell: 'cmd', forcePipe: true }, 'WIN_PIPE_FALLBACK_OK');
    assert.equal(pipeRes.mode, 'windows-pipe');
    assert.equal(pipeRes.code, 0);
    assert.ok(pipeRes.output.includes('WIN_PIPE_FALLBACK_OK'));
  });

  await t.test('10. Both bash-service and powershell-service starter templates are registered', () => {
    assert.ok(instanceService.STARTER_TEMPLATES['bash-service']);
    assert.equal(instanceService.STARTER_TEMPLATES['bash-service'].runtime, 'bash');
    assert.ok(instanceService.STARTER_TEMPLATES['powershell-service']);
    assert.equal(instanceService.STARTER_TEMPLATES['powershell-service'].runtime, 'powershell');
  });
});
