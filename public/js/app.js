(function () {
  const socket = typeof io !== 'undefined' ? io() : null;

  function showToast(message, type = 'success') {
    const container = document.getElementById('toastContainer');
    if (!container) return;
    const toast = document.createElement('div');
    toast.className = `toast ${type}`;
    toast.textContent = message;
    container.appendChild(toast);
    setTimeout(() => {
      toast.remove();
    }, 3600);
  }

  async function apiFetch(url, options = {}) {
    const headers = { ...(options.headers || {}) };
    if (!(options.body instanceof FormData) && !headers['Content-Type']) {
      headers['Content-Type'] = 'application/json';
    }
    const response = await fetch(url, { ...options, headers });
    const contentType = response.headers.get('content-type') || '';
    const data = contentType.includes('application/json') ? await response.json() : {};
    if (!response.ok) {
      throw new Error(data.error || `Request gagal (${response.status})`);
    }
    return data;
  }

  function escapeHtml(text) {
    const div = document.createElement('div');
    div.textContent = String(text ?? '');
    return div.innerHTML;
  }

  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
      showToast('Disalin ke clipboard.');
    } catch (_) {
      try {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        ta.remove();
        showToast('Disalin ke clipboard.');
      } catch (__) {
        showToast('Gagal menyalin otomatis. Silakan salin manual.', 'error');
      }
    }
  }

  // Accessible In-App Dialog (replaces window.confirm and window.prompt)
  let dialogResolver = null;
  let dialogTriggerEl = null;

  function openDialog({
    mode = 'confirm',
    title = 'Konfirmasi',
    description = '',
    confirmLabel = 'Lanjutkan',
    confirmVariant = 'btn-primary',
    inputLabel = '',
    defaultValue = '',
    placeholder = '',
  }) {
    const backdrop = document.getElementById('nusaDialogBackdrop');
    if (!backdrop) {
      if (mode === 'prompt') {
        return Promise.resolve(window.prompt(description || title, defaultValue));
      }
      return Promise.resolve(window.confirm(description || title));
    }

    dialogTriggerEl = document.activeElement instanceof HTMLElement ? document.activeElement : null;

    const titleEl = document.getElementById('nusaDialogTitle');
    const descEl = document.getElementById('nusaDialogDesc');
    const inputGroup = document.getElementById('nusaDialogInputGroup');
    const inputLabelEl = document.getElementById('nusaDialogInputLabel');
    const inputEl = document.getElementById('nusaDialogInput');
    const confirmBtn = document.getElementById('nusaDialogConfirm');

    titleEl.textContent = title;
    descEl.textContent = description;
    confirmBtn.textContent = confirmLabel;
    confirmBtn.className = `btn ${confirmVariant} btn-sm`;

    if (mode === 'prompt') {
      inputGroup.classList.remove('is-hidden');
      inputLabelEl.textContent = inputLabel || 'Nama';
      inputEl.value = defaultValue || '';
      inputEl.placeholder = placeholder || '';
      inputEl.required = true;
    } else {
      inputGroup.classList.add('is-hidden');
      inputEl.value = '';
      inputEl.required = false;
    }

    backdrop.classList.add('open');
    setTimeout(() => {
      if (mode === 'prompt') {
        inputEl.focus();
        inputEl.select();
      } else {
        confirmBtn.focus();
      }
    }, 20);

    return new Promise((resolve) => {
      dialogResolver = { mode, resolve };
    });
  }

  function closeDialog(accepted) {
    const backdrop = document.getElementById('nusaDialogBackdrop');
    const inputEl = document.getElementById('nusaDialogInput');
    if (backdrop) backdrop.classList.remove('open');
    if (dialogTriggerEl && typeof dialogTriggerEl.focus === 'function') {
      dialogTriggerEl.focus();
    }
    dialogTriggerEl = null;
    if (!dialogResolver) return;

    const { mode, resolve } = dialogResolver;
    dialogResolver = null;
    if (mode === 'prompt') {
      resolve(accepted ? inputEl.value.trim() : null);
    } else {
      resolve(Boolean(accepted));
    }
  }

  function initDialog() {
    const backdrop = document.getElementById('nusaDialogBackdrop');
    const form = document.getElementById('nusaDialogForm');
    const closeBtn = document.getElementById('nusaDialogClose');
    const cancelBtn = document.getElementById('nusaDialogCancel');
    if (!backdrop || !form) return;

    form.addEventListener('submit', (e) => {
      e.preventDefault();
      closeDialog(true);
    });
    closeBtn?.addEventListener('click', () => closeDialog(false));
    cancelBtn?.addEventListener('click', () => closeDialog(false));
    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) closeDialog(false);
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && backdrop.classList.contains('open')) {
        closeDialog(false);
      }
    });
  }

  function confirmDialog(opts) {
    return openDialog({ mode: 'confirm', ...opts });
  }

  function promptDialog(opts) {
    return openDialog({ mode: 'prompt', ...opts });
  }

  // Adaptive Liquid Glass Theme (Auto OS Light Crystal / Dark Obsidian + Manual Toggle)
  const darkColorSchemeQuery = typeof window.matchMedia === 'function'
    ? window.matchMedia('(prefers-color-scheme: dark)')
    : null;

  function isDarkTheme() {
    const explicit = document.documentElement.getAttribute('data-lg-theme');
    if (explicit === 'dark-obsidian') return true;
    if (explicit === 'light-crystal') return false;
    return Boolean(darkColorSchemeQuery && darkColorSchemeQuery.matches);
  }

  function initThemeToggle() {
    const btn = document.getElementById('themeToggleBtn');
    const label = document.getElementById('themeToggleLabel');

    const applyUI = () => {
      const dark = isDarkTheme();
      if (label) label.textContent = dark ? 'Light Crystal' : 'Dark Obsidian';
      if (btn) btn.setAttribute('aria-pressed', String(dark));
    };
    applyUI();

    if (btn) {
      btn.addEventListener('click', () => {
        const nextTheme = isDarkTheme() ? 'light-crystal' : 'dark-obsidian';
        document.documentElement.setAttribute('data-lg-theme', nextTheme);
        localStorage.setItem('nusaserver_theme', nextTheme);
        applyUI();
        window.dispatchEvent(new CustomEvent('nusaserver:theme-changed', { detail: { theme: nextTheme } }));
      });
    }

    if (darkColorSchemeQuery && typeof darkColorSchemeQuery.addEventListener === 'function') {
      darkColorSchemeQuery.addEventListener('change', () => {
        if (!document.documentElement.hasAttribute('data-lg-theme')) {
          applyUI();
          window.dispatchEvent(new CustomEvent('nusaserver:theme-changed', {
            detail: { theme: isDarkTheme() ? 'dark-obsidian' : 'light-crystal' },
          }));
        }
      });
    }
  }

  // Liquid Glass Progressive SVG Lens & Dynamic Specular Pointer Sheen
  function initLiquidGlassOptics() {
    const refractiveTargets = document.querySelectorAll('.panel, .console-frame, .fm-workspace, .telemetry-strip');
    refractiveTargets.forEach((el) => {
      if (el.parentElement?.closest('.panel, .bento-card')) return;
      el.classList.add('lg-surface', 'lg-refractive');
      if (!el.querySelector(':scope > .lg-lens')) {
        const lens = document.createElement('span');
        lens.className = 'lg-lens';
        lens.setAttribute('aria-hidden', 'true');
        el.prepend(lens);
      }
    });

    const interactiveTargets = document.querySelectorAll('.kpi-card, .instance-card, .auth-card, .top-app-bar, .auth-topbar, .lg-interactive');
    interactiveTargets.forEach((el) => {
      el.classList.add('lg-interactive');
      if (!el.querySelector(':scope > .lg-sheen')) {
        const sheen = document.createElement('span');
        sheen.className = 'lg-sheen';
        sheen.setAttribute('aria-hidden', 'true');
        el.prepend(sheen);
      }
    });

    const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const coarsePointer = window.matchMedia?.('(hover: none)').matches;
    if (reducedMotion || coarsePointer) return;

    let rafId = 0;
    let pendingTarget = null;
    let pendingX = 0;
    let pendingY = 0;

    document.addEventListener('pointermove', (e) => {
      const card = e.target instanceof Element ? e.target.closest('.lg-interactive') : null;
      if (!card) return;
      pendingTarget = card;
      pendingX = e.clientX;
      pendingY = e.clientY;
      if (rafId) return;
      rafId = window.requestAnimationFrame(() => {
        rafId = 0;
        if (!pendingTarget) return;
        const rect = pendingTarget.getBoundingClientRect();
        pendingTarget.style.setProperty('--mx', `${pendingX - rect.left}px`);
        pendingTarget.style.setProperty('--my', `${pendingY - rect.top}px`);
      });
    }, { passive: true });
  }

  // Fluid Spring Sliding Pill Indicator for Segmented Filter Tabs
  function initSlidingPillTabs() {
    const groups = document.querySelectorAll('.filter-tabs');
    groups.forEach((group) => {
      if (group.querySelector(':scope > .lg-pill-indicator')) return;
      const indicator = document.createElement('span');
      indicator.className = 'lg-pill-indicator';
      indicator.setAttribute('aria-hidden', 'true');
      group.prepend(indicator);
      group.classList.add('has-pill-indicator');

      const syncIndicator = () => {
        const activeTab = group.querySelector('.filter-tab.active');
        if (!activeTab) {
          indicator.style.opacity = '0';
          return;
        }
        indicator.style.opacity = '';
        indicator.style.width = `${activeTab.offsetWidth}px`;
        indicator.style.transform = `translateX(${activeTab.offsetLeft}px)`;
      };

      syncIndicator();
      window.requestAnimationFrame(syncIndicator);
      if (document.fonts && document.fonts.ready) {
        document.fonts.ready.then(syncIndicator);
      }

      group.addEventListener('click', (e) => {
        if (e.target instanceof Element && e.target.closest('.filter-tab')) {
          window.requestAnimationFrame(syncIndicator);
        }
      });

      if (typeof MutationObserver !== 'undefined') {
        const observer = new MutationObserver(() => window.requestAnimationFrame(syncIndicator));
        observer.observe(group, { subtree: true, attributes: true, attributeFilter: ['class'] });
      }

      window.addEventListener('resize', syncIndicator, { passive: true });
    });
  }

  // Mobile Drawer Toggle
  function initMobileDrawer() {
    const btn = document.getElementById('mobileMenuBtn');
    const rail = document.getElementById('navRail');
    const overlay = document.getElementById('drawerOverlay');
    if (!btn || !rail || !overlay) return;

    const setOpen = (isOpen) => {
      rail.classList.toggle('open', isOpen);
      overlay.classList.toggle('open', isOpen);
      btn.setAttribute('aria-expanded', String(isOpen));
    };

    btn.addEventListener('click', () => setOpen(!rail.classList.contains('open')));
    overlay.addEventListener('click', () => setOpen(false));
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && rail.classList.contains('open')) {
        setOpen(false);
        btn.focus();
      }
    });

    const desktopMedia = window.matchMedia('(min-width: 901px)');
    const handleViewportChange = (e) => {
      if (e.matches && rail.classList.contains('open')) {
        setOpen(false);
      }
    };
    if (typeof desktopMedia.addEventListener === 'function') {
      desktopMedia.addEventListener('change', handleViewportChange);
    }
  }

  // Socket.io connection status
  function initSocketIndicator() {
    const chip = document.getElementById('socketStatusChip');
    const text = document.getElementById('socketStatusText');
    if (!socket || !chip || !text) return;

    const setStatus = (connected) => {
      chip.classList.toggle('is-connected', connected);
      chip.classList.toggle('is-disconnected', !connected);
      text.textContent = connected ? 'Live' : 'Terputus';
    };

    if (socket.connected) setStatus(true);
    socket.on('connect', () => setStatus(true));
    socket.on('disconnect', () => setStatus(false));
  }

  // Password visibility toggles
  function initPasswordToggles() {
    document.body.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-toggle-password]');
      if (!btn) return;
      const targetId = btn.getAttribute('data-toggle-password');
      const input = document.getElementById(targetId);
      if (!input) return;
      const showing = input.type === 'text';
      input.type = showing ? 'password' : 'text';
      btn.setAttribute('aria-label', showing ? 'Tampilkan password' : 'Sembunyikan password');
      btn.innerHTML = showing
        ? '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M1 12s4-7 11-7 11 7 11 7-4 7-11 7-11-7-11-7Z"/><circle cx="12" cy="12" r="3"/></svg>'
        : '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M17.94 17.94A10.94 10.94 0 0 1 12 19c-7 0-11-7-11-7a21.77 21.77 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 7 11 7a21.8 21.8 0 0 1-3.17 4.49M1 1l22 22"/></svg>';
    });
  }

  // Subtle horizontal scroll-edge indicator for responsive tables
  function initTableScrollCues() {
    const shells = document.querySelectorAll('.table-scroll-shell');
    shells.forEach((shell) => {
      const wrap = shell.querySelector('.table-wrap');
      if (!wrap) return;
      const sync = () => {
        const hasMoreRight = wrap.scrollWidth - wrap.clientWidth - wrap.scrollLeft > 4;
        shell.classList.toggle('has-scroll-right', hasMoreRight);
      };
      sync();
      wrap.addEventListener('scroll', sync, { passive: true });
      window.addEventListener('resize', sync, { passive: true });
    });
  }

  document.addEventListener('DOMContentLoaded', () => {
    initDialog();
    initThemeToggle();
    initLiquidGlassOptics();
    initSlidingPillTabs();
    initMobileDrawer();
    initSocketIndicator();
    initPasswordToggles();
    initTableScrollCues();

    document.body.addEventListener('click', (e) => {
      const copyBtn = e.target.closest('[data-copy-text]');
      if (copyBtn) {
        copyText(copyBtn.getAttribute('data-copy-text'));
        return;
      }
      const tabBtn = e.target.closest('.filter-tab');
      if (tabBtn && typeof tabBtn.scrollIntoView === 'function') {
        tabBtn.scrollIntoView({ behavior: 'smooth', inline: 'nearest', block: 'nearest' });
      }
    });
  });

  window.NusaApp = {
    socket,
    apiFetch,
    showToast,
    copyText,
    escapeHtml,
    isDarkTheme,
    confirm: confirmDialog,
    prompt: promptDialog,
  };
})();
