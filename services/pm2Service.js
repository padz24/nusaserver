const fs = require('fs');
const path = require('path');
const pm2 = require('pm2');
const { ROOT_DIR, INSTANCES_DIR } = require('../config/env');
const {
  IS_WINDOWS,
  resolvePythonBinary,
  resolveBashBinary,
} = require('../config/platform');

const PREFIX = 'nusa-';
let queue = Promise.resolve();
let connected = false;

function pm2Name(instanceName) {
  return `${PREFIX}${instanceName}`;
}

function extractInstanceName(procName) {
  if (!procName || !procName.startsWith(PREFIX)) return null;
  return procName.slice(PREFIX.length);
}

function withPm2(operation) {
  const run = async () => {
    if (!connected) {
      await new Promise((resolve, reject) => {
        pm2.connect((err) => {
          if (err) return reject(err);
          connected = true;
          return resolve();
        });
      });
    }
    try {
      return await operation();
    } catch (err) {
      connected = false;
      throw err;
    }
  };

  const result = queue.then(run, run);
  queue = result.catch(() => {});
  return result;
}

function ensureInstanceLogPaths(instanceName) {
  const logDir = path.join(INSTANCES_DIR, instanceName, '.nusaserver', 'logs');
  fs.mkdirSync(logDir, { recursive: true });
  return {
    outLog: path.join(logDir, 'out.log'),
    errLog: path.join(logDir, 'err.log'),
  };
}

function resolveRuntimeCommand(runtime, entryScript, instanceDir) {
  switch (runtime) {
    case 'node':
      return {
        script: entryScript || 'index.js',
        interpreter: process.execPath,
        interpreterArgs: null,
        args: [],
      };
    case 'python':
      return {
        script: entryScript || 'app.py',
        interpreter: IS_WINDOWS ? resolvePythonBinary() || 'python' : 'python3',
        interpreterArgs: null,
        args: [],
      };
    case 'bash':
      return {
        script: entryScript || 'start.sh',
        interpreter: IS_WINDOWS ? resolveBashBinary() || 'bash' : 'bash',
        interpreterArgs: null,
        args: [],
      };
    case 'powershell': {
      return {
        script: path.join(ROOT_DIR, 'services', 'shellRunner.js'),
        interpreter: process.execPath,
        interpreterArgs: null,
        args: ['powershell', entryScript || 'start.ps1'],
      };
    }
    case 'cmd': {
      if (IS_WINDOWS) {
        return {
          script: path.join(ROOT_DIR, 'services', 'shellRunner.js'),
          interpreter: process.execPath,
          interpreterArgs: null,
          args: ['cmd', entryScript || 'start.bat'],
        };
      }
      return {
        script: entryScript || 'start.sh',
        interpreter: 'bash',
        interpreterArgs: null,
        args: [],
      };
    }
    case 'static': {
      return {
        script: path.join(ROOT_DIR, 'services', 'staticRunner.js'),
        interpreter: process.execPath,
        interpreterArgs: null,
        args: [],
      };
    }
    default:
      return {
        script: path.join(instanceDir, entryScript || 'index.js'),
        interpreter: process.execPath,
        interpreterArgs: null,
        args: [],
      };
  }
}

function normalizeStatus(pm2Status) {
  if (pm2Status === 'online') return 'running';
  if (pm2Status === 'launching') return 'restarting';
  if (pm2Status === 'errored') return 'errored';
  return 'stopped';
}

function mapProcessDescription(proc) {
  const instanceName = extractInstanceName(proc.name);
  const env = proc.pm2_env || {};
  const monit = proc.monit || {};
  return {
    pmId: proc.pm_id,
    pm2Name: proc.name,
    instanceName,
    pid: proc.pid || 0,
    status: env.status || 'stopped',
    normalizedStatus: normalizeStatus(env.status),
    cpu: Number.isFinite(monit.cpu) ? monit.cpu : 0,
    memoryBytes: Number.isFinite(monit.memory) ? monit.memory : 0,
    memoryMb: Number.isFinite(monit.memory) ? Math.round((monit.memory / (1024 * 1024)) * 10) / 10 : 0,
    restarts: env.restart_time || 0,
    uptimeMs: env.pm_uptime && env.status === 'online' ? Math.max(0, Date.now() - env.pm_uptime) : 0,
    outLogPath: env.pm_out_log_path || '',
    errLogPath: env.pm_err_log_path || '',
  };
}

async function listManagedProcesses() {
  return withPm2(
    () =>
      new Promise((resolve, reject) => {
        pm2.list((err, list) => {
          if (err) return reject(err);
          const managed = (list || [])
            .filter((proc) => proc.name && proc.name.startsWith(PREFIX))
            .map(mapProcessDescription);
          return resolve(managed);
        });
      })
  );
}

async function describeInstance(instanceName) {
  const target = pm2Name(instanceName);
  return withPm2(
    () =>
      new Promise((resolve, reject) => {
        pm2.describe(target, (err, list) => {
          if (err) return reject(err);
          if (!list || list.length === 0) return resolve(null);
          return resolve(mapProcessDescription(list[0]));
        });
      })
  );
}

async function startInstance(instance, envMap = {}) {
  const instanceDir = path.join(INSTANCES_DIR, instance.name);
  const { outLog, errLog } = ensureInstanceLogPaths(instance.name);
  const targetName = pm2Name(instance.name);

  const resolved = resolveRuntimeCommand(instance.runtime, instance.entry_script, instanceDir);

  const customArgs = instance.args
    ? instance.args
        .split(/\s+/)
        .map((s) => s.trim())
        .filter(Boolean)
    : [];

  const mergedArgs = [...resolved.args, ...customArgs];

  const envPayload = {
    ...process.env,
    ...envMap,
    NUSASERVER_INSTANCE: instance.name,
  };
  if (instance.port) {
    envPayload.PORT = String(instance.port);
  }

  const startOptions = {
    name: targetName,
    script: resolved.script,
    interpreter: resolved.interpreter,
    args: mergedArgs,
    cwd: instanceDir,
    exec_mode: 'fork',
    instances: 1,
    autorestart: Boolean(instance.auto_restart),
    watch: false,
    output: outLog,
    error: errLog,
    merge_logs: true,
    windowsHide: true,
    env: envPayload,
  };

  if (resolved.interpreterArgs) {
    startOptions.interpreter_args = resolved.interpreterArgs;
  }

  if (instance.max_memory_mb && Number(instance.max_memory_mb) >= 32) {
    startOptions.max_memory_restart = `${Number(instance.max_memory_mb)}M`;
  }

  // Delete stale PM2 registration if already exists so updated script/env/port always applies cleanly
  const existing = await describeInstance(instance.name).catch(() => null);
  if (existing) {
    await deleteInstanceProcess(instance.name).catch(() => {});
  }

  return withPm2(
    () =>
      new Promise((resolve, reject) => {
        pm2.start(startOptions, (err) => {
          if (err) return reject(err);
          return resolve(true);
        });
      })
  );
}

async function stopInstance(instanceName) {
  const target = pm2Name(instanceName);
  const existing = await describeInstance(instanceName).catch(() => null);
  if (!existing) return false;

  return withPm2(
    () =>
      new Promise((resolve, reject) => {
        pm2.stop(target, (err) => {
          if (err) return reject(err);
          return resolve(true);
        });
      })
  );
}

async function restartInstance(instance, envMap = {}) {
  const existing = await describeInstance(instance.name).catch(() => null);
  if (!existing) {
    return startInstance(instance, envMap);
  }
  return startInstance(instance, envMap);
}

async function deleteInstanceProcess(instanceName) {
  const target = pm2Name(instanceName);
  const existing = await describeInstance(instanceName).catch(() => null);
  if (!existing) return false;

  return withPm2(
    () =>
      new Promise((resolve, reject) => {
        pm2.delete(target, (err) => {
          if (err) return reject(err);
          return resolve(true);
        });
      })
  );
}

function readInstanceLogs(instanceName, maxLines = 150) {
  const { outLog, errLog } = ensureInstanceLogPaths(instanceName);
  const readTail = (filePath, stream) => {
    if (!fs.existsSync(filePath)) return [];
    const text = fs.readFileSync(filePath, 'utf8');
    if (!text) return [];
    const lines = text.split(/\r?\n/).filter((l) => l.length > 0);
    return lines.slice(-maxLines).map((line) => ({ stream, line }));
  };

  return {
    out: readTail(outLog, 'stdout'),
    err: readTail(errLog, 'stderr'),
    outPath: outLog,
    errPath: errLog,
  };
}

function clearInstanceLogs(instanceName) {
  const { outLog, errLog } = ensureInstanceLogPaths(instanceName);
  if (fs.existsSync(outLog)) fs.writeFileSync(outLog, '', 'utf8');
  if (fs.existsSync(errLog)) fs.writeFileSync(errLog, '', 'utf8');
}

function disconnectPm2() {
  if (connected) {
    try {
      pm2.disconnect();
    } catch (_) {
      // ignore
    }
    connected = false;
  }
}

module.exports = {
  pm2Name,
  resolveRuntimeCommand,
  listManagedProcesses,
  describeInstance,
  startInstance,
  stopInstance,
  restartInstance,
  deleteInstanceProcess,
  readInstanceLogs,
  clearInstanceLogs,
  ensureInstanceLogPaths,
  disconnectPm2,
};
