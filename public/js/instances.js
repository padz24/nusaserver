document.addEventListener('DOMContentLoaded', () => {
  const { socket, apiFetch, showToast, confirm } = window.NusaApp;

  const modal = document.getElementById('createInstanceModal');
  const openBtn = document.getElementById('openCreateModalBtn');
  const emptyOpenBtn = document.getElementById('emptyCreateInstanceBtn');
  const closeBtn = document.getElementById('closeCreateModalBtn');
  const cancelBtn = document.getElementById('cancelCreateModalBtn');
  const form = document.getElementById('createInstanceForm');
  const templateSelect = document.getElementById('instTemplate');
  const runtimeSelect = document.getElementById('instRuntime');
  const entryInput = document.getElementById('instEntry');
  const searchInput = document.getElementById('instanceSearchInput');
  const filterTabs = document.getElementById('instanceFilterTabs');
  const grid = document.getElementById('instancesGrid');
  const emptyFilter = document.getElementById('instancesEmptyFilter');

  let activeFilter = 'all';

  const toggleModal = (open) => {
    if (!modal) return;
    modal.classList.toggle('open', open);
    if (open) {
      setTimeout(() => document.getElementById('instName')?.focus(), 25);
    }
  };

  openBtn?.addEventListener('click', () => toggleModal(true));
  emptyOpenBtn?.addEventListener('click', () => toggleModal(true));
  closeBtn?.addEventListener('click', () => toggleModal(false));
  cancelBtn?.addEventListener('click', () => toggleModal(false));
  modal?.addEventListener('click', (e) => {
    if (e.target === modal) toggleModal(false);
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && modal?.classList.contains('open')) {
      toggleModal(false);
    }
  });

  if (templateSelect) {
    templateSelect.addEventListener('change', () => {
      const opt = templateSelect.selectedOptions[0];
      if (!opt) return;
      const runtime = opt.getAttribute('data-runtime');
      const entry = opt.getAttribute('data-entry');
      if (runtime && runtimeSelect) runtimeSelect.value = runtime;
      if (entry && entryInput) entryInput.value = entry;
    });
  }

  function applyFiltersAndCounts() {
    if (!grid) return;
    const cards = Array.from(grid.querySelectorAll('.instance-card'));
    const q = (searchInput?.value || '').trim().toLowerCase();

    let total = 0;
    let running = 0;
    let stopped = 0;
    let visible = 0;

    for (const card of cards) {
      total += 1;
      const st = card.getAttribute('data-status') === 'running' ? 'running' : 'stopped';
      if (st === 'running') running += 1;
      else stopped += 1;

      const hay = card.getAttribute('data-search') || '';
      const matchesFilter = activeFilter === 'all' || st === activeFilter;
      const matchesQuery = !q || hay.includes(q);
      const show = matchesFilter && matchesQuery;
      card.style.display = show ? '' : 'none';
      if (show) visible += 1;
    }

    const cAll = document.getElementById('countAll');
    const cRun = document.getElementById('countRunning');
    const cStop = document.getElementById('countStopped');
    if (cAll) cAll.textContent = String(total);
    if (cRun) cRun.textContent = String(running);
    if (cStop) cStop.textContent = String(stopped);

    if (emptyFilter) {
      emptyFilter.classList.toggle('is-hidden', !(cards.length > 0 && visible === 0));
    }
  }

  searchInput?.addEventListener('input', applyFiltersAndCounts);

  filterTabs?.addEventListener('click', (e) => {
    const tab = e.target.closest('[data-filter]');
    if (!tab) return;
    activeFilter = tab.getAttribute('data-filter') || 'all';
    filterTabs.querySelectorAll('[data-filter]').forEach((btn) => {
      const active = btn === tab;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-selected', String(active));
    });
    applyFiltersAndCounts();
  });

  if (form) {
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const submitBtn = document.getElementById('submitCreateInstanceBtn');
      if (submitBtn) submitBtn.disabled = true;

      try {
        const fd = new FormData(form);
        const payload = {
          name: fd.get('name'),
          displayName: fd.get('displayName'),
          template: fd.get('template'),
          port: fd.get('port'),
          runtime: fd.get('runtime'),
          entryScript: fd.get('entryScript'),
          maxMemoryMb: fd.get('maxMemoryMb'),
          description: fd.get('description'),
          autoStart: document.getElementById('instAutoStart')?.checked ?? true,
        };
        const res = await apiFetch('/api/instances', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        showToast(res.message);
        toggleModal(false);
        setTimeout(() => window.location.reload(), 450);
      } catch (err) {
        showToast(err.message, 'error');
      } finally {
        if (submitBtn) submitBtn.disabled = false;
      }
    });
  }

  function syncCardVisualState(card, status, metrics) {
    if (!card) return;
    const isRunning = status === 'running' || status === 'online';
    card.setAttribute('data-status', isRunning ? 'running' : 'stopped');

    const badge = card.querySelector('[data-role="status-badge"]');
    const statusText = card.querySelector('[data-role="status-text"]');
    const procStats = card.querySelector('[data-role="proc-stats"]');
    const startBtn = card.querySelector('[data-action="start"]');
    const stopBtn = card.querySelector('[data-action="stop"]');

    if (badge) badge.className = `status-badge status-${status}`;
    if (statusText) statusText.textContent = status;
    if (procStats && metrics) {
      procStats.textContent = `CPU ${metrics.cpu}% · ${metrics.memoryMb} MB`;
    }
    if (startBtn) {
      startBtn.className = `btn ${isRunning ? 'btn-secondary' : 'btn-success'} btn-xs`;
    }
    if (stopBtn) {
      stopBtn.className = `btn ${isRunning ? 'btn-danger' : 'btn-secondary'} btn-xs`;
    }
  }

  if (grid) {
    grid.addEventListener('click', async (e) => {
      const btn = e.target.closest('[data-action]');
      if (!btn) return;
      const action = btn.getAttribute('data-action');
      const name = btn.getAttribute('data-name');
      if (!action || !name) return;

      if (action === 'delete') {
        const confirmed = await confirm({
          title: `Hapus instance "${name}"?`,
          description: 'Seluruh file di folder instance serta konfigurasi PM2 akan dihapus secara permanen.',
          confirmLabel: 'Hapus Permanen',
          confirmVariant: 'btn-danger',
        });
        if (!confirmed) return;

        try {
          btn.disabled = true;
          const res = await apiFetch(`/api/instances/${encodeURIComponent(name)}`, { method: 'DELETE' });
          showToast(res.message);
          btn.closest('.instance-card')?.remove();
          applyFiltersAndCounts();
        } catch (err) {
          showToast(err.message, 'error');
          btn.disabled = false;
        }
        return;
      }

      try {
        btn.disabled = true;
        const res = await apiFetch(`/api/instances/${encodeURIComponent(name)}/${action}`, {
          method: 'POST',
          body: JSON.stringify({}),
        });
        showToast(res.message);
        const card = btn.closest('.instance-card');
        if (res.instance) {
          syncCardVisualState(card, res.instance.status, res.instance.metrics);
          applyFiltersAndCounts();
        }
      } catch (err) {
        showToast(err.message, 'error');
      } finally {
        btn.disabled = false;
      }
    });
  }

  if (socket && grid) {
    socket.on('system:metrics', (snap) => {
      const procs = snap?.instances?.processes || [];
      const procMap = new Map(procs.map((p) => [p.instanceName, p]));
      grid.querySelectorAll('.instance-card').forEach((card) => {
        const name = card.getAttribute('data-name');
        const p = procMap.get(name);
        const nextStatus = p ? p.normalizedStatus : 'stopped';
        syncCardVisualState(card, nextStatus, {
          cpu: p?.cpu ?? 0,
          memoryMb: p?.memoryMb ?? 0,
        });
      });
      applyFiltersAndCounts();
    });
  }
});
