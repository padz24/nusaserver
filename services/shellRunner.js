const path = require('path');
const { spawn } = require('child_process');
const {
  IS_WINDOWS,
  resolvePowerShellBinary,
  resolveCmdBinary,
  resolveBashBinary,
  terminateProcessTree,
} = require('../config/platform');

const mode = (process.argv[2] || 'powershell').toLowerCase();
const scriptPath = process.argv[3];
const extraArgs = process.argv.slice(4);

if (!scriptPath) {
  console.error('[NusaServer ShellRunner] Missing entry script argument.');
  process.exit(1);
}

const resolvedScript = path.resolve(process.cwd(), scriptPath);
let command = '';
let args = [];

if (mode === 'powershell') {
  command = resolvePowerShellBinary() || (IS_WINDOWS ? 'powershell.exe' : 'pwsh');
  args = IS_WINDOWS
    ? ['-NoProfile', '-NonInteractive', '-InputFormat', 'None', '-ExecutionPolicy', 'Bypass', '-File', resolvedScript, ...extraArgs]
    : ['-NoProfile', '-NonInteractive', '-File', resolvedScript, ...extraArgs];
} else if (mode === 'cmd') {
  if (IS_WINDOWS) {
    command = resolveCmdBinary() || 'cmd.exe';
    args = ['/c', resolvedScript, ...extraArgs];
  } else {
    command = resolveBashBinary() || '/bin/bash';
    args = [resolvedScript, ...extraArgs];
  }
} else {
  command = resolveBashBinary() || '/bin/bash';
  args = [resolvedScript, ...extraArgs];
}

const child = spawn(command, args, {
  cwd: process.cwd(),
  env: process.env,
  stdio: ['ignore', 'inherit', 'inherit'],
  windowsHide: true,
});

const shutdown = () => {
  terminateProcessTree(child);
};

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
if (IS_WINDOWS) {
  process.on('SIGBREAK', shutdown);
}

child.on('error', (err) => {
  console.error(`[NusaServer ShellRunner] Failed to launch ${command}: ${err.message}`);
  process.exit(1);
});

child.on('close', (code) => {
  process.exit(code ?? 0);
});
