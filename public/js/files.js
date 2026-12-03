document.addEventListener('DOMContentLoaded', () => {
  const { apiFetch, showToast, escapeHtml, confirm, prompt } = window.NusaApp;
  const ctxEl = document.getElementById('filesContext');
  if (!ctxEl) return;
  const ctx = JSON.parse(ctxEl.textContent || '{}');

  const instanceSelect = document.getElementById('fmInstanceSelect');
  const explorerPane = document.getElementById('fmExplorerPane');
  const fileListEl = document.getElementById('fmFileList');
  const breadcrumbsEl = document.getElementById('fmBreadcrumbs');
  const upBtn = document.getElementById('fmUpBtn');
  const newFileBtn = document.getElementById('fmNewFileBtn');
  const newFolderBtn = document.getElementById('fmNewFolderBtn');
  const uploadInput = document.getElementById('fmUploadInput');
  const editorNameEl = document.getElementById('fmEditorFileName');
  const editorMetaEl = document.getElementById('fmEditorMeta');
  const editorStatsEl = document.getElementById('fmEditorStats');
  const dirtyBadgeEl = document.getElementById('fmDirtyBadge');
  const editorTextarea = document.getElementById('fmEditorTextarea');
  const saveFileBtn = document.getElementById('fmSaveFileBtn');

  let currentInstance = ctx.instanceName || '';
  let currentPath = ctx.initialListing?.currentPath || '';
  let activeFilePath = '';
  let lastSavedContent = '';

  if (instanceSelect) {
    instanceSelect.addEventListener('change', () => {
      if (instanceSelect.value) {
        window.location.href = `/files?instance=${encodeURIComponent(instanceSelect.value)}`;
      }
    });
  }

  function formatSize(bytes) {
    if (!bytes) return '0 B';
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  }

  function getFileIconSvg(entry) {
    if (entry.isDirectory) {
      return '<svg class="file-icon is-dir" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M3 7a2 2 0 0 1 2-2h4.6l2 2H19a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"/></svg>';
    }
    const lower = String(entry.name || '').toLowerCase();
    if (lower === '.env' || lower.endsWith('.env') || lower.endsWith('.conf') || lower.endsWith('.yml') || lower.endsWith('.yaml')) {
      return '<svg class="file-icon is-env" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.6 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.6V4a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z"/></svg>';
    }
    if (/\.(js|mjs|cjs|ts|json|py|sh|ps1|bat|cmd|html|css|ejs)$/.test(lower)) {
      return '<svg class="file-icon is-code" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><polyline points="16 18 22 12 16 6"/><polyline points="8 6 2 12 8 18"/></svg>';
    }
    return '<svg class="file-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z"/><polyline points="14 2 14 8 20 8"/></svg>';
  }

  function renderBreadcrumbs() {
    if (!breadcrumbsEl) return;
    const parts = currentPath ? currentPath.split('/').filter(Boolean) : [];
    const htmlParts = [
      `<button type="button" class="fm-crumb ${parts.length === 0 ? 'current' : ''}" data-fm-crumb="">/</button>`,
    ];
    let acc = '';
    parts.forEach((seg, idx) => {
      acc = acc ? `${acc}/${seg}` : seg;
      const isLast = idx === parts.length - 1;
      htmlParts.push('<span class="fm-crumb-sep">/</span>');
      htmlParts.push(
        `<button type="button" class="fm-crumb ${isLast ? 'current' : ''}" data-fm-crumb="${escapeHtml(acc)}">${escapeHtml(seg)}</button>`
      );
    });
    breadcrumbsEl.innerHTML = htmlParts.join('');
    if (upBtn) upBtn.disabled = parts.length === 0;
  }

  function updateEditorStats() {
    if (!editorTextarea || !editorStatsEl) return;
    if (!activeFilePath) {
      editorStatsEl.textContent = 'UTF-8 · Ctrl+S simpan';
      dirtyBadgeEl?.classList.remove('visible');
      return;
    }
    const val = editorTextarea.value;
    const lines = val ? val.split('\n').length : 0;
    const isDirty = val !== lastSavedContent;
    dirtyBadgeEl?.classList.toggle('visible', isDirty);
    editorStatsEl.textContent = `${lines} baris · ${val.length} karakter · Ctrl+S`;
  }

  function renderListing(data) {
    currentPath = data.currentPath || '';
    renderBreadcrumbs();
    if (!fileListEl) return;

    if (!data.entries || data.entries.length === 0) {
      fileListEl.innerHTML =
        '<div class="empty-state empty-state-compact"><div class="empty-state-desc">Direktori ini kosong. Tarik berkas ke sini untuk mengunggah.</div></div>';
      return;
    }

    fileListEl.innerHTML = data.entries
      .map((entry) => {
        const sizeText = entry.isDirectory ? '' : formatSize(entry.size);
        const encodedPath = encodeURIComponent(entry.path);
        const isActive = !entry.isDirectory && activeFilePath === entry.path;
        return `
          <div class="file-row ${isActive ? 'active' : ''}" role="listitem" data-path="${escapeHtml(entry.path)}" data-dir="${entry.isDirectory}">
            <button type="button" class="file-open-btn"
              data-fm-open="${escapeHtml(entry.path)}" data-is-dir="${entry.isDirectory}" data-editable="${entry.isEditable}">
              ${getFileIconSvg(entry)}
              <span class="file-name">${escapeHtml(entry.name)}</span>
            </button>
            ${sizeText ? `<span class="file-size">${sizeText}</span>` : ''}
            <div class="file-row-actions">
              ${
                !entry.isDirectory
                  ? `<a class="btn btn-ghost btn-icon btn-xs" href="/api/instances/${encodeURIComponent(currentInstance)}/files/download?path=${encodedPath}" title="Unduh ${escapeHtml(entry.name)}" aria-label="Unduh">
                      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>
                    </a>`
                  : ''
              }
              <button type="button" class="btn btn-ghost btn-icon btn-xs" data-fm-rename="${escapeHtml(entry.path)}" data-old-name="${escapeHtml(entry.name)}" title="Ubah nama" aria-label="Ubah nama">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>
              </button>
              <button type="button" class="btn btn-danger-ghost btn-icon btn-xs" data-fm-delete="${escapeHtml(entry.path)}" title="Hapus" aria-label="Hapus">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>
              </button>
            </div>
          </div>
        `;
      })
      .join('');
  }

  async function loadDirectory(relPath = currentPath) {
    if (!currentInstance) return;
    try {
      const res = await apiFetch(
        `/api/instances/${encodeURIComponent(currentInstance)}/files?path=${encodeURIComponent(relPath)}`
      );
      renderListing(res);
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  function highlightActiveRow() {
    if (!fileListEl) return;
    fileListEl.querySelectorAll('.file-row').forEach((row) => {
      row.classList.toggle('active', row.getAttribute('data-path') === activeFilePath);
    });
  }

  async function openFile(relPath) {
    try {
      const res = await apiFetch(
        `/api/instances/${encodeURIComponent(currentInstance)}/files/content?path=${encodeURIComponent(relPath)}`
      );
      activeFilePath = res.file.path;
      lastSavedContent = res.file.content;
      if (editorNameEl) editorNameEl.textContent = res.file.name;
      if (editorMetaEl) editorMetaEl.textContent = `/${res.file.path} · ${formatSize(res.file.size)}`;
      if (editorTextarea) {
        editorTextarea.value = res.file.content;
        editorTextarea.disabled = false;
      }
      if (saveFileBtn) saveFileBtn.disabled = false;
      highlightActiveRow();
      updateEditorStats();
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  async function saveActiveFile() {
    if (!activeFilePath || !editorTextarea || saveFileBtn?.disabled) return;
    try {
      if (saveFileBtn) saveFileBtn.disabled = true;
      const res = await apiFetch(`/api/instances/${encodeURIComponent(currentInstance)}/files/content`, {
        method: 'PUT',
        body: JSON.stringify({ path: activeFilePath, content: editorTextarea.value }),
      });
      lastSavedContent = editorTextarea.value;
      updateEditorStats();
      showToast(res.message);
      await loadDirectory(currentPath);
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      if (saveFileBtn) saveFileBtn.disabled = false;
    }
  }

  async function uploadFiles(fileList) {
    if (!fileList || fileList.length === 0) return;
    const formData = new FormData();
    formData.append('path', currentPath);
    for (const f of fileList) {
      formData.append('files', f);
    }
    try {
      const res = await apiFetch(`/api/instances/${encodeURIComponent(currentInstance)}/files/upload`, {
        method: 'POST',
        body: formData,
      });
      showToast(res.message);
      await loadDirectory(currentPath);
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  if (ctx.initialListing && currentInstance) {
    renderListing(ctx.initialListing);
  }

  breadcrumbsEl?.addEventListener('click', (e) => {
    const crumb = e.target.closest('[data-fm-crumb]');
    if (!crumb) return;
    loadDirectory(crumb.getAttribute('data-fm-crumb') || '');
  });

  fileListEl?.addEventListener('click', async (e) => {
    const openTarget = e.target.closest('[data-fm-open]');
    if (openTarget) {
      const targetPath = openTarget.getAttribute('data-fm-open');
      const isDir = openTarget.getAttribute('data-is-dir') === 'true';
      if (isDir) {
        await loadDirectory(targetPath);
      } else {
        await openFile(targetPath);
      }
      return;
    }

    const renameTarget = e.target.closest('[data-fm-rename]');
    if (renameTarget) {
      const targetPath = renameTarget.getAttribute('data-fm-rename');
      const oldName = renameTarget.getAttribute('data-old-name');
      const newName = await prompt({
        title: 'Ubah Nama',
        description: `Ubah nama item "${oldName}" di direktori ini.`,
        inputLabel: 'Nama Baru',
        defaultValue: oldName,
        confirmLabel: 'Simpan Nama',
      });
      if (!newName || newName === oldName) return;
      try {
        const res = await apiFetch(`/api/instances/${encodeURIComponent(currentInstance)}/files/rename`, {
          method: 'POST',
          body: JSON.stringify({ path: targetPath, newName }),
        });
        showToast(res.message);
        await loadDirectory(currentPath);
      } catch (err) {
        showToast(err.message, 'error');
      }
      return;
    }

    const delTarget = e.target.closest('[data-fm-delete]');
    if (delTarget) {
      const targetPath = delTarget.getAttribute('data-fm-delete');
      const ok = await confirm({
        title: 'Hapus Item?',
        description: `Item "${targetPath}" akan dihapus permanen dari instance.`,
        confirmLabel: 'Hapus',
        confirmVariant: 'btn-danger',
      });
      if (!ok) return;
      try {
        const res = await apiFetch(
          `/api/instances/${encodeURIComponent(currentInstance)}/files?path=${encodeURIComponent(targetPath)}`,
          { method: 'DELETE' }
        );
        showToast(res.message);
        if (activeFilePath === targetPath && editorTextarea) {
          activeFilePath = '';
          lastSavedContent = '';
          editorTextarea.value = '';
          editorTextarea.disabled = true;
          if (saveFileBtn) saveFileBtn.disabled = true;
          if (editorNameEl) editorNameEl.textContent = 'Pilih berkas untuk diedit';
          if (editorMetaEl) editorMetaEl.textContent = 'Siap · Sandbox aktif';
          updateEditorStats();
        }
        await loadDirectory(currentPath);
      } catch (err) {
        showToast(err.message, 'error');
      }
    }
  });

  upBtn?.addEventListener('click', () => {
    if (!currentPath) return;
    const parts = currentPath.split('/').filter(Boolean);
    parts.pop();
    loadDirectory(parts.join('/'));
  });

  saveFileBtn?.addEventListener('click', saveActiveFile);

  editorTextarea?.addEventListener('input', updateEditorStats);
  editorTextarea?.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
      e.preventDefault();
      saveActiveFile();
      return;
    }
    if (e.key === 'Tab') {
      e.preventDefault();
      const start = editorTextarea.selectionStart;
      const end = editorTextarea.selectionEnd;
      editorTextarea.value = `${editorTextarea.value.slice(0, start)}  ${editorTextarea.value.slice(end)}`;
      editorTextarea.selectionStart = editorTextarea.selectionEnd = start + 2;
      updateEditorStats();
    }
  });

  newFileBtn?.addEventListener('click', async () => {
    const fileName = await prompt({
      title: 'Buat Berkas Baru',
      description: `Berkas akan dibuat di /${currentPath || ''}`,
      inputLabel: 'Nama Berkas',
      placeholder: 'config.json',
      confirmLabel: 'Buat Berkas',
    });
    if (!fileName) return;
    const targetPath = currentPath ? `${currentPath}/${fileName}` : fileName;
    try {
      await apiFetch(`/api/instances/${encodeURIComponent(currentInstance)}/files/content`, {
        method: 'PUT',
        body: JSON.stringify({ path: targetPath, content: '' }),
      });
      showToast(`File "${fileName}" dibuat.`);
      await loadDirectory(currentPath);
      await openFile(targetPath);
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  newFolderBtn?.addEventListener('click', async () => {
    const folderName = await prompt({
      title: 'Buat Folder Baru',
      description: `Folder akan dibuat di /${currentPath || ''}`,
      inputLabel: 'Nama Folder',
      placeholder: 'src',
      confirmLabel: 'Buat Folder',
    });
    if (!folderName) return;
    const targetPath = currentPath ? `${currentPath}/${folderName}` : folderName;
    try {
      const res = await apiFetch(`/api/instances/${encodeURIComponent(currentInstance)}/files/mkdir`, {
        method: 'POST',
        body: JSON.stringify({ path: targetPath }),
      });
      showToast(res.message);
      await loadDirectory(currentPath);
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  uploadInput?.addEventListener('change', async () => {
    await uploadFiles(uploadInput.files);
    uploadInput.value = '';
  });

  // Drag-and-drop upload on explorer pane
  if (explorerPane) {
    ['dragenter', 'dragover'].forEach((evt) => {
      explorerPane.addEventListener(evt, (e) => {
        e.preventDefault();
        explorerPane.classList.add('drag-over');
      });
    });
    ['dragleave', 'drop'].forEach((evt) => {
      explorerPane.addEventListener(evt, (e) => {
        e.preventDefault();
        explorerPane.classList.remove('drag-over');
      });
    });
    explorerPane.addEventListener('drop', async (e) => {
      const files = e.dataTransfer?.files;
      if (files && files.length > 0) {
        await uploadFiles(files);
      }
    });
  }
});
