document.addEventListener('DOMContentLoaded', () => {
  const { socket } = window.NusaApp;
  const ctxEl = document.getElementById('terminalContext');
  const mountEl = document.getElementById('xtermMount');
  const instanceSelect = document.getElementById('termInstanceSelect');
  const shellSelect = document.getElementById('termShellSelect');
  const reconnectBtn = document.getElementById('termReconnectBtn');
  const ctrlCBtn = document.getElementById('termCtrlCBtn');
  const clearBtn = document.getElementById('termClearBtn');
  const quickKeysEl = document.getElementById('termQuickKeys');
  const modeBadge = document.getElementById('termModeBadge');
  const cwdLabel = document.getElementById('termCwdLabel');

  if (!mountEl || typeof window.Terminal === 'undefined') return;

  function getTerminalTheme() {
    const isDark = typeof window.NusaApp?.isDarkTheme === 'function'
      ? window.NusaApp.isDarkTheme()
      : document.documentElement.getAttribute('data-lg-theme') === 'dark-obsidian';
    if (isDark) {
      return {
        background: 'rgba(6, 9, 15, 0)',
        foreground: '#f1f5f9',
        cursor: '#e2e8f0',
        cursorAccent: '#0b1220',
        selectionBackground: 'rgba(226, 232, 240, 0.26)',
        black: '#1e293b',
        red: '#fecdd3',
        green: '#86efac',
        yellow: '#fde68a',
        blue: '#bae6fd',
        magenta: '#e2e8f0',
        cyan: '#cbd5e1',
        white: '#f8fafc',
        brightBlack: '#94a3b8',
        brightRed: '#fda4af',
        brightGreen: '#6ee7b7',
        brightYellow: '#fcd34d',
        brightBlue: '#7dd3fc',
        brightMagenta: '#f1f5f9',
        brightCyan: '#e2e8f0',
        brightWhite: '#ffffff',
      };
    }
    return {
      background: 'rgba(255, 255, 255, 0)',
      foreground: '#0b1220',
      cursor: '#1e293b',
      cursorAccent: '#ffffff',
      selectionBackground: 'rgba(30, 41, 59, 0.18)',
      black: '#0b1220',
      red: '#9f1239',
      green: '#046c4e',
      yellow: '#92400e',
      blue: '#075985',
      magenta: '#334155',
      cyan: '#1e293b',
      white: '#475569',
      brightBlack: '#475569',
      brightRed: '#be123c',
      brightGreen: '#059669',
      brightYellow: '#b45309',
      brightBlue: '#0369a1',
      brightMagenta: '#475569',
      brightCyan: '#334155',
      brightWhite: '#0b1220',
    };
  }

  const term = new window.Terminal({
    allowTransparency: true,
    cursorBlink: true,
    fontFamily: "'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, monospace",
    fontSize: 13,
    lineHeight: 1.4,
    scrollback: 2500,
    theme: getTerminalTheme(),
  });

  const FitCtor = window.FitAddon?.FitAddon || window.FitAddon;
  const fitAddon = FitCtor ? new FitCtor() : null;
  if (fitAddon) term.loadAddon(fitAddon);

  term.open(mountEl);
  if (fitAddon) fitAddon.fit();

  const ctx = ctxEl ? JSON.parse(ctxEl.textContent || '{}') : {};

  function openSession(instanceName) {
    if (!socket) return;
    if (fitAddon) fitAddon.fit();
    term.clear();
    if (modeBadge) modeBadge.textContent = 'Menghubungkan PTY...';
    socket.emit('terminal:open', {
      instanceName: instanceName || '',
      shell: shellSelect ? shellSelect.value : '',
      cols: term.cols || 100,
      rows: term.rows || 28,
    });
  }

  if (socket) {
    socket.on('terminal:ready', (info) => {
      if (modeBadge) {
        const modeText = info.mode || 'PTY Ready';
        modeBadge.textContent = info.shell ? `${modeText} · ${info.shell}` : modeText;
      }
      if (cwdLabel && info.cwd) cwdLabel.textContent = info.cwd;
      term.focus();
    });

    socket.on('terminal:output', (data) => {
      term.write(data);
    });

    socket.on('terminal:exit', ({ code }) => {
      term.writeln(`\r\n[Sesi shell berakhir (exit code: ${code}). Klik "Sesi Baru" untuk memulai lagi.]`);
      if (modeBadge) modeBadge.textContent = 'Exited';
    });

    term.onData((data) => {
      socket.emit('terminal:input', data);
    });

    term.onResize(({ cols, rows }) => {
      socket.emit('terminal:resize', { cols, rows });
    });

    openSession(ctx.targetInstance || '');
  }

  let resizeTimer = null;
  window.addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      if (fitAddon) fitAddon.fit();
    }, 80);
  });

  window.addEventListener('nusaserver:theme-changed', () => {
    term.options.theme = getTerminalTheme();
  });

  reconnectBtn?.addEventListener('click', () => {
    openSession(instanceSelect ? instanceSelect.value : '');
  });

  instanceSelect?.addEventListener('change', () => {
    openSession(instanceSelect.value);
  });

  shellSelect?.addEventListener('change', () => {
    openSession(instanceSelect ? instanceSelect.value : '');
  });

  ctrlCBtn?.addEventListener('click', () => {
    if (socket) socket.emit('terminal:input', '\x03');
    term.focus();
  });

  clearBtn?.addEventListener('click', () => {
    term.clear();
    term.focus();
  });

  quickKeysEl?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-term-seq]');
    if (!btn) return;
    const seq = btn.getAttribute('data-term-seq');
    if (socket && seq) {
      socket.emit('terminal:input', seq);
    }
    term.focus();
  });
});
