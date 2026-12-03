const fs = require('fs');
const pm2Service = require('./pm2Service');

const watchers = new Map(); // instanceName -> { timer, outOffset, errOffset }

function readNewLines(filePath, prevOffset, stream) {
  if (!fs.existsSync(filePath)) {
    return { nextOffset: 0, lines: [] };
  }
  const stat = fs.statSync(filePath);
  let offset = prevOffset;
  if (stat.size < offset) {
    offset = 0; // log truncated/rotated
  }
  if (stat.size === offset) {
    return { nextOffset: offset, lines: [] };
  }

  const length = stat.size - offset;
  const fd = fs.openSync(filePath, 'r');
  try {
    const buf = Buffer.alloc(length);
    fs.readSync(fd, buf, 0, length, offset);
    const text = buf.toString('utf8');
    const lines = text
      .split(/\r?\n/)
      .filter((l) => l.length > 0)
      .map((line) => ({ stream, line, ts: Date.now() }));
    return { nextOffset: stat.size, lines };
  } finally {
    fs.closeSync(fd);
  }
}

function ensureWatcher(io, instanceName) {
  if (watchers.has(instanceName)) return;

  const { outLog, errLog } = pm2Service.ensureInstanceLogPaths(instanceName);
  const initialOut = fs.existsSync(outLog) ? fs.statSync(outLog).size : 0;
  const initialErr = fs.existsSync(errLog) ? fs.statSync(errLog).size : 0;

  const state = {
    outOffset: initialOut,
    errOffset: initialErr,
    timer: null,
  };

  state.timer = setInterval(() => {
    const room = `logs:${instanceName}`;
    const roomSize = io.sockets.adapter.rooms.get(room)?.size || 0;
    if (roomSize === 0) {
      clearInterval(state.timer);
      watchers.delete(instanceName);
      return;
    }

    try {
      const outRes = readNewLines(outLog, state.outOffset, 'stdout');
      const errRes = readNewLines(errLog, state.errOffset, 'stderr');
      state.outOffset = outRes.nextOffset;
      state.errOffset = errRes.nextOffset;

      const combined = [...outRes.lines, ...errRes.lines];
      if (combined.length > 0) {
        io.to(room).emit('instance:logs', {
          name: instanceName,
          entries: combined,
        });
      }
    } catch (_) {
      // ignore transient read issues
    }
  }, 500);

  watchers.set(instanceName, state);
}

function stopAllLogWatchers() {
  for (const [, state] of watchers.entries()) {
    clearInterval(state.timer);
  }
  watchers.clear();
}

function getRecentInstanceLogs(instanceName, maxLines = 150) {
  return pm2Service.readInstanceLogs(instanceName, maxLines);
}

module.exports = {
  ensureWatcher,
  stopAllLogWatchers,
  getRecentInstanceLogs,
};
