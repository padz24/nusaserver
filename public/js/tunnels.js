document.addEventListener('DOMContentLoaded', () => {
  const { socket, apiFetch, showToast, escapeHtml, confirm } = window.NusaApp;

  const form = document.getElementById('createTunnelForm');
  const providerSelect = document.getElementById('tunnelProvider');
  const modeSelect = document.getElementById('tunnelMode');
  const tokenGroup = document.getElementById('tunnelTokenGroup');
  const presetSelect = document.getElementById('tunnelTargetPreset');
  const localPortInput = document.getElementById('tunnelLocalPort');
  const tunnelsListEl = document.getElementById('tunnelsList');
  const installCfBtn = document.getElementById('installCloudflaredBtn');

  let selectedInstanceName = '';

  function syncTokenVisibility() {
    if (!tokenGroup) return;
    const needsToken = modeSelect?.value === 'token' || providerSelect?.value === 'ngrok';
    tokenGroup.classList.toggle('is-hidden', !needsToken);
  }

  providerSelect?.addEventListener('change', syncTokenVisibility);
  modeSelect?.addEventListener('change', syncTokenVisibility);
  syncTokenVisibility();

  presetSelect?.addEventListener('change', () => {
    const val = presetSelect.value;
    const opt = presetSelect.selectedOptions[0];
    selectedInstanceName = opt?.getAttribute('data-instance') || '';
    if (val !== 'custom' && localPortInput) {
      localPortInput.value = val;
    }
  });

  form?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(form);
    try {
      const res = await apiFetch('/api/tunnels', {
        method: 'POST',
        body: JSON.stringify({
          name: fd.get('name'),
          provider: fd.get('provider'),
          mode: fd.get('mode'),
          localPort: fd.get('localPort'),
          instanceName: selectedInstanceName,
          token: fd.get('token'),
        }),
      });
      showToast(res.message);
      setTimeout(() => window.location.reload(), 400);
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  tunnelsListEl?.addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-tunnel-action]');
    if (!btn) return;
    const action = btn.getAttribute('data-tunnel-action');
    const id = btn.getAttribute('data-id');
    if (!action || !id) return;

    if (action === 'delete') {
      const ok = await confirm({
        title: 'Hapus konfigurasi tunnel?',
        description: 'Proses tunnel akan dihentikan dan konfigurasi ini akan dihapus.',
        confirmLabel: 'Hapus',
        confirmVariant: 'btn-danger',
      });
      if (!ok) return;
      try {
        const res = await apiFetch(`/api/tunnels/${id}`, { method: 'DELETE' });
        showToast(res.message);
        btn.closest('[data-tunnel-id]')?.remove();
      } catch (err) {
        showToast(err.message, 'error');
      }
      return;
    }

    try {
      btn.disabled = true;
      const res = await apiFetch(`/api/tunnels/${id}/${action}`, {
        method: 'POST',
        body: JSON.stringify({}),
      });
      showToast(res.message);
      updateTunnelCard(res.tunnel);
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      btn.disabled = false;
    }
  });

  installCfBtn?.addEventListener('click', async () => {
    try {
      installCfBtn.disabled = true;
      installCfBtn.textContent = 'Mengunduh cloudflared...';
      const res = await apiFetch('/api/tunnels/install-cloudflared', {
        method: 'POST',
        body: JSON.stringify({}),
      });
      showToast(res.message);
      setTimeout(() => window.location.reload(), 600);
    } catch (err) {
      showToast(err.message, 'error');
      installCfBtn.disabled = false;
      installCfBtn.textContent = 'Pasang cloudflared';
    }
  });

  function updateTunnelCard(tunnel) {
    if (!tunnel || !tunnelsListEl) return;
    const card = tunnelsListEl.querySelector(`[data-tunnel-id="${tunnel.id}"]`);
    if (!card) return;
    const isRunning = tunnel.status === 'running' || tunnel.status === 'online';
    card.innerHTML = `
      <div class="tunnel-head">
        <div class="toolbar-left">
          <strong class="mono">${escapeHtml(tunnel.name)}</strong>
          <span class="tag mono">${escapeHtml(tunnel.provider)} &middot; :${escapeHtml(tunnel.local_port)}</span>
        </div>
        <span class="status-badge status-${escapeHtml(tunnel.status)}">
          <span class="status-dot"></span>${escapeHtml(tunnel.status)}
        </span>
      </div>
      ${
        tunnel.public_url
          ? `<div class="tunnel-url-box">
              <a href="${escapeHtml(tunnel.public_url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(tunnel.public_url)}</a>
              <button type="button" class="btn btn-secondary btn-xs" data-copy-text="${escapeHtml(tunnel.public_url)}">Salin</button>
            </div>`
          : ''
      }
      <div class="page-toolbar">
        <div class="btn-group">
          <button type="button" class="btn ${isRunning ? 'btn-secondary' : 'btn-success'} btn-xs" data-tunnel-action="start" data-id="${tunnel.id}">Start</button>
          <button type="button" class="btn ${isRunning ? 'btn-warning' : 'btn-secondary'} btn-xs" data-tunnel-action="stop" data-id="${tunnel.id}">Stop</button>
        </div>
        <button type="button" class="btn btn-danger-ghost btn-xs" data-tunnel-action="delete" data-id="${tunnel.id}">Hapus</button>
      </div>
    `;
  }

  if (socket) {
    socket.on('tunnel:update', (tunnel) => {
      updateTunnelCard(tunnel);
    });
  }
});
