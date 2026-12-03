const os = require('os');
const fs = require('fs');
const path = require('path');
const { spawn, execFile } = require('child_process');
const si = require('systeminformation');
const { ROOT_DIR } = require('../config/env');
const { IS_WINDOWS, detectProotEnvironment, getHostPlatformInfo } = require('../config/platform');
const { getDb } = require('../config/database');
const pm2Service = require('./pm2Service');

const HISTORY_LIMIT = 30;
const TOP_BINARY_CANDIDATES = ['/system/bin/top', '/data/data/com.termux/files/usr/bin/top'];
const TOP_FRAME_FLUSH_MS = 80;
const TOP_ONESHOT_CACHE_MS = 1200;
const TOP_STREAM_RESTART_MS = 2000;

const metricsHistory = [];
let staticSystemInfo = null;
let monitorTimer = null;
let monitorRunning = false;
let monitorIntervalMs = 2000;
let monitorTickInFlight = false;
let prevCpuTimes = null;
let metricsListener = null;

function setMetricsListener(fn) {
  metricsListener = typeof fn === 'function' ? fn : null;
}

let cachedTopBinary;
let topStreamChild = null;
let topStreamRestartTimer = null;
let topStreamFlushTimer = null;
let latestTopReading = null;
let inflightTopRead = null;
let firstFrameWaiters = [];

function buildAndroidCleanEnv() {
  return {
    PATH: '/system/bin:/data/data/com.termux/files/usr/bin:/usr/bin:/bin',
  };
}

function resolveCpuTopBinary() {
  if (IS_WINDOWS) {
    cachedTopBinary = null;
    return cachedTopBinary;
  }
  if (cachedTopBinary !== undefined) return cachedTopBinary;
  for (const candidate of TOP_BINARY_CANDIDATES) {
    try {
      fs.accessSync(candidate, fs.constants.X_OK);
      cachedTopBinary = candidate;
      return cachedTopBinary;
    } catch (_) {
      // try next candidate
    }
  }
  cachedTopBinary = null;
  return cachedTopBinary;
}

function parseTopCpuLines(lines, cores, excludePid = null, binaryPath = null) {
  const safeCores = Math.max(1, Number(cores) || 1);
  const processes = [];
  let rawSum = 0;

  for (const rawLine of lines || []) {
    const line = String(rawLine || '').trim();
    if (!line) continue;
    const match = line.match(/^(\d+)\s+(\d+(?:\.\d+)?)\s*(.*)$/);
    if (!match) continue;
    const pid = Number(match[1]);
    const cpuRaw = Number(match[2]);
    const comm = (match[3] || '').trim();
    if (!Number.isFinite(pid) || !Number.isFinite(cpuRaw)) continue;
    if (excludePid && pid === excludePid) continue;

    rawSum += cpuRaw;
    processes.push({
      pid,
      cpu: Math.round(cpuRaw * 10) / 10,
      comm,
    });
  }

  if (processes.length === 0) {
    return null;
  }

  processes.sort((a, b) => b.cpu - a.cpu);
  const topProcess = processes[0] && processes[0].cpu > 0 ? processes[0] : null;
  const roundedRaw = Math.round(rawSum * 10) / 10;
  const percent = Math.max(0, Math.min(100, Math.round((rawSum / safeCores) * 10) / 10));

  return {
    percent,
    rawPercent: roundedRaw,
    maxRawPercent: safeCores * 100,
    processCount: processes.length,
    activeProcesses: processes.filter((p) => p.cpu > 0).length,
    topProcess,
    source: 'binary',
    binary: binaryPath || resolveCpuTopBinary(),
    timestamp: Date.now(),
  };
}

function notifyFirstFrameWaiters(reading) {
  if (firstFrameWaiters.length === 0) return;
  const waiters = firstFrameWaiters;
  firstFrameWaiters = [];
  for (const resolve of waiters) {
    resolve(reading);
  }
}

function stopTopStream() {
  if (topStreamRestartTimer) {
    clearTimeout(topStreamRestartTimer);
    topStreamRestartTimer = null;
  }
  if (topStreamFlushTimer) {
    clearTimeout(topStreamFlushTimer);
    topStreamFlushTimer = null;
  }
  if (topStreamChild) {
    const child = topStreamChild;
    topStreamChild = null;
    try {
      child.kill('SIGTERM');
    } catch (_) {
      // ignore
    }
  }
  notifyFirstFrameWaiters(latestTopReading);
}

function startTopStream(intervalMs = 2000, coresHint = null) {
  const topBin = resolveCpuTopBinary();
  if (!topBin) return null;

  stopTopStream();

  const delaySec = Math.max(1, Math.round(intervalMs / 1000));
  const cores = Math.max(1, Number(coresHint) || staticSystemInfo?.cpuCores || os.cpus()?.length || 1);

  let child;
  try {
    child = spawn(topBin, ['-b', '-d', String(delaySec), '-q', '-s', '2', '-o', 'PID,%CPU,COMM'], {
      env: buildAndroidCleanEnv(),
      stdio: ['ignore', 'pipe', 'ignore'],
    });
  } catch (_) {
    return null;
  }

  topStreamChild = child;
  let lineBuffer = '';
  let frameLines = [];

  const flushFrame = () => {
    if (topStreamFlushTimer) {
      clearTimeout(topStreamFlushTimer);
      topStreamFlushTimer = null;
    }
    if (frameLines.length === 0) return;
    const currentCores = staticSystemInfo?.cpuCores || cores;
    const parsed = parseTopCpuLines(frameLines, currentCores, child.pid, topBin);
    frameLines = [];
    if (parsed) {
      latestTopReading = parsed;
      notifyFirstFrameWaiters(parsed);
    }
  };

  child.stdout.on('data', (chunk) => {
    lineBuffer += chunk.toString('utf8');
    const lines = lineBuffer.split(/\r?\n/);
    lineBuffer = lines.pop() || '';

    let addedDataLine = false;
    for (const line of lines) {
      if (!line.trim()) {
        if (frameLines.length > 0) {
          flushFrame();
        }
      } else {
        frameLines.push(line);
        addedDataLine = true;
      }
    }

    if (addedDataLine) {
      if (topStreamFlushTimer) clearTimeout(topStreamFlushTimer);
      topStreamFlushTimer = setTimeout(flushFrame, TOP_FRAME_FLUSH_MS);
      if (typeof topStreamFlushTimer.unref === 'function') {
        topStreamFlushTimer.unref();
      }
    }
  });

  const handleExit = () => {
    if (lineBuffer.trim()) {
      frameLines.push(lineBuffer);
      lineBuffer = '';
    }
    flushFrame();
    if (topStreamChild === child) {
      topStreamChild = null;
      notifyFirstFrameWaiters(latestTopReading);
      if (monitorRunning) {
        topStreamRestartTimer = setTimeout(() => {
          topStreamRestartTimer = null;
          if (monitorRunning) {
            startTopStream(monitorIntervalMs, staticSystemInfo?.cpuCores || cores);
          }
        }, TOP_STREAM_RESTART_MS);
        if (typeof topStreamRestartTimer.unref === 'function') {
          topStreamRestartTimer.unref();
        }
      }
    }
  };

  child.on('error', handleExit);
  child.on('close', handleExit);

  return child;
}

function readCpuPercentOnce(cores, topBin = resolveCpuTopBinary()) {
  if (!topBin) return Promise.resolve(null);
  if (inflightTopRead) return inflightTopRead;

  inflightTopRead = new Promise((resolve) => {
    let childPid = null;
    try {
      const child = execFile(
        topBin,
        ['-b', '-n', '1', '-d', '0.4', '-q', '-s', '2', '-o', 'PID,%CPU,COMM'],
        {
          env: buildAndroidCleanEnv(),
          timeout: 3000,
          maxBuffer: 512 * 1024,
        },
        (err, stdout) => {
          if (err && !stdout) {
            return resolve(null);
          }
          const blocks = String(stdout || '')
            .trim()
            .split(/\r?\n\s*\r?\n+/);
          const lastBlock = blocks[blocks.length - 1] || '';
          const parsed = parseTopCpuLines(lastBlock.split(/\r?\n/), cores, childPid, topBin);
          if (parsed) {
            latestTopReading = parsed;
          }
          return resolve(parsed);
        }
      );
      childPid = child.pid || null;
    } catch (_) {
      resolve(null);
    }
  }).finally(() => {
    inflightTopRead = null;
  });

  return inflightTopRead;
}

function waitForStreamFirstFrame(timeoutMs = 1500) {
  return new Promise((resolve) => {
    let settled = false;
    const onResult = (reading) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(reading);
    };
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      firstFrameWaiters = firstFrameWaiters.filter((fn) => fn !== onResult);
      resolve(latestTopReading);
    }, timeoutMs);
    if (typeof timer.unref === 'function') {
      timer.unref();
    }
    firstFrameWaiters.push(onResult);
  });
}

async function getCpuFromBinary(cores) {
  const topBin = resolveCpuTopBinary();
  if (!topBin) return null;

  const now = Date.now();
  const streamFreshWindowMs = Math.max(6000, monitorIntervalMs * 3);

  if (topStreamChild) {
    if (latestTopReading && now - latestTopReading.timestamp <= streamFreshWindowMs) {
      return latestTopReading;
    }
    const waited = await waitForStreamFirstFrame(1500);
    if (waited && Date.now() - waited.timestamp <= streamFreshWindowMs) {
      return waited;
    }
  }

  if (latestTopReading && now - latestTopReading.timestamp <= TOP_ONESHOT_CACHE_MS) {
    return latestTopReading;
  }

  return readCpuPercentOnce(cores, topBin);
}

function readCpuTimesFallback() {
  try {
    const cpus = os.cpus();
    if (cpus && cpus.length > 0) {
      let idle = 0;
      let total = 0;
      for (const cpu of cpus) {
        idle += cpu.times.idle;
        total += cpu.times.user + cpu.times.nice + cpu.times.sys + cpu.times.irq + cpu.times.idle;
      }
      return { idle, total };
    }
  } catch (_) {
    // ignore
  }
  try {
    const stat = fs.readFileSync('/proc/stat', 'utf8').split('\n')[0];
    const parts = stat.trim().split(/\s+/).slice(1).map(Number);
    const idle = (parts[3] || 0) + (parts[4] || 0);
    const total = parts.reduce((acc, n) => acc + (Number.isFinite(n) ? n : 0), 0);
    return { idle, total };
  } catch (_) {
    return null;
  }
}

function getCpuDeltaPercent() {
  const current = readCpuTimesFallback();
  if (!current) return 0;
  if (!prevCpuTimes) {
    prevCpuTimes = current;
    if (IS_WINDOWS) return 0;
    const load1m = os.loadavg()[0] || 0;
    const cores = Math.max(1, os.cpus()?.length || 1);
    return Math.min(100, Math.round((load1m / cores) * 1000) / 10);
  }
  const idleDiff = current.idle - prevCpuTimes.idle;
  const totalDiff = current.total - prevCpuTimes.total;
  prevCpuTimes = current;
  if (totalDiff <= 0) return 0;
  const usage = ((totalDiff - idleDiff) / totalDiff) * 100;
  return Math.max(0, Math.min(100, Math.round(usage * 10) / 10));
}

async function getWindowsCpuDeltaPercent() {
  if (!prevCpuTimes) {
    prevCpuTimes = readCpuTimesFallback();
    await new Promise((resolve) => setTimeout(resolve, 60));
  }
  return getCpuDeltaPercent();
}

function readFastDiskUsage(targetPath = ROOT_DIR) {
  if (typeof fs.statfsSync !== 'function') return null;
  try {
    const stat = fs.statfsSync(targetPath);
    const blockSize = Number(stat.bsize || stat.frsize || 0);
    const total = blockSize * Number(stat.blocks || 0);
    if (!Number.isFinite(total) || total <= 0) return null;
    const available = blockSize * Number(stat.bavail ?? stat.bfree ?? 0);
    const free = blockSize * Number(stat.bfree ?? stat.bavail ?? 0);
    const used = Math.max(0, total - free);
    const percent = Math.max(0, Math.min(100, Math.round((used / total) * 1000) / 10));
    const mount = IS_WINDOWS ? path.parse(path.resolve(targetPath)).root || 'C:\\' : '/';
    return {
      total,
      used,
      available: Math.max(0, available),
      percent,
      mount,
    };
  } catch (_) {
    return null;
  }
}

function getLocalIpAddresses() {
  const interfaces = os.networkInterfaces();
  const addresses = [];
  for (const [ifaceName, items] of Object.entries(interfaces || {})) {
    for (const item of items || []) {
      if (item.family === 'IPv4' && !item.internal) {
        addresses.push({ interface: ifaceName, address: item.address });
      }
    }
  }
  return addresses;
}

async function getStaticSystemInfo() {
  if (staticSystemInfo) return staticSystemInfo;
  const hostInfo = getHostPlatformInfo();

  if (IS_WINDOWS) {
    const cpus = os.cpus() || [];
    const osVersion = typeof os.version === 'function' ? os.version() : `${os.type()} ${os.release()}`;
    staticSystemInfo = {
      hostname: os.hostname(),
      distro: `${osVersion} (${os.release()})`,
      arch: os.arch(),
      kernel: os.release(),
      nodeVersion: process.version,
      cpuModel: cpus[0]?.model?.trim() || 'Windows Processor',
      cpuCores: cpus.length || 1,
      isProot: false,
      isWindows: true,
      platform: process.platform,
      osLabel: hostInfo.osLabel,
      localIps: getLocalIpAddresses(),
    };
    return staticSystemInfo;
  }

  let osInfo = {};
  let cpuInfo = {};
  try {
    [osInfo, cpuInfo] = await Promise.all([si.osInfo(), si.cpu()]);
  } catch (_) {
    // fallback below
  }

  const isProot = detectProotEnvironment();

  staticSystemInfo = {
    hostname: osInfo.hostname || os.hostname(),
    distro: osInfo.distro ? `${osInfo.distro} ${osInfo.release || ''}`.trim() : `${os.type()} ${os.release()}`,
    arch: osInfo.arch || os.arch(),
    kernel: osInfo.kernel || os.release(),
    nodeVersion: process.version,
    cpuModel: cpuInfo.manufacturer || cpuInfo.brand || os.cpus()?.[0]?.model || 'ARM64 Processor',
    cpuCores: cpuInfo.cores || os.cpus()?.length || 1,
    isProot,
    isWindows: false,
    platform: process.platform,
    osLabel: hostInfo.osLabel,
    localIps: getLocalIpAddresses(),
  };
  return staticSystemInfo;
}

function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const exp = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  const val = bytes / 1024 ** exp;
  return `${val.toFixed(exp >= 2 ? 2 : 0)} ${units[exp]}`;
}

function formatUptime(seconds) {
  const total = Math.max(0, Math.floor(seconds || 0));
  const days = Math.floor(total / 86400);
  const hours = Math.floor((total % 86400) / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  if (days > 0) return `${days}h ${hours}j ${mins}m`;
  if (hours > 0) return `${hours}j ${mins}m ${secs}d`;
  if (mins > 0) return `${mins}m ${secs}d`;
  return `${secs}d`;
}

async function collectMetricsSnapshot() {
  const staticInfo = await getStaticSystemInfo();
  const topBin = resolveCpuTopBinary();

  let cpuPercent = 0;
  let cpuTelemetry = {
    source: 'proc',
    binary: null,
    rawPercent: null,
    maxRawPercent: Math.max(1, staticInfo.cpuCores) * 100,
    processCount: null,
    activeProcesses: null,
    topProcess: null,
  };
  let memTotal = os.totalmem();
  let memFree = os.freemem();
  let memUsed = memTotal - memFree;
  let storage = {
    total: 0,
    used: 0,
    available: 0,
    percent: 0,
    mount: IS_WINDOWS ? path.parse(ROOT_DIR).root || 'C:\\' : '/',
  };

  if (IS_WINDOWS) {
    try {
      cpuPercent = await getWindowsCpuDeltaPercent();
      cpuTelemetry.source = 'windows-os';
      const fastDisk = readFastDiskUsage(ROOT_DIR);
      if (fastDisk) {
        storage = fastDisk;
      } else {
        const fsData = await si.fsSize().catch(() => []);
        if (Array.isArray(fsData) && fsData.length > 0) {
          const driveRoot = (path.parse(ROOT_DIR).root || 'C:\\').replace(/\\+$/, '').toLowerCase();
          const rootFs =
            fsData.find((item) => String(item.mount || '').replace(/\\+$/, '').toLowerCase() === driveRoot) ||
            fsData.find((item) => item.size > 0) ||
            fsData[0];
          if (rootFs && rootFs.size > 0) {
            storage = {
              total: rootFs.size,
              used: rootFs.used,
              available: rootFs.available || Math.max(0, rootFs.size - rootFs.used),
              percent: Math.round((rootFs.use || (rootFs.used / rootFs.size) * 100) * 10) / 10,
              mount: rootFs.mount || storage.mount,
            };
          }
        }
      }
    } catch (_) {
      cpuPercent = getCpuDeltaPercent();
    }
  } else {
    try {
      const [binaryCpu, loadData, memData, fsData] = await Promise.all([
        topBin ? getCpuFromBinary(staticInfo.cpuCores).catch(() => null) : Promise.resolve(null),
        topBin ? Promise.resolve(null) : si.currentLoad().catch(() => null),
        si.mem().catch(() => null),
        si.fsSize().catch(() => []),
      ]);

      if (binaryCpu && Number.isFinite(binaryCpu.percent)) {
        cpuPercent = binaryCpu.percent;
        cpuTelemetry = {
          source: 'binary',
          binary: binaryCpu.binary || topBin,
          rawPercent: binaryCpu.rawPercent,
          maxRawPercent: binaryCpu.maxRawPercent,
          processCount: binaryCpu.processCount,
          activeProcesses: binaryCpu.activeProcesses,
          topProcess: binaryCpu.topProcess,
        };
      } else {
        const fallbackLoad = loadData || (topBin ? await si.currentLoad().catch(() => null) : null);
        const deltaCpu = getCpuDeltaPercent();
        if (fallbackLoad && Number.isFinite(fallbackLoad.currentLoad) && fallbackLoad.currentLoad > 0) {
          cpuPercent = Math.round(fallbackLoad.currentLoad * 10) / 10;
        } else {
          cpuPercent = deltaCpu;
        }
      }

      if (memData && memData.total > 0) {
        memTotal = memData.total;
        const meaningfulUsed = memData.active > 0 ? memData.active : memData.total - (memData.available || memData.free);
        memUsed = Math.max(0, Math.min(memTotal, meaningfulUsed));
        memFree = Math.max(0, memTotal - memUsed);
      }

      if (Array.isArray(fsData) && fsData.length > 0) {
        const rootFs =
          fsData.find((item) => item.mount === '/') ||
          fsData.find((item) => item.rw && item.size > 0) ||
          fsData[0];
        if (rootFs && rootFs.size > 0) {
          storage = {
            total: rootFs.size,
            used: rootFs.used,
            available: rootFs.available || Math.max(0, rootFs.size - rootFs.used),
            percent: Math.round((rootFs.use || (rootFs.used / rootFs.size) * 100) * 10) / 10,
            mount: rootFs.mount || '/',
          };
        }
      }
    } catch (_) {
      cpuPercent = getCpuDeltaPercent();
    }
  }

  const ramPercent = memTotal > 0 ? Math.round((memUsed / memTotal) * 1000) / 10 : 0;

  let instancesTotal = 0;
  let instancesRunning = 0;
  let managedProcesses = [];

  try {
    const db = getDb();
    const dbInstances = db.prepare('SELECT name, status FROM instances').all();
    instancesTotal = dbInstances.length;
    managedProcesses = await pm2Service.listManagedProcesses().catch(() => []);
    const runningSet = new Set(
      managedProcesses.filter((p) => p.status === 'online').map((p) => p.instanceName)
    );
    instancesRunning = dbInstances.filter((inst) => runningSet.has(inst.name)).length;
  } catch (_) {
    // ignore if DB not ready
  }

  const snapshot = {
    timestamp: new Date().toISOString(),
    label: new Date().toLocaleTimeString('id-ID', { hour12: false }),
    cpu: {
      percent: cpuPercent,
      cores: staticInfo.cpuCores,
      model: staticInfo.cpuModel,
      loadAvg: os.loadavg().map((v) => Math.round(v * 100) / 100),
      source: cpuTelemetry.source,
      binary: cpuTelemetry.binary,
      rawPercent: cpuTelemetry.rawPercent,
      maxRawPercent: cpuTelemetry.maxRawPercent,
      processCount: cpuTelemetry.processCount,
      activeProcesses: cpuTelemetry.activeProcesses,
      topProcess: cpuTelemetry.topProcess,
    },
    ram: {
      total: memTotal,
      used: memUsed,
      free: memFree,
      percent: ramPercent,
      totalText: formatBytes(memTotal),
      usedText: formatBytes(memUsed),
      freeText: formatBytes(memFree),
    },
    storage: {
      ...storage,
      totalText: formatBytes(storage.total),
      usedText: formatBytes(storage.used),
      availableText: formatBytes(storage.available),
    },
    uptime: {
      systemSeconds: Math.floor(os.uptime()),
      systemText: formatUptime(os.uptime()),
      panelSeconds: Math.floor(process.uptime()),
      panelText: formatUptime(process.uptime()),
    },
    instances: {
      total: instancesTotal,
      running: instancesRunning,
      stopped: Math.max(0, instancesTotal - instancesRunning),
      processes: managedProcesses,
    },
    environment: staticInfo,
  };

  metricsHistory.push({
    label: snapshot.label,
    cpu: snapshot.cpu.percent,
    ram: snapshot.ram.percent,
  });
  if (metricsHistory.length > HISTORY_LIMIT) {
    metricsHistory.shift();
  }

  return snapshot;
}

function getMetricsHistory() {
  return [...metricsHistory];
}

function startSystemMonitor(io, intervalMs = 2000) {
  if (monitorTimer) {
    clearInterval(monitorTimer);
  }

  monitorRunning = true;
  monitorIntervalMs = Math.max(500, Number(intervalMs) || 2000);
  startTopStream(monitorIntervalMs);

  // Prime first reading immediately
  collectMetricsSnapshot().catch(() => {});

  monitorTimer = setInterval(async () => {
    if (monitorTickInFlight) return;
    monitorTickInFlight = true;
    try {
      const snapshot = await collectMetricsSnapshot();
      io.emit('system:metrics', snapshot);
      if (metricsListener) {
        try {
          metricsListener(snapshot);
        } catch (_) {
          // ignore listener errors
        }
      }
    } catch (_) {
      // Keep monitor loop resilient
    } finally {
      monitorTickInFlight = false;
    }
  }, monitorIntervalMs);

  return monitorTimer;
}

function stopSystemMonitor() {
  monitorRunning = false;
  if (monitorTimer) {
    clearInterval(monitorTimer);
    monitorTimer = null;
  }
  stopTopStream();
}

module.exports = {
  collectMetricsSnapshot,
  getMetricsHistory,
  getStaticSystemInfo,
  startSystemMonitor,
  stopSystemMonitor,
  setMetricsListener,
  resolveCpuTopBinary,
  parseTopCpuLines,
  readCpuPercentOnce,
  formatBytes,
  formatUptime,
};
