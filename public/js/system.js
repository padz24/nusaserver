document.addEventListener('DOMContentLoaded', () => {
  const { apiFetch, showToast, copyText, escapeHtml } = window.NusaApp;

  const acquireBtn = document.getElementById('acquireWakeLockBtn');
  const releaseBtn = document.getElementById('releaseWakeLockBtn');
  const wakeLockBadge = document.getElementById('wakeLockBadge');
  const wakeLockMessage = document.getElementById('wakeLockMessage');
  const batteryCheckbox = document.getElementById('batteryConfirmCheckbox');
  const copyBootBtn = document.getElementById('copyBootScriptBtn');
  const bootScriptCode = document.getElementById('bootScriptCode');
  const credForm = document.getElementById('credentialsForm');

  async function triggerWakeLock(enable, triggerBtn) {
    const originalLabel = triggerBtn ? triggerBtn.textContent : '';
    try {
      if (acquireBtn) acquireBtn.disabled = true;
      if (releaseBtn) releaseBtn.disabled = true;
      if (triggerBtn) {
        triggerBtn.setAttribute('aria-busy', 'true');
        triggerBtn.textContent = enable ? 'Mengaktifkan...' : 'Melepaskan...';
      }
      const res = await apiFetch('/api/system/wakelock', {
        method: 'POST',
        body: JSON.stringify({ enable }),
      });
      showToast(res.message, res.executed ? 'success' : 'warning');
      if (wakeLockBadge) {
        const active = res.state === 'active';
        wakeLockBadge.className = `status-badge ${active ? 'status-running' : 'status-warning'}`;
        wakeLockBadge.innerHTML = `<span class="status-dot"></span>${escapeHtml(res.state)}`;
      }
      if (wakeLockMessage) {
        wakeLockMessage.textContent = res.message;
      }
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      if (acquireBtn) acquireBtn.disabled = false;
      if (releaseBtn) releaseBtn.disabled = false;
      if (triggerBtn) {
        triggerBtn.removeAttribute('aria-busy');
        triggerBtn.textContent = originalLabel;
      }
    }
  }

  acquireBtn?.addEventListener('click', () => triggerWakeLock(true, acquireBtn));
  releaseBtn?.addEventListener('click', () => triggerWakeLock(false, releaseBtn));

  batteryCheckbox?.addEventListener('change', async () => {
    try {
      await apiFetch('/api/system/battery-confirm', {
        method: 'POST',
        body: JSON.stringify({ confirmed: batteryCheckbox.checked }),
      });
      showToast('Status optimasi baterai disimpan.');
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  copyBootBtn?.addEventListener('click', () => {
    if (bootScriptCode) copyText(bootScriptCode.textContent);
  });

  credForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const submitBtn = credForm.querySelector('[type="submit"]');
    const fd = new FormData(credForm);
    try {
      if (submitBtn) submitBtn.disabled = true;
      const res = await apiFetch('/api/auth/credentials', {
        method: 'POST',
        body: JSON.stringify({
          newUsername: fd.get('newUsername'),
          currentPassword: fd.get('currentPassword'),
          newPassword: fd.get('newPassword'),
        }),
      });
      showToast(res.message);
      setTimeout(() => window.location.reload(), 600);
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      if (submitBtn) submitBtn.disabled = false;
    }
  });
});
