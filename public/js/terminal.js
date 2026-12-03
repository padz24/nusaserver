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
    const isSlate = document.documentElement.getAttribute('data-theme') === 'slate';
    if (isSlate) {
      return {
        background: 'rgba(14, 18, 42, 0)',
        foreground: '#F4F6FF',
        cursor: '#7AA8FF',
        cursorAccent: '#0E1538',
        selectionBackground: 'rgba(24, 86, 255, 0.36)',
        black: '#1E1C2B',
        red: '#FFA1B2',
        green: '#5FF5A8',
        yellow: '#FFCA9E',
        blue: '#7AA8FF',
        magenta: '#D4B8FF',
        cyan: '#8CE0FF',
        white: '#F4F6FF',
        brightBlack: '#8F96BA',
        brightRed: '#FFBAC6',
        brightGreen: '#8CF8C0',
        brightYellow: '#FFDDC0',
        brightBlue: '#A8C6FF',
        brightMagenta: '#E6D6FF',
        brightCyan: '#B5ECFF',
        brightWhite: '#FFFFFF',
      };
    }
    return {
      background: 'rgba(255, 255, 255, 0)',
      foreground: '#111322',
      cursor: '#1856FF',
      cursorAccent: '#FFFFFF',
      selectionBackground: 'rgba(24, 86, 255, 0.22)',
      black: '#111322',
      red: '#A60E2A',
      green: '#025C30',
      yellow: '#7D3A07',
      blue: '#0D3EC9',
      magenta: '#3A344E',
      cyan: '#025282',
      white: '#3C3654',
      brightBlack: '#3C3654',
      brightRed: '#C01231',
      brightGreen: '#057A3F',
      brightYellow: '#94470E',
      brightBlue: '#1856FF',
      brightMagenta: '#534A70',
      brightCyan: '#0369A1',
      brightWhite: '#111322',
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
