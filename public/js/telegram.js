document.addEventListener('DOMContentLoaded', () => {
  const { socket, apiFetch, showToast, escapeHtml, confirm, copyText } = window.NusaApp;

  const botsDataEl = document.getElementById('initialTelegramBots');
  const defaultCmdsEl = document.getElementById('initialTelegramCommands');
  let botsCache = [];
  let defaultCommands = [];
  try {
    botsCache = JSON.parse(botsDataEl?.textContent || '[]');
    defaultCommands = JSON.parse(defaultCmdsEl?.textContent || '[]');
  } catch (_) {
    botsCache = [];
  }

  const activeBotSelect = document.getElementById('tgActiveBotSelect');
  const tabsWrap = document.getElementById('tgWorkspaceTabs');
  const botsListEl = document.getElementById('tgBotsList');

  function getActiveBotId() {
    return activeBotSelect?.value || '';
  }

  // =========================================================================
  // 1. TAB SWITCHING (ACCESSIBLE ARIA TABS)
  // =========================================================================
  const tabMap = {
    bots: document.getElementById('tgTabBots'),
    studio: document.getElementById('tgTabStudio'),
    schema: document.getElementById('tgTabSchema'),
    automation: document.getElementById('tgTabAutomation'),
    alerts: document.getElementById('tgTabAlerts'),
  };

  let schemaLoaded = false;

  function activateTab(tabKey) {
    Object.entries(tabMap).forEach(([k, panel]) => {
      if (!panel) return;
      panel.classList.toggle('is-hidden', k !== tabKey);
    });
    tabsWrap?.querySelectorAll('[data-tg-tab]').forEach((btn) => {
      const isActive = btn.getAttribute('data-tg-tab') === tabKey;
      btn.classList.toggle('active', isActive);
      btn.setAttribute('aria-selected', String(isActive));
    });
    if (tabKey === 'schema' && !schemaLoaded) {
      schemaLoaded = true;
      loadSchemaItems();
    }
    if (tabKey === 'automation') {
      loadUpdates();
      loadPeers();
      loadRules();
    }
  }

  tabsWrap?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-tg-tab]');
    if (!btn) return;
    activateTab(btn.getAttribute('data-tg-tab'));
  });

  activeBotSelect?.addEventListener('change', () => {
    if (!tabMap.automation?.classList.contains('is-hidden')) {
      loadUpdates();
      loadPeers();
      loadRules();
    }
  });

  // =========================================================================
  // 2. BOT FORM & LIFECYCLE MANAGEMENT
  // =========================================================================
  const botForm = document.getElementById('tgBotForm');
  const protocolSel = document.getElementById('tgBotProtocol');
  const mtprotoCredsGroup = document.getElementById('tgMtprotoCredsGroup');
  const dcGroup = document.getElementById('tgDcGroup');
  const transportGroup = document.getElementById('tgTransportGroup');
  const apiBaseUrlGroup = document.getElementById('tgApiBaseUrlGroup');
  const editBotIdInput = document.getElementById('tgEditBotId');
  const botFormTitle = document.getElementById('tgBotFormTitle');
  const botSubmitBtn = document.getElementById('tgBotSubmitBtn');
  const cancelEditBtn = document.getElementById('tgCancelEditBotBtn');

  function syncProtocolFields() {
    const isMtproto = protocolSel?.value !== 'bot-api';
    mtprotoCredsGroup?.classList.toggle('is-hidden', !isMtproto);
    dcGroup?.classList.toggle('is-hidden', !isMtproto);
    transportGroup?.classList.toggle('is-hidden', !isMtproto);
    apiBaseUrlGroup?.classList.toggle('is-hidden', isMtproto);
  }
  protocolSel?.addEventListener('change', syncProtocolFields);
  syncProtocolFields();

  function resetBotForm() {
    if (!botForm) return;
    botForm.reset();
    editBotIdInput.value = '';
    document.getElementById('tgBotName').disabled = false;
    botFormTitle.textContent = 'Tambah Telegram Bot';
    botSubmitBtn.textContent = 'Simpan Konfigurasi Bot';
    cancelEditBtn?.classList.add('is-hidden');
    syncProtocolFields();
  }

  cancelEditBtn?.addEventListener('click', resetBotForm);

  function loadBotIntoForm(bot) {
    if (!bot) return;
    editBotIdInput.value = String(bot.id);
    const nameEl = document.getElementById('tgBotName');
    nameEl.value = bot.name;
    nameEl.disabled = true;
    document.getElementById('tgBotDisplayName').value = bot.display_name || '';
    protocolSel.value = bot.protocol || 'mtproto';
    document.getElementById('tgBotDc').value = String(bot.dc_id || 2);
    document.getElementById('tgBotApiId').value = bot.api_id ? String(bot.api_id) : '';
    document.getElementById('tgBotApiHash').value = '';
    document.getElementById('tgBotToken').value = '';
    document.getElementById('tgBotTransport').value = bot.transport_mode || 'intermediate';
    document.getElementById('tgProxySecret').value = '';
    document.getElementById('tgApiBaseUrl').value = bot.api_base_url || 'https://api.telegram.org';
    document.getElementById('tgAllowedChatIds').value = bot.allowed_chat_ids || '';
    document.getElementById('tgControlEnabled').checked = Boolean(bot.control_enabled);
    document.getElementById('tgAutoStart').checked = Boolean(bot.auto_start);
    document.getElementById('tgTestMode').checked = Boolean(bot.test_mode);
    document.getElementById('tgAllowShellExec').checked = Boolean(bot.allow_shell_exec);
    botFormTitle.textContent = `Edit Bot: ${bot.name}`;
    botSubmitBtn.textContent = 'Perbarui Konfigurasi Bot';
    cancelEditBtn?.classList.remove('is-hidden');
    syncProtocolFields();
    document.getElementById('tgBotDisplayName')?.focus();
  }

  botForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const editId = editBotIdInput.value.trim();
    const payload = {
      name: document.getElementById('tgBotName').value.trim(),
      displayName: document.getElementById('tgBotDisplayName').value.trim(),
      protocol: protocolSel.value,
      dcId: Number(document.getElementById('tgBotDc').value || 2),
      apiId: Number(document.getElementById('tgBotApiId').value || 0),
      apiHash: document.getElementById('tgBotApiHash').value.trim(),
      botToken: document.getElementById('tgBotToken').value.trim(),
      transportMode: document.getElementById('tgBotTransport').value,
      proxySecret: document.getElementById('tgProxySecret').value.trim(),
      apiBaseUrl: document.getElementById('tgApiBaseUrl').value.trim(),
      allowedChatIds: document.getElementById('tgAllowedChatIds').value.trim(),
      controlEnabled: document.getElementById('tgControlEnabled').checked,
      autoStart: document.getElementById('tgAutoStart').checked,
      testMode: document.getElementById('tgTestMode').checked,
      allowShellExec: document.getElementById('tgAllowShellExec').checked,
    };

    try {
      botSubmitBtn.disabled = true;
      const url = editId ? `/api/telegram/bots/${editId}` : '/api/telegram/bots';
      const method = editId ? 'PUT' : 'POST';
      const res = await apiFetch(url, { method, body: JSON.stringify(payload) });
      showToast(res.message);
      setTimeout(() => window.location.reload(), 400);
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      botSubmitBtn.disabled = false;
    }
  });

  function renderBotCard(b) {
    const isRunning = b.status === 'running';
    const badgeCls = isRunning ? 'running' : b.status === 'error' ? 'errored' : 'stopped';
    const protoLabel = b.protocol === 'mtproto' ? `MTProto · DC${b.dc_id}` : 'HTTP Bot API';
    const logLines = b.logs && b.logs.length
      ? b.logs.slice(-6).map((l) => `[${l.level}] ${l.message}`).join('\n')
      : 'Siap menerima koneksi MTProto 2.0 / Bot API...';

    return `
      <div class="tunnel-head">
        <div class="toolbar-left">
          <strong class="mono">${escapeHtml(b.display_name)}</strong>
          <span class="tag mono">${escapeHtml(protoLabel)}</span>
          ${b.bot_username ? `<span class="tag mono">@${escapeHtml(b.bot_username)}</span>` : ''}
        </div>
        <span class="status-badge status-${badgeCls}">
          <span class="status-dot"></span>${escapeHtml(b.status)}
        </span>
      </div>
      <div class="tg-meta-row">
        <span class="subtle-text mono">Slug: ${escapeHtml(b.name)}</span>
        <span class="subtle-text mono">Transport: ${escapeHtml(b.transport_mode)}</span>
        ${b.bot_user_id ? `<span class="subtle-text mono tabular">Bot ID: ${escapeHtml(b.bot_user_id)}</span>` : ''}
        ${b.runtime?.authKeyIdHex ? `<span class="subtle-text mono">Key: ${escapeHtml(b.runtime.authKeyIdHex)}</span>` : ''}
        ${b.runtime?.stats?.lastPingMs != null ? `<span class="subtle-text mono tabular">Ping: ${b.runtime.stats.lastPingMs}ms</span>` : ''}
        ${b.control_enabled ? '<span class="tag">VPS Control</span>' : ''}
        ${b.test_mode ? '<span class="tag">Test DC</span>' : ''}
        ${b.allow_shell_exec ? '<span class="tag">/exec Aktif</span>' : ''}
      </div>
      ${b.last_error ? `<div class="form-error-text mono">${escapeHtml(b.last_error)}</div>` : ''}
      <div class="page-toolbar">
        <div class="btn-group">
          <button type="button" class="btn ${isRunning ? 'btn-secondary' : 'btn-success'} btn-xs" data-bot-action="start" data-id="${b.id}">Start</button>
          <button type="button" class="btn btn-secondary btn-xs" data-bot-action="restart" data-id="${b.id}">Restart</button>
          <button type="button" class="btn ${isRunning ? 'btn-warning' : 'btn-secondary'} btn-xs" data-bot-action="stop" data-id="${b.id}">Stop</button>
        </div>
        <div class="btn-group">
          <button type="button" class="btn btn-tonal btn-xs" data-bot-action="edit" data-id="${b.id}">Edit</button>
          ${b.protocol === 'mtproto' ? `<button type="button" class="btn btn-secondary btn-xs" data-bot-action="clear-session" data-id="${b.id}">Reset Key</button>` : ''}
          <button type="button" class="btn btn-danger-ghost btn-xs" data-bot-action="delete" data-id="${b.id}">Hapus</button>
        </div>
      </div>
      <div class="tg-log-box" data-bot-logs="${b.id}">${escapeHtml(logLines)}</div>
    `;
  }

  function updateBotCardInDom(bot) {
    if (!bot) return;
    const idx = botsCache.findIndex((x) => x.id === bot.id);
    if (idx >= 0) botsCache[idx] = bot;
    else botsCache.unshift(bot);

    const card = botsListEl?.querySelector(`[data-bot-id="${bot.id}"]`);
    if (card) {
      card.innerHTML = renderBotCard(bot);
    }

    const running = botsCache.filter((b) => b.status === 'running').length;
    const kpiEl = document.getElementById('tgKpiActiveBots');
    if (kpiEl) kpiEl.textContent = `${running} / ${botsCache.length}`;
  }

  botsListEl?.addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-bot-action]');
    if (!btn) return;
    const action = btn.getAttribute('data-bot-action');
    const id = Number(btn.getAttribute('data-id'));
    if (!action || !id) return;

    if (action === 'edit') {
      const bot = botsCache.find((b) => b.id === id);
      loadBotIntoForm(bot);
      return;
    }

    if (action === 'delete') {
      const ok = await confirm({
        title: 'Hapus Bot Telegram?',
        description: 'Koneksi bot akan diputus dan seluruh session MTProto, peer cache, serta aturan bot ini akan dihapus permanen.',
        confirmLabel: 'Hapus Permanen',
        confirmVariant: 'btn-danger',
      });
      if (!ok) return;
      try {
        const res = await apiFetch(`/api/telegram/bots/${id}`, { method: 'DELETE' });
        showToast(res.message);
        setTimeout(() => window.location.reload(), 300);
      } catch (err) {
        showToast(err.message, 'error');
      }
      return;
    }

    if (action === 'clear-session') {
      const ok = await confirm({
        title: 'Reset Auth Key & Session MTProto?',
        description: 'Bot akan membuat Auth Key 2048-bit baru melalui handshake Diffie-Hellman saat dijalankan kembali.',
        confirmLabel: 'Reset Session',
        confirmVariant: 'btn-warning',
      });
      if (!ok) return;
      try {
        const res = await apiFetch(`/api/telegram/bots/${id}/clear-session`, { method: 'POST', body: '{}' });
        showToast(res.message);
      } catch (err) {
        showToast(err.message, 'error');
      }
      return;
    }

    try {
      btn.disabled = true;
      const res = await apiFetch(`/api/telegram/bots/${id}/${action}`, { method: 'POST', body: '{}' });
      showToast(res.message);
      if (res.bot) updateBotCardInDom(res.bot);
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      btn.disabled = false;
    }
  });

  // =========================================================================
  // 3. STUDIO: MESSAGING, MEDIA, INTERACTIVE, COMMANDS, PROFILE, CHAT ADMIN
  // =========================================================================
  const studioOut = document.getElementById('tgStudioOutput');
  function writeStudioOutput(obj) {
    if (!studioOut) return;
    studioOut.textContent = typeof obj === 'string' ? obj : JSON.stringify(obj, null, 2);
  }

  document.getElementById('tgInsertKeyboardSampleBtn')?.addEventListener('click', () => {
    const el = document.getElementById('tgMsgReplyMarkup');
    if (el) {
      el.value = JSON.stringify(
        {
          inline_keyboard: [
            [
              { text: '📊 Status Server', callback_data: 'nusa:status' },
              { text: '📋 Salin ID', copy_text: 'NUSASERVER-MTPROTO-L225' },
            ],
            [{ text: '📘 Telegram API Docs', url: 'https://core.telegram.org/api' }],
          ],
        },
        null,
        2
      );
    }
  });

  document.getElementById('tgPreviewEntitiesBtn')?.addEventListener('click', async () => {
    const text = document.getElementById('tgMsgText')?.value || '';
    const parseMode = document.getElementById('tgMsgParseMode')?.value || 'HTML';
    try {
      const res = await apiFetch('/api/telegram/tools/parse-entities', {
        method: 'POST',
        body: JSON.stringify({ text, parseMode }),
      });
      document.getElementById('tgEntityPreviewWrap')?.classList.remove('is-hidden');
      document.getElementById('tgEntityPreviewHtml').innerHTML = res.previewHtml || '';
      document.getElementById('tgEntityPreviewJson').textContent = JSON.stringify(res.entities, null, 2);
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  document.getElementById('tgSendMessageForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const botId = getActiveBotId();
    if (!botId) return showToast('Tambahkan dan pilih bot aktif terlebih dahulu.', 'error');
    try {
      const res = await apiFetch(`/api/telegram/bots/${botId}/send-message`, {
        method: 'POST',
        body: JSON.stringify({
          chatId: document.getElementById('tgMsgChatId').value.trim(),
          text: document.getElementById('tgMsgText').value,
          parseMode: document.getElementById('tgMsgParseMode').value,
          replyToMsgId: document.getElementById('tgMsgReplyId').value || undefined,
          scheduleDate: document.getElementById('tgMsgSchedule').value || undefined,
          businessConnectionId: document.getElementById('tgMsgBusinessId').value.trim() || undefined,
          replyMarkup: document.getElementById('tgMsgReplyMarkup').value.trim() || undefined,
          silent: document.getElementById('tgMsgSilent').checked,
          noWebpage: document.getElementById('tgMsgNoWebpage').checked,
          noforwards: document.getElementById('tgMsgProtect').checked,
        }),
      });
      showToast(res.message);
      writeStudioOutput(res.result);
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  document.getElementById('tgSendMediaForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const botId = getActiveBotId();
    if (!botId) return showToast('Tambahkan dan pilih bot aktif terlebih dahulu.', 'error');
    const fd = new FormData();
    fd.append('chatId', document.getElementById('tgMediaChatId').value.trim());
    fd.append('mediaType', document.getElementById('tgMediaType').value);
    fd.append('mediaUrl', document.getElementById('tgMediaUrl').value.trim());
    fd.append('caption', document.getElementById('tgMediaCaption').value);
    fd.append('spoiler', String(document.getElementById('tgMediaSpoiler').checked));
    const fileInput = document.getElementById('tgMediaFile');
    if (fileInput?.files?.[0]) {
      fd.append('file', fileInput.files[0]);
    }
    try {
      const res = await apiFetch(`/api/telegram/bots/${botId}/send-media`, { method: 'POST', body: fd });
      showToast(res.message);
      writeStudioOutput(res.result);
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  // Interactive Feature Templates
  const interactiveSamples = {
    poll: { question: 'Bagaimana performa NusaServer hari ini?', answers: ['Sangat Cepat', 'Stabil', 'Perlu Optimasi'], quiz: false, multiple_choice: false, public_voters: true },
    checklist: { title: 'Checklist Deploy Mini-VPS', items: ['Aktifkan Wake-Lock', 'Cek Port & .env', 'Start PM2 Instance'], others_can_append: true, others_can_complete: true },
    dice: { emoticon: '🎲' },
    location: { lat: -6.2088, long: 106.8456, period: 0 },
    venue: { lat: -6.2088, long: 106.8456, title: 'NusaServer HQ', address: 'Jakarta, Indonesia' },
    contact: { phone_number: '+6281234567890', first_name: 'Admin', last_name: 'NusaServer' },
    invoice: { title: 'Donasi NusaServer', description: 'Dukungan pengembangan self-hosted panel', payload: 'donate-01', currency: 'XTR', prices: [{ label: '10 Stars', amount: 10 }] },
    ai_draft: { random_id: String(Date.now()), text: 'Sedang memproses analisis telemetri server secara real-time...' },
    typing: { action: 'typing' },
    reaction: { message_id: 1, reactions: ['🔥'] },
    pin: { message_id: 1 },
    delete: { message_ids: [1] },
  };

  const interKindSel = document.getElementById('tgInterKind');
  const interPayloadEl = document.getElementById('tgInterPayload');
  function syncInteractiveTemplate() {
    if (!interKindSel || !interPayloadEl) return;
    interPayloadEl.value = JSON.stringify(interactiveSamples[interKindSel.value] || {}, null, 2);
  }
  interKindSel?.addEventListener('change', syncInteractiveTemplate);
  syncInteractiveTemplate();

  document.getElementById('tgInteractiveForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const botId = getActiveBotId();
    if (!botId) return showToast('Pilih bot aktif terlebih dahulu.', 'error');
    try {
      const payload = JSON.parse(interPayloadEl.value || '{}');
      const res = await apiFetch(`/api/telegram/bots/${botId}/interactive`, {
        method: 'POST',
        body: JSON.stringify({
          chatId: document.getElementById('tgInterChatId').value.trim(),
          kind: interKindSel.value,
          payload,
        }),
      });
      showToast(res.message);
      writeStudioOutput(res.result);
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  // Bot Commands & Profile Info
  document.getElementById('tgSyncDefaultCommandsBtn')?.addEventListener('click', async () => {
    const botId = getActiveBotId();
    if (!botId) return showToast('Pilih bot aktif terlebih dahulu.', 'error');
    try {
      const res = await apiFetch(`/api/telegram/bots/${botId}/commands`, {
        method: 'POST',
        body: JSON.stringify({ commands: defaultCommands, scope: 'default', lang_code: '' }),
      });
      showToast(res.message);
      writeStudioOutput(res.result);
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  document.getElementById('tgBotCommandsForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const botId = getActiveBotId();
    if (!botId) return showToast('Pilih bot aktif terlebih dahulu.', 'error');
    try {
      const commands = JSON.parse(document.getElementById('tgCmdJson').value || '[]');
      const res = await apiFetch(`/api/telegram/bots/${botId}/commands`, {
        method: 'POST',
        body: JSON.stringify({
          commands,
          scope: document.getElementById('tgCmdScope').value,
          lang_code: document.getElementById('tgCmdLang').value.trim(),
        }),
      });
      showToast(res.message);
      writeStudioOutput(res.result);
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  document.getElementById('tgLoadCommandsBtn')?.addEventListener('click', async () => {
    const botId = getActiveBotId();
    if (!botId) return showToast('Pilih bot aktif terlebih dahulu.', 'error');
    try {
      const scope = encodeURIComponent(document.getElementById('tgCmdScope').value);
      const lang = encodeURIComponent(document.getElementById('tgCmdLang').value.trim());
      const res = await apiFetch(`/api/telegram/bots/${botId}/commands?scope=${scope}&lang_code=${lang}`);
      document.getElementById('tgCmdJson').value = JSON.stringify(res.commands || [], null, 2);
      showToast('Daftar commands berhasil dimuat dari Telegram.');
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  document.getElementById('tgResetCommandsBtn')?.addEventListener('click', async () => {
    const botId = getActiveBotId();
    if (!botId) return showToast('Pilih bot aktif terlebih dahulu.', 'error');
    try {
      const res = await apiFetch(`/api/telegram/bots/${botId}/commands`, {
        method: 'DELETE',
        body: JSON.stringify({
          scope: document.getElementById('tgCmdScope').value,
          lang_code: document.getElementById('tgCmdLang').value.trim(),
        }),
      });
      showToast(res.message);
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  const menuTypeSel = document.getElementById('tgMenuType');
  const menuWebAppFields = document.getElementById('tgMenuWebAppFields');
  menuTypeSel?.addEventListener('change', () => {
    menuWebAppFields?.classList.toggle('is-hidden', menuTypeSel.value !== 'webapp');
  });

  document.getElementById('tgBotInfoForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const botId = getActiveBotId();
    if (!botId) return showToast('Pilih bot aktif terlebih dahulu.', 'error');
    const body = {
      name: document.getElementById('tgInfoName').value.trim() || undefined,
      about: document.getElementById('tgInfoAbout').value.trim() || undefined,
      description: document.getElementById('tgInfoDesc').value.trim() || undefined,
    };
    const mt = menuTypeSel?.value;
    if (mt === 'default' || mt === 'commands') body.menuButton = { type: mt };
    else if (mt === 'webapp') {
      body.menuButton = {
        text: document.getElementById('tgMenuText').value.trim() || 'Open App',
        url: document.getElementById('tgMenuUrl').value.trim(),
      };
    }
    try {
      const res = await apiFetch(`/api/telegram/bots/${botId}/bot-info`, { method: 'POST', body: JSON.stringify(body) });
      showToast(res.message);
      writeStudioOutput(res.result);
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  document.getElementById('tgChatAdminForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const botId = getActiveBotId();
    if (!botId) return showToast('Pilih bot aktif terlebih dahulu.', 'error');
    const action = document.getElementById('tgAdminAction').value;
    const chatId = document.getElementById('tgAdminChatId').value.trim();
    const userId = document.getElementById('tgAdminUserId').value.trim();
    try {
      const payload = JSON.parse(document.getElementById('tgAdminPayload').value || '{}');
      if (action.startsWith('stars:')) {
        const starAction = action.slice(6);
        const res = await apiFetch(`/api/telegram/bots/${botId}/stars`, {
          method: 'POST',
          body: JSON.stringify({ action: starAction, peerId: chatId || 'me', userId, ...payload }),
        });
        showToast(`Telegram Stars (${starAction}) OK.`);
        writeStudioOutput(res.result);
      } else {
        const res = await apiFetch(`/api/telegram/bots/${botId}/chat-admin`, {
          method: 'POST',
          body: JSON.stringify({ action, chatId, userId, payload }),
        });
        showToast(res.message);
        writeStudioOutput(res.result);
      }
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  // =========================================================================
  // 4. TL-SCHEMA LAYER 225 EXPLORER & LIVE RPC CONSOLE
  // =========================================================================
  const schemaSearchInput = document.getElementById('tgSchemaSearch');
  const schemaKindSel = document.getElementById('tgSchemaKind');
  const schemaNsSel = document.getElementById('tgSchemaNamespace');
  const schemaListEl = document.getElementById('tgSchemaList');
  const schemaPagerInfo = document.getElementById('tgSchemaPagerInfo');
  let schemaOffset = 0;
  let schemaTotal = 0;
  let selectedSchemaItem = null;
  let schemaSearchTimer = null;

  async function loadSchemaItems() {
    if (!schemaListEl) return;
    const params = new URLSearchParams({
      q: schemaSearchInput?.value || '',
      kind: schemaKindSel?.value || 'method',
      namespace: schemaNsSel?.value || '',
      limit: '40',
      offset: String(schemaOffset),
    });
    try {
      const res = await apiFetch(`/api/telegram/schema?${params.toString()}`);
      schemaTotal = res.total || 0;
      const items = res.items || [];
      if (items.length === 0) {
        schemaListEl.innerHTML = '<div class="subtle-text">Tidak ada definisi TL-Schema yang cocok.</div>';
      } else {
        schemaListEl.innerHTML = items
          .map(
            (item) => `
          <button type="button" class="tg-schema-item ${selectedSchemaItem?.name === item.name ? 'active' : ''}" data-schema-name="${escapeHtml(item.name)}" role="option">
            <div class="tg-schema-head">
              <span class="tg-schema-name">${escapeHtml(item.name)}</span>
              <span class="tag mono">${escapeHtml(item.hexId)}</span>
            </div>
            <div class="tg-schema-sig">${escapeHtml(item.signature)}</div>
          </button>`
          )
          .join('');
      }
      const start = schemaTotal === 0 ? 0 : schemaOffset + 1;
      const end = Math.min(schemaTotal, schemaOffset + items.length);
      if (schemaPagerInfo) {
        schemaPagerInfo.textContent = `${start}–${end} dari ${schemaTotal} (Layer ${res.layer})`;
      }
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  schemaSearchInput?.addEventListener('input', () => {
    clearTimeout(schemaSearchTimer);
    schemaSearchTimer = setTimeout(() => {
      schemaOffset = 0;
      loadSchemaItems();
    }, 200);
  });
  schemaKindSel?.addEventListener('change', () => {
    schemaOffset = 0;
    loadSchemaItems();
  });
  schemaNsSel?.addEventListener('change', () => {
    schemaOffset = 0;
    loadSchemaItems();
  });
  document.getElementById('tgSchemaPrevBtn')?.addEventListener('click', () => {
    schemaOffset = Math.max(0, schemaOffset - 40);
    loadSchemaItems();
  });
  document.getElementById('tgSchemaNextBtn')?.addEventListener('click', () => {
    if (schemaOffset + 40 < schemaTotal) {
      schemaOffset += 40;
      loadSchemaItems();
    }
  });

  schemaListEl?.addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-schema-name]');
    if (!btn) return;
    const name = btn.getAttribute('data-schema-name');
    try {
      const res = await apiFetch(`/api/telegram/schema/item/${encodeURIComponent(name)}`);
      selectedSchemaItem = res.item;
      schemaListEl.querySelectorAll('.tg-schema-item').forEach((el) => {
        el.classList.toggle('active', el.getAttribute('data-schema-name') === name);
      });
      document.getElementById('tgInspName').textContent = selectedSchemaItem.name;
      document.getElementById('tgInspId').textContent = `${selectedSchemaItem.hexId} · ${selectedSchemaItem.kind}`;
      const paramSummary = (selectedSchemaItem.params || [])
        .map((p) => `  - ${p.name}: ${p.rawType}${p.isOptional ? ' (opsional)' : ''}`)
        .join('\n');
      document.getElementById('tgInspSignature').textContent =
        `${selectedSchemaItem.signature}\n\nReturn Type: ${selectedSchemaItem.type}` +
        (selectedSchemaItem.returnConstructors?.length
          ? `\nConstructors: ${selectedSchemaItem.returnConstructors.slice(0, 10).join(', ')}`
          : '') +
        (paramSummary ? `\n\nParameters:\n${paramSummary}` : '');

      if (selectedSchemaItem.kind === 'method') {
        document.getElementById('tgRpcMethod').value = selectedSchemaItem.name;
        document.getElementById('tgRpcParams').value = JSON.stringify(selectedSchemaItem.sampleParams || {}, null, 2);
      }
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  document.getElementById('tgRpcFillRequiredBtn')?.addEventListener('click', () => {
    if (!selectedSchemaItem) return;
    document.getElementById('tgRpcParams').value = JSON.stringify(selectedSchemaItem.sampleParams || {}, null, 2);
  });

  document.getElementById('tgRpcFillFullBtn')?.addEventListener('click', () => {
    if (!selectedSchemaItem) return;
    document.getElementById('tgRpcParams').value = JSON.stringify(selectedSchemaItem.fullSampleParams || {}, null, 2);
  });

  document.getElementById('tgRpcForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const botId = getActiveBotId();
    if (!botId) return showToast('Tambahkan dan jalankan bot terlebih dahulu.', 'error');
    const execBtn = document.getElementById('tgRpcExecuteBtn');
    try {
      execBtn.disabled = true;
      const method = document.getElementById('tgRpcMethod').value.trim();
      const params = JSON.parse(document.getElementById('tgRpcParams').value || '{}');
      const res = await apiFetch(`/api/telegram/bots/${botId}/rpc`, {
        method: 'POST',
        body: JSON.stringify({
          method,
          params,
          businessConnectionId: document.getElementById('tgRpcBusinessId').value.trim() || undefined,
          withoutUpdates: document.getElementById('tgRpcWithoutUpdates').checked,
        }),
      });
      document.getElementById('tgRpcTiming').textContent = `(${res.elapsedMs} ms · ${res.protocol})`;
      document.getElementById('tgRpcOutput').textContent = JSON.stringify(res.result, null, 2);
      showToast(`RPC ${method} berhasil (${res.elapsedMs}ms).`);
    } catch (err) {
      document.getElementById('tgRpcOutput').textContent = `ERROR: ${err.message}`;
      showToast(err.message, 'error');
    } finally {
      execBtn.disabled = false;
    }
  });

  document.getElementById('tgRpcCopyBtn')?.addEventListener('click', () => {
    copyText(document.getElementById('tgRpcOutput')?.textContent || '');
  });

  document.getElementById('tgSyncSchemaBtn')?.addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    try {
      btn.disabled = true;
      btn.textContent = 'Menyinkronkan...';
      const res = await apiFetch('/api/telegram/schema/sync', { method: 'POST', body: '{}' });
      showToast(res.message);
      if (res.stats) {
        document.getElementById('tgKpiLayer').textContent = `L${res.stats.layer}`;
        document.getElementById('tgKpiSchemaCounts').textContent =
          `${res.stats.counts.apiConstructors} Constructors · ${res.stats.counts.namespaces} NS`;
        btn.textContent = `Sync Layer ${res.stats.layer}`;
      }
      if (schemaLoaded) loadSchemaItems();
    } catch (err) {
      showToast(err.message, 'error');
      btn.textContent = 'Sync Schema';
    } finally {
      btn.disabled = false;
    }
  });

  // =========================================================================
  // 5. LIVE UPDATES, PEERS DB, RULES & WEBHOOK
  // =========================================================================
  async function loadUpdates() {
    const botId = getActiveBotId();
    const listEl = document.getElementById('tgUpdatesList');
    if (!botId || !listEl) return;
    try {
      const res = await apiFetch(`/api/telegram/bots/${botId}/updates?limit=50`);
      const items = res.updates || [];
      if (items.length === 0) {
        listEl.innerHTML = '<div class="subtle-text">Belum ada update masuk untuk bot ini.</div>';
        return;
      }
      listEl.innerHTML = items.map(renderUpdateRow).join('');
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  function renderUpdateRow(u) {
    return `
      <article class="tg-update-row">
        <div class="tg-schema-head">
          <span class="tag mono">${escapeHtml(u.update_type || u.updateType)}</span>
          <span class="subtle-text mono tabular">${escapeHtml(u.chat_id || u.chatId || '-')} &middot; ${escapeHtml(u.created_at || u.createdAt || '')}</span>
        </div>
        <div class="tg-update-summary">${escapeHtml(u.summary || '')}</div>
        <details>
          <summary class="subtle-text mono">Lihat Payload TL JSON</summary>
          <pre class="tg-output-box">${escapeHtml(JSON.stringify(u.payload || {}, null, 2))}</pre>
        </details>
      </article>`;
  }

  document.getElementById('tgRefreshUpdatesBtn')?.addEventListener('click', loadUpdates);
  document.getElementById('tgClearUpdatesBtn')?.addEventListener('click', async () => {
    const botId = getActiveBotId();
    if (!botId) return;
    await apiFetch(`/api/telegram/bots/${botId}/updates`, { method: 'DELETE' });
    showToast('Riwayat updates dibersihkan.');
    loadUpdates();
  });

  async function loadPeers() {
    const botId = getActiveBotId();
    const tbody = document.getElementById('tgPeersTableBody');
    if (!botId || !tbody) return;
    try {
      const res = await apiFetch(`/api/telegram/bots/${botId}/peers`);
      const peers = res.peers || [];
      if (peers.length === 0) {
        tbody.innerHTML = '<tr><td colspan="4" class="subtle-text">Belum ada peer tersimpan.</td></tr>';
        return;
      }
      tbody.innerHTML = peers
        .map(
          (p) => `
        <tr>
          <td class="mono tabular">${escapeHtml(p.bot_api_id)}</td>
          <td><span class="tag mono">${escapeHtml(p.peer_type)}</span></td>
          <td>${escapeHtml(p.title || [p.first_name, p.last_name].filter(Boolean).join(' ') || '-')} ${p.username ? `<span class="subtle-text mono">@${escapeHtml(p.username)}</span>` : ''}</td>
          <td class="mono tabular">${escapeHtml(String(p.access_hash || '0').slice(0, 14))}</td>
        </tr>`
        )
        .join('');
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  document.getElementById('tgRefreshPeersBtn')?.addEventListener('click', loadPeers);
  document.getElementById('tgResolvePeerForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const botId = getActiveBotId();
    if (!botId) return showToast('Pilih bot aktif terlebih dahulu.', 'error');
    try {
      const target = document.getElementById('tgResolveTarget').value.trim();
      const res = await apiFetch(`/api/telegram/bots/${botId}/peers/resolve`, {
        method: 'POST',
        body: JSON.stringify({ target }),
      });
      showToast(`Peer berhasil di-resolve: ${res.inputPeer?._ || 'OK'}`);
      loadPeers();
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  async function loadRules() {
    const botId = getActiveBotId();
    const listEl = document.getElementById('tgRulesList');
    if (!botId || !listEl) return;
    try {
      const res = await apiFetch(`/api/telegram/bots/${botId}/rules`);
      const rules = res.rules || [];
      if (rules.length === 0) {
        listEl.innerHTML = '<div class="subtle-text">Belum ada aturan otomasi untuk bot ini.</div>';
        return;
      }
      listEl.innerHTML = rules
        .map(
          (r) => `
        <article class="tg-rule-card">
          <div class="tg-schema-head">
            <strong>${escapeHtml(r.name)}</strong>
            <span class="tag mono">${escapeHtml(r.trigger_type)}: ${escapeHtml(r.pattern || '*')} &rarr; ${escapeHtml(r.action_type)}</span>
          </div>
          <div class="page-toolbar">
            <label class="toggle-row">
              <input type="checkbox" class="toggle-input" data-rule-toggle="${r.id}" ${r.enabled ? 'checked' : ''} />
              <span>${r.enabled ? 'Aktif' : 'Nonaktif'}</span>
            </label>
            <button type="button" class="btn btn-danger-ghost btn-xs" data-rule-delete="${r.id}">Hapus</button>
          </div>
        </article>`
        )
        .join('');
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  document.getElementById('tgRuleForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const botId = getActiveBotId();
    if (!botId) return showToast('Pilih bot aktif terlebih dahulu.', 'error');
    try {
      const actionPayload = JSON.parse(document.getElementById('tgRulePayload').value || '{}');
      const res = await apiFetch(`/api/telegram/bots/${botId}/rules`, {
        method: 'POST',
        body: JSON.stringify({
          name: document.getElementById('tgRuleName').value.trim(),
          triggerType: document.getElementById('tgRuleTrigger').value,
          pattern: document.getElementById('tgRulePattern').value.trim(),
          actionType: document.getElementById('tgRuleAction').value,
          actionPayload,
        }),
      });
      showToast(res.message);
      document.getElementById('tgRuleName').value = '';
      loadRules();
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  document.getElementById('tgRulesList')?.addEventListener('change', async (e) => {
    const toggle = e.target.closest('[data-rule-toggle]');
    if (!toggle) return;
    const botId = getActiveBotId();
    const ruleId = toggle.getAttribute('data-rule-toggle');
    try {
      await apiFetch(`/api/telegram/bots/${botId}/rules/${ruleId}`, {
        method: 'PUT',
        body: JSON.stringify({ enabled: toggle.checked }),
      });
      loadRules();
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  document.getElementById('tgRulesList')?.addEventListener('click', async (e) => {
    const delBtn = e.target.closest('[data-rule-delete]');
    if (!delBtn) return;
    const botId = getActiveBotId();
    const ruleId = delBtn.getAttribute('data-rule-delete');
    try {
      await apiFetch(`/api/telegram/bots/${botId}/rules/${ruleId}`, { method: 'DELETE' });
      showToast('Aturan dihapus.');
      loadRules();
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  async function runWebhookAction(action) {
    const botId = getActiveBotId();
    if (!botId) return showToast('Pilih bot aktif terlebih dahulu.', 'error');
    try {
      const res = await apiFetch(`/api/telegram/bots/${botId}/webhook`, {
        method: 'POST',
        body: JSON.stringify({
          action,
          url: document.getElementById('tgWebhookUrl').value.trim(),
        }),
      });
      document.getElementById('tgWebhookOutput').textContent = JSON.stringify(res.result, null, 2);
      if (res.message) showToast(res.message);
    } catch (err) {
      document.getElementById('tgWebhookOutput').textContent = `ERROR: ${err.message}`;
      showToast(err.message, 'error');
    }
  }

  document.getElementById('tgSetWebhookBtn')?.addEventListener('click', () => runWebhookAction('set'));
  document.getElementById('tgInfoWebhookBtn')?.addEventListener('click', () => runWebhookAction('info'));
  document.getElementById('tgDeleteWebhookBtn')?.addEventListener('click', () => runWebhookAction('delete'));

  // =========================================================================
  // 6. ALERTS & PROTOCOL DEVELOPER TOOLS
  // =========================================================================
  document.getElementById('tgAlertConfigForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      const res = await apiFetch('/api/telegram/alerts', {
        method: 'PUT',
        body: JSON.stringify({
          enabled: document.getElementById('tgAlertEnabled').checked,
          botId: document.getElementById('tgAlertBotId').value || null,
          chatIds: document.getElementById('tgAlertChatIds').value.trim(),
          cpuThreshold: Number(document.getElementById('tgAlertCpu').value || 85),
          ramThreshold: Number(document.getElementById('tgAlertRam').value || 85),
          storageThreshold: Number(document.getElementById('tgAlertStorage').value || 90),
          cooldownSeconds: Number(document.getElementById('tgAlertCooldown').value || 300),
          alertOnTunnelUrl: document.getElementById('tgAlertTunnelUrl').checked,
          alertOnLoginFail: document.getElementById('tgAlertLoginFail').checked,
          alertOnInstanceCrash: document.getElementById('tgAlertInstanceCrash').checked,
        }),
      });
      showToast(res.message);
      const st = document.getElementById('tgKpiAlertsState');
      if (st) st.textContent = res.config.enabled ? 'Aktif' : 'Nonaktif';
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  document.getElementById('tgTestAlertBtn')?.addEventListener('click', async () => {
    try {
      const res = await apiFetch('/api/telegram/alerts/test', { method: 'POST', body: '{}' });
      showToast(res.message);
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  document.getElementById('tgIdConverterForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      const res = await apiFetch('/api/telegram/tools/convert-id', {
        method: 'POST',
        body: JSON.stringify({
          direction: document.getElementById('tgConvDirection').value,
          peerType: document.getElementById('tgConvPeerType').value,
          value: document.getElementById('tgConvValue').value.trim(),
        }),
      });
      document.getElementById('tgConvOutput').textContent = JSON.stringify(res, null, 2);
    } catch (err) {
      document.getElementById('tgConvOutput').textContent = `ERROR: ${err.message}`;
    }
  });

  document.getElementById('tgVerifyWebAppForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const mode = document.getElementById('tgVerifyMode').value;
    const raw = document.getElementById('tgVerifyData').value.trim();
    try {
      const res = await apiFetch('/api/telegram/tools/verify-webapp', {
        method: 'POST',
        body: JSON.stringify({
          mode,
          botToken: document.getElementById('tgVerifyToken').value.trim(),
          initData: mode === 'webapp' ? raw : '',
          authData: mode === 'login_widget' ? JSON.parse(raw) : null,
        }),
      });
      document.getElementById('tgVerifyOutput').textContent = JSON.stringify(res.verification, null, 2);
    } catch (err) {
      document.getElementById('tgVerifyOutput').textContent = `ERROR: ${err.message}`;
    }
  });

  // =========================================================================
  // 7. REAL-TIME SOCKET.IO SUBSCRIPTIONS
  // =========================================================================
  if (socket) {
    socket.on('telegram:bot-status', (bot) => {
      updateBotCardInDom(bot);
    });

    socket.on('telegram:log', (entry) => {
      const box = botsListEl?.querySelector(`[data-bot-logs="${entry.botId}"]`);
      if (!box) return;
      const lines = (box.textContent || '').split('\n').filter(Boolean);
      lines.push(`[${entry.level}] ${entry.message}`);
      box.textContent = lines.slice(-8).join('\n');
      box.scrollTop = box.scrollHeight;
    });

    socket.on('telegram:update', (upd) => {
      if (String(upd.botId) !== String(getActiveBotId())) return;
      const listEl = document.getElementById('tgUpdatesList');
      if (!listEl) return;
      const tmp = document.createElement('div');
      tmp.innerHTML = renderUpdateRow(upd);
      const firstEmpty = listEl.querySelector('.subtle-text');
      if (firstEmpty && !listEl.querySelector('.tg-update-row')) {
        listEl.innerHTML = '';
      }
      if (tmp.firstElementChild) {
        listEl.prepend(tmp.firstElementChild);
        while (listEl.children.length > 60) {
          listEl.lastElementChild?.remove();
        }
      }
    });
  }
});
