document.addEventListener('DOMContentLoaded', () => {
  const { socket, apiFetch, showToast, copyText } = window.NusaApp;
  const ctxEl = document.getElementById('instanceContext');
  if (!ctxEl) return;
  const { name } = JSON.parse(ctxEl.textContent || '{}');
  if (!name) return;

  const consoleEl = document.getElementById('instanceLogConsole');
  const lineCountEl = document.getElementById('logLineCount');
  const autoScrollBtn = document.getElementById('toggleAutoScrollBtn');
  const wrapBtn = document.getElementById('toggleWrapBtn');
  const startBtn = document.getElementById('detailStartBtn');
  const stopBtn = document.getElementById('detailStopBtn');

  let autoScroll = true;
  let wrapLines = true;

  const updateLineCount = () => {
    if (!consoleEl || !lineCountEl) return;
    const count = consoleEl.querySelectorAll('.log-line').length;
    lineCountEl.textContent = `${count} baris`;
  };

  const scrollLogsToBottom = () => {
    if (consoleEl && autoScroll) {
      consoleEl.scrollTop = consoleEl.scrollHeight;
    }
  };
  scrollLogsToBottom();

  function appendLogLines(entries = []) {
    if (!consoleEl || entries.length === 0) return;
    const emptyEl = consoleEl.querySelector('.log-empty');
    if (emptyEl) emptyEl.remove();

    for (const item of entries) {
      const lineNode = document.createElement('div');
      if (item.stream === 'stderr') {
        lineNode.className = 'log-line log-line-err';
        lineNode.textContent = `[ERR] ${item.line}`;
      } else {
        lineNode.className = 'log-line';
        lineNode.textContent = item.line;
      }
      consoleEl.appendChild(lineNode);
    }
    while (consoleEl.querySelectorAll('.log-line').length > 400) {
      consoleEl.firstElementChild?.remove();
    }
    updateLineCount();
    scrollLogsToBottom();
  }

  function syncActionButtons(status) {
    const isRunning = status === 'running' || status === 'online';
    if (startBtn) startBtn.className = `btn ${isRunning ? 'btn-secondary' : 'btn-success'} btn-sm`;
    if (stopBtn) stopBtn.className = `btn ${isRunning ? 'btn-danger' : 'btn-secondary'} btn-sm`;
  }

  if (socket) {
    socket.emit('instance:subscribeLogs', { name });
    socket.on('instance:logs', (payload) => {
      if (payload && payload.name === name) {
        appendLogLines(payload.entries || []);
      }
    });

    socket.on('system:metrics', (snap) => {
      const procs = snap?.instances?.processes || [];
      const proc = procs.find((p) => p.instanceName === name);
      const badge = document.getElementById('detailStatusBadge');
      const statusText = document.getElementById('detailStatusText');
      const pidEl = document.getElementById('detailPid');
      const cpuEl = document.getElementById('detailCpu');
      const memEl = document.getElementById('detailMem');
      const restartEl = document.getElementById('detailRestarts');

      const st = proc ? proc.normalizedStatus : 'stopped';
      if (badge) badge.className = `status-badge status-${st}`;
      if (statusText) statusText.textContent = st;
      if (pidEl) pidEl.textContent = proc?.pid || '—';
      if (cpuEl) cpuEl.textContent = `${proc?.cpu ?? 0}%`;
      if (memEl) memEl.textContent = `${proc?.memoryMb ?? 0} MB`;
      if (restartEl) restartEl.textContent = proc?.restarts ?? 0;
      syncActionButtons(st);
    });
  }

  async function runAction(action, btn) {
    try {
      if (btn) btn.disabled = true;
      const res = await apiFetch(`/api/instances/${encodeURIComponent(name)}/${action}`, {
        method: 'POST',
        body: JSON.stringify({}),
      });
      showToast(res.message);
      if (res.instance) {
        const badge = document.getElementById('detailStatusBadge');
        const statusText = document.getElementById('detailStatusText');
        if (badge) badge.className = `status-badge status-${res.instance.status}`;
        if (statusText) statusText.textContent = res.instance.status;
        syncActionButtons(res.instance.status);
      }
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  startBtn?.addEventListener('click', () => runAction('start', startBtn));
  document.getElementById('detailRestartBtn')?.addEventListener('click', (e) => runAction('restart', e.currentTarget));
  stopBtn?.addEventListener('click', () => runAction('stop', stopBtn));

  autoScrollBtn?.addEventListener('click', () => {
    autoScroll = !autoScroll;
    autoScrollBtn.textContent = `Auto-scroll: ${autoScroll ? 'On' : 'Off'}`;
    autoScrollBtn.setAttribute('aria-pressed', String(autoScroll));
    autoScrollBtn.className = `btn ${autoScroll ? 'btn-tonal' : 'btn-secondary'} btn-xs`;
    if (autoScroll) scrollLogsToBottom();
  });

  wrapBtn?.addEventListener('click', () => {
    wrapLines = !wrapLines;
    wrapBtn.textContent = `Wrap: ${wrapLines ? 'On' : 'Off'}`;
    wrapBtn.setAttribute('aria-pressed', String(wrapLines));
    consoleEl?.classList.toggle('nowrap', !wrapLines);
  });

  document.getElementById('copyLogsBtn')?.addEventListener('click', () => {
    if (!consoleEl) return;
    const text = Array.from(consoleEl.querySelectorAll('.log-line'))
      .map((el) => el.textContent)
      .join('\n');
    if (!text) {
      showToast('Tidak ada log untuk disalin.', 'error');
      return;
    }
    copyText(text);
  });

  document.getElementById('refreshLogsBtn')?.addEventListener('click', async () => {
    try {
      const res = await apiFetch(`/api/instances/${encodeURIComponent(name)}/logs?lines=150`);
      if (consoleEl) {
        consoleEl.innerHTML = '';
        const merged = [...(res.logs.out || []), ...(res.logs.err || [])];
        if (merged.length === 0) {
          consoleEl.innerHTML = '<div class="log-empty">Belum ada output log.</div>';
          updateLineCount();
        } else {
          appendLogLines(merged);
        }
      }
      showToast('Log dimuat ulang.');
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  document.getElementById('clearLogsBtn')?.addEventListener('click', async () => {
    try {
      await apiFetch(`/api/instances/${encodeURIComponent(name)}/logs`, { method: 'DELETE' });
      if (consoleEl) {
        consoleEl.innerHTML = '<div class="log-empty">Log telah dibersihkan.</div>';
        updateLineCount();
      }
      showToast('Log dibersihkan.');
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  document.getElementById('instanceConfigForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const form = e.currentTarget;
    const fd = new FormData(form);
    try {
      const res = await apiFetch(`/api/instances/${encodeURIComponent(name)}`, {
        method: 'PUT',
        body: JSON.stringify({
          displayName: fd.get('displayName'),
          port: fd.get('port'),
          runtime: fd.get('runtime'),
          entryScript: fd.get('entryScript'),
          args: fd.get('args'),
          maxMemoryMb: fd.get('maxMemoryMb'),
          autoRestart: document.getElementById('cfgAutoRestart')?.checked,
        }),
      });
      showToast(res.message);
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  const envForm = document.getElementById('instanceEnvForm');
  const envTextarea = document.getElementById('cfgEnvRaw');

  async function saveEnv() {
    const envRaw = envTextarea?.value ?? '';
    try {
      const res = await apiFetch(`/api/instances/${encodeURIComponent(name)}`, {
        method: 'PUT',
        body: JSON.stringify({ envRaw }),
      });
      showToast('File .env tersimpan. Restart instance untuk menerapkan.');
      return res;
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  envForm?.addEventListener('submit', (e) => {
    e.preventDefault();
    saveEnv();
  });

  envTextarea?.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
      e.preventDefault();
      saveEnv();
    }
  });
});
