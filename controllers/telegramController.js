const fs = require('fs');
const telegramService = require('../services/telegram/telegramService');
const { registry } = require('../services/telegram/schema/tlRegistry');
const { dcRegistry } = require('../services/telegram/mtproto/dcConfig');
const { TRANSPORT_MODES } = require('../services/telegram/mtproto/transport');
const { toJsonSafe, fromJsonSafe } = require('../services/telegram/mtproto/tlCodec');
const { toBotApiDialogId, fromBotApiDialogId } = require('../services/telegram/peerUtils');
const { parseFormattedText, entitiesToHtml } = require('../services/telegram/entityParser');
const { verifyWebAppInitData, verifyLoginWidgetAuth } = require('../services/telegram/mtproto/crypto');
const tunnelService = require('../services/tunnelService');

function parseJsonMaybe(val, fallback = null) {
  if (val === undefined || val === null || val === '') return fallback;
  if (typeof val === 'object') return val;
  return JSON.parse(String(val));
}

async function showTelegramPage(req, res) {
  const bots = telegramService.listBots();
  const schemaStats = registry.getStats();
  const alertConfig = telegramService.getAlertConfig();
  const tunnels = tunnelService.listTunnels();
  const prodDcs = dcRegistry.listDcs(false);
  const testDcs = dcRegistry.listDcs(true);

  res.render('pages/telegram', {
    title: 'Telegram Bot & MTProto API',
    pageId: 'telegram',
    bots,
    schemaStats,
    alertConfig,
    tunnels,
    prodDcs,
    testDcs,
    transportModes: Object.values(TRANSPORT_MODES),
    defaultCommands: telegramService.NUSASERVER_BOT_COMMANDS,
  });
}

// =========================================================================
// BOTS LIFECYCLE CRUD
// =========================================================================

function listBotsApi(req, res) {
  res.json({
    ok: true,
    bots: telegramService.listBots(),
    schema: registry.getStats(),
  });
}

function getBotApi(req, res) {
  const bot = telegramService.getBotById(req.params.id);
  if (!bot) return res.status(404).json({ error: 'Bot Telegram tidak ditemukan.' });
  return res.json({ ok: true, bot });
}

function createBotApi(req, res) {
  const bot = telegramService.createBot(req.body);
  res.status(201).json({ ok: true, bot, message: `Bot "${bot.name}" berhasil ditambahkan.` });
}

function updateBotApi(req, res) {
  const bot = telegramService.updateBot(req.params.id, req.body);
  res.json({ ok: true, bot, message: `Konfigurasi bot "${bot.name}" diperbarui.` });
}

async function deleteBotApi(req, res) {
  await telegramService.deleteBot(req.params.id);
  res.json({ ok: true, message: 'Bot Telegram berhasil dihapus.' });
}

async function startBotApi(req, res) {
  const bot = await telegramService.startBot(req.params.id);
  res.json({ ok: true, bot, message: `Bot "${bot.name}" berhasil dijalankan.` });
}

async function stopBotApi(req, res) {
  const bot = await telegramService.stopBot(req.params.id);
  res.json({ ok: true, bot, message: `Bot "${bot.name}" dihentikan.` });
}

async function restartBotApi(req, res) {
  const bot = await telegramService.restartBot(req.params.id);
  res.json({ ok: true, bot, message: `Bot "${bot.name}" berhasil di-restart.` });
}

function clearSessionApi(req, res) {
  telegramService.clearBotSession(req.params.id);
  res.json({ ok: true, message: 'Session & Auth Key MTProto berhasil direset.' });
}

// =========================================================================
// UNIVERSAL LAYER 225 TL RPC CONSOLE
// =========================================================================

async function invokeRpcApi(req, res) {
  const { method, params, businessConnectionId, withoutUpdates } = req.body || {};
  const parsedParams = parseJsonMaybe(params, {});
  const out = await telegramService.invokeBotRpc(req.params.id, method, parsedParams, {
    businessConnectionId,
    withoutUpdates,
  });
  res.json({ ok: true, ...out });
}

// =========================================================================
// MESSAGING, MEDIA, POLLS, CHECKLISTS, INVOICES, REACTIONS, ACTIONS
// =========================================================================

async function sendMessageApi(req, res) {
  const rt = telegramService.getActiveRuntime(req.params.id);
  const {
    chatId,
    text,
    parseMode = 'HTML',
    replyToMsgId,
    topMsgId,
    silent,
    noforwards,
    noWebpage,
    scheduleDate,
    effect,
    replyMarkup,
    businessConnectionId,
  } = req.body || {};

  if (!chatId) throw new Error('Target Chat ID atau @username wajib diisi.');
  if (!text) throw new Error('Teks pesan wajib diisi.');

  const parsedMarkup = parseJsonMaybe(replyMarkup, undefined);
  const sender = telegramService.getUnifiedSender(rt);
  const result = await sender.sendMessage(chatId, text, {
    parseMode,
    replyToMsgId,
    top_msg_id: topMsgId,
    silent: Boolean(silent),
    noforwards: Boolean(noforwards),
    noWebpage: Boolean(noWebpage),
    schedule_date: scheduleDate ? Number(scheduleDate) : undefined,
    effect: effect || undefined,
    replyMarkup: parsedMarkup,
    businessConnectionId: businessConnectionId || undefined,
  });

  res.json({ ok: true, message: 'Pesan berhasil dikirim.', result: toJsonSafe(result) });
}

async function sendMediaApi(req, res) {
  const rt = telegramService.getActiveRuntime(req.params.id);
  const {
    chatId,
    mediaType = 'document',
    mediaUrl = '',
    caption = '',
    parseMode = 'HTML',
    spoiler,
    silent,
    noforwards,
    replyToMsgId,
    replyMarkup,
    businessConnectionId,
  } = req.body || {};

  if (!chatId) throw new Error('Target Chat ID atau @username wajib diisi.');
  const uploadedFile = req.file;
  if (!uploadedFile && !mediaUrl) {
    throw new Error('Unggah file media atau masukkan URL media.');
  }

  const parsedMarkup = parseJsonMaybe(replyMarkup, undefined);
  const opts = {
    caption,
    parseMode,
    spoiler: spoiler === true || spoiler === 'true' || spoiler === '1',
    silent: silent === true || silent === 'true' || silent === '1',
    noforwards: noforwards === true || noforwards === 'true' || noforwards === '1',
    replyToMsgId,
    replyMarkup: parsedMarkup,
    fileName: uploadedFile?.originalname || undefined,
    mimeType: uploadedFile?.mimetype || undefined,
    businessConnectionId: businessConnectionId || undefined,
  };

  try {
    const source = uploadedFile ? uploadedFile.path : mediaUrl;
    let result;
    if (rt.protocol === 'mtproto' && rt.botSdk) {
      if (mediaType === 'photo') result = await rt.botSdk.sendPhoto(chatId, source, opts);
      else if (mediaType === 'video') result = await rt.botSdk.sendVideo(chatId, source, opts);
      else if (mediaType === 'audio') result = await rt.botSdk.sendAudio(chatId, source, opts);
      else if (mediaType === 'voice') result = await rt.botSdk.sendVoice(chatId, source, opts);
      else if (mediaType === 'video_note') result = await rt.botSdk.sendVideoNote(chatId, source, opts);
      else if (mediaType === 'animation') result = await rt.botSdk.sendAnimation(chatId, source, opts);
      else result = await rt.botSdk.sendDocument(chatId, source, opts);
    } else {
      if (mediaType === 'photo') result = await rt.botApiClient.sendPhoto(chatId, source, opts);
      else result = await rt.botApiClient.sendDocument(chatId, source, opts);
    }
    res.json({ ok: true, message: `Media (${mediaType}) berhasil dikirim.`, result: toJsonSafe(result) });
  } finally {
    if (uploadedFile && fs.existsSync(uploadedFile.path)) {
      fs.unlinkSync(uploadedFile.path);
    }
  }
}

async function sendInteractiveApi(req, res) {
  const sdk = telegramService.requireMtprotoSdk(req.params.id);
  const { kind, chatId, payload = {}, options = {} } = req.body || {};
  if (!chatId) throw new Error('Target Chat ID wajib diisi.');

  let result;
  if (kind === 'poll') {
    result = await sdk.sendPoll(chatId, payload, options);
  } else if (kind === 'checklist') {
    result = await sdk.sendChecklist(chatId, payload, options);
  } else if (kind === 'dice') {
    result = await sdk.sendDice(chatId, payload.emoticon || '🎲', options);
  } else if (kind === 'location') {
    result = await sdk.sendLocation(chatId, payload.lat, payload.long, { ...options, ...payload });
  } else if (kind === 'venue') {
    result = await sdk.sendVenue(chatId, payload, options);
  } else if (kind === 'contact') {
    result = await sdk.sendContact(chatId, payload, options);
  } else if (kind === 'invoice') {
    result = await sdk.sendInvoice(chatId, payload, options);
  } else if (kind === 'game') {
    result = await sdk.sendGame(chatId, payload.short_name, options);
  } else if (kind === 'typing') {
    result = await sdk.setTyping(chatId, payload.action || 'typing', options);
  } else if (kind === 'ai_draft') {
    result = await sdk.sendAiTextDraft(chatId, payload.random_id, payload.text || '', options);
  } else if (kind === 'reaction') {
    result = await sdk.sendReaction(chatId, payload.message_id, payload.reactions || ['👍'], options);
  } else if (kind === 'edit') {
    result = await sdk.editMessage(chatId, payload.message_id, payload.text, options);
  } else if (kind === 'delete') {
    result = await sdk.deleteMessages(chatId, payload.message_ids || [payload.message_id], options);
  } else if (kind === 'pin') {
    result = await sdk.pinMessage(chatId, payload.message_id, options);
  } else if (kind === 'forward') {
    result = await sdk.forwardMessages(payload.from_chat_id || chatId, chatId, payload.message_ids || [payload.message_id], options);
  } else {
    throw new Error(`Jenis aksi interaktif tidak dikenal: ${kind}`);
  }

  res.json({ ok: true, message: `Aksi "${kind}" berhasil dieksekusi.`, result: toJsonSafe(result) });
}

// =========================================================================
// BOT PROFILE, COMMANDS, MENU BUTTON, RIGHTS, VERIFICATION, MANAGED BOTS
// =========================================================================

async function getBotCommandsApi(req, res) {
  const rt = telegramService.getActiveRuntime(req.params.id);
  if (rt.protocol === 'mtproto') {
    const commands = await rt.botSdk.getBotCommands({
      scope: req.query.scope || 'default',
      lang_code: req.query.lang_code || '',
    });
    return res.json({ ok: true, commands: toJsonSafe(commands) });
  }
  const commands = await rt.botApiClient.call('getMyCommands', { language_code: req.query.lang_code || undefined });
  return res.json({ ok: true, commands });
}

async function setBotCommandsApi(req, res) {
  const rt = telegramService.getActiveRuntime(req.params.id);
  const { commands = [], scope = 'default', lang_code = '' } = req.body || {};
  const list = Array.isArray(commands) ? commands : parseJsonMaybe(commands, []);
  if (rt.protocol === 'mtproto') {
    const result = await rt.botSdk.setBotCommands(list, { scope, lang_code });
    return res.json({ ok: true, message: `${list.length} perintah bot berhasil disinkronkan.`, result: toJsonSafe(result) });
  }
  const result = await rt.botApiClient.setMyCommands(list, { lang_code });
  return res.json({ ok: true, message: `${list.length} perintah bot berhasil disinkronkan.`, result });
}

async function resetBotCommandsApi(req, res) {
  const rt = telegramService.getActiveRuntime(req.params.id);
  const { scope = 'default', lang_code = '' } = req.body || {};
  if (rt.protocol === 'mtproto') {
    const result = await rt.botSdk.resetBotCommands({ scope, lang_code });
    return res.json({ ok: true, message: 'Perintah bot direset.', result: toJsonSafe(result) });
  }
  const result = await rt.botApiClient.call('deleteMyCommands', { language_code: lang_code || undefined });
  return res.json({ ok: true, message: 'Perintah bot direset.', result });
}

async function getBotInfoApi(req, res) {
  const sdk = telegramService.requireMtprotoSdk(req.params.id);
  const info = await sdk.getBotInfo({ lang_code: req.query.lang_code || '' });
  const menu = await sdk.getBotMenuButton().catch(() => null);
  res.json({ ok: true, info: toJsonSafe(info), menuButton: toJsonSafe(menu) });
}

async function setBotInfoApi(req, res) {
  const sdk = telegramService.requireMtprotoSdk(req.params.id);
  const { name, about, description, lang_code = '', menuButton } = req.body || {};
  const results = {};
  if (name !== undefined || about !== undefined || description !== undefined) {
    results.info = await sdk.setBotInfo({ name, about, description, lang_code });
  }
  if (menuButton) {
    results.menuButton = await sdk.setBotMenuButton(menuButton);
  }
  res.json({ ok: true, message: 'Profil & Menu Button bot diperbarui.', result: toJsonSafe(results) });
}

// =========================================================================
// CHAT / CHANNEL ADMIN, FORUMS, STARS & WEBHOOKS
// =========================================================================

async function chatAdminApi(req, res) {
  const sdk = telegramService.requireMtprotoSdk(req.params.id);
  const { action, chatId, userId, payload = {} } = req.body || {};
  if (!action) throw new Error('Field action wajib diisi.');

  let result;
  if (action === 'getFullChat') result = await sdk.getFullChat(chatId);
  else if (action === 'getParticipants') result = await sdk.getParticipants(chatId, payload);
  else if (action === 'ban') result = await sdk.banMember(chatId, userId, payload);
  else if (action === 'unban') result = await sdk.unbanMember(chatId, userId);
  else if (action === 'promote') result = await sdk.promoteAdmin(chatId, userId, payload.rights || {}, payload.rank || '');
  else if (action === 'exportInvite') result = await sdk.exportInviteLink(chatId, payload);
  else if (action === 'approveJoin') result = await sdk.handleJoinRequest(chatId, userId, true);
  else if (action === 'declineJoin') result = await sdk.handleJoinRequest(chatId, userId, false);
  else if (action === 'createTopic') result = await sdk.createForumTopic(chatId, payload);
  else if (action === 'editTopic') result = await sdk.editForumTopic(chatId, payload.topicId, payload);
  else if (action === 'getTopics') result = await sdk.getForumTopics(chatId, payload);
  else if (action === 'getAdminLog') result = await sdk.getAdminLog(chatId, payload);
  else if (action === 'setVerification') result = await sdk.setCustomVerification(chatId, payload);
  else if (action === 'setDefaultRights') result = await sdk.setDefaultAdminRights(payload.rights || {}, { forChannels: Boolean(payload.forChannels) });
  else throw new Error(`Aksi admin chat tidak dikenal: ${action}`);

  res.json({ ok: true, message: `Aksi "${action}" berhasil.`, result: toJsonSafe(result) });
}

async function starsApi(req, res) {
  const sdk = telegramService.requireMtprotoSdk(req.params.id);
  const action = req.body?.action || req.query.action || 'status';
  let result;
  if (action === 'status') result = await sdk.getStarsStatus(req.body?.peerId || 'me');
  else if (action === 'transactions') result = await sdk.getStarsTransactions(req.body?.peerId || 'me', req.body?.options || {});
  else if (action === 'gifts') result = await sdk.getStarGifts();
  else if (action === 'refund') result = await sdk.refundStarsCharge(req.body.userId, req.body.chargeId);
  else if (action === 'exportInvoice') result = await sdk.exportInvoiceLink(req.body.invoice || {});
  else if (action === 'cancelSubscription') result = await sdk.botCancelStarsSubscription(req.body.userId, req.body.chargeId, req.body.restore);
  else throw new Error(`Aksi Telegram Stars tidak dikenal: ${action}`);

  res.json({ ok: true, action, result: toJsonSafe(result) });
}

async function webhookControlApi(req, res) {
  const rt = telegramService.getActiveRuntime(req.params.id);
  if (rt.protocol !== 'bot-api' || !rt.botApiClient) {
    throw new Error('Webhook HTTP Bot API hanya berlaku pada bot bermode "bot-api". Mode MTProto 2.0 menerima push update TCP langsung tanpa webhook.');
  }
  const { action = 'info', url = '', dropPendingUpdates = false } = req.body || {};
  let result;
  if (action === 'set') {
    const bot = telegramService.getBotById(req.params.id);
    telegramService.updateBot(req.params.id, { webhookUrl: url });
    result = await rt.botApiClient.setWebhook(url, {
      secretToken: rt.botRecord.webhook_secret,
      dropPendingUpdates: Boolean(dropPendingUpdates),
    });
    return res.json({ ok: true, message: `Webhook disetel ke ${url}`, result, bot });
  }
  if (action === 'delete') {
    telegramService.updateBot(req.params.id, { webhookUrl: '' });
    result = await rt.botApiClient.deleteWebhook(Boolean(dropPendingUpdates));
    return res.json({ ok: true, message: 'Webhook dihapus.', result });
  }
  result = await rt.botApiClient.getWebhookInfo();
  return res.json({ ok: true, result });
}

async function receiveWebhookApi(req, res) {
  const secret = req.headers['x-telegram-bot-api-secret-token'] || '';
  const out = await telegramService.handleWebhookRequest(req.params.id, secret, req.body);
  res.json(out);
}

// =========================================================================
// PEERS, UPDATES, RULES & ALERTS
// =========================================================================

function listPeersApi(req, res) {
  res.json({ ok: true, peers: telegramService.listBotPeers(req.params.id, req.query.limit || 100) });
}

async function resolvePeerApi(req, res) {
  const sdk = telegramService.requireMtprotoSdk(req.params.id);
  const { target } = req.body || {};
  const inputPeer = await sdk.resolvePeer(target);
  res.json({
    ok: true,
    inputPeer: toJsonSafe(inputPeer),
    peers: telegramService.listBotPeers(req.params.id, 50),
  });
}

function listUpdatesApi(req, res) {
  res.json({ ok: true, updates: telegramService.listBotUpdates(req.params.id, req.query.limit || 60) });
}

function clearUpdatesApi(req, res) {
  telegramService.clearBotUpdates(req.params.id);
  res.json({ ok: true, message: 'Riwayat updates bot dibersihkan.' });
}

function listRulesApi(req, res) {
  res.json({ ok: true, rules: telegramService.listRules(req.params.id) });
}

function createRuleApi(req, res) {
  const rule = telegramService.createRule(req.params.id, req.body);
  res.status(201).json({ ok: true, rule, message: `Aturan "${rule.name}" dibuat.` });
}

function updateRuleApi(req, res) {
  const rule = telegramService.updateRule(req.params.id, req.params.ruleId, req.body);
  res.json({ ok: true, rule, message: `Aturan "${rule.name}" diperbarui.` });
}

function deleteRuleApi(req, res) {
  telegramService.deleteRule(req.params.id, req.params.ruleId);
  res.json({ ok: true, message: 'Aturan otomasi dihapus.' });
}

function getAlertsConfigApi(req, res) {
  res.json({ ok: true, config: telegramService.getAlertConfig() });
}

function updateAlertsConfigApi(req, res) {
  const config = telegramService.updateAlertConfig(req.body);
  res.json({ ok: true, config, message: 'Konfigurasi alert server Telegram disimpan.' });
}

async function testAlertApi(req, res) {
  const result = await telegramService.dispatchAlertMessage(
    'manual_test',
    `✅ <b>Test Alert NusaServer</b>\nIntegrasi Telegram Alerting aktif dan berfungsi pada <code>${new Date().toISOString()}</code>.`,
    { bypassCooldown: true }
  );
  if (result.error) {
    return res.status(400).json({ error: result.error });
  }
  return res.json({ ok: true, ...result, message: `Alert uji berhasil dikirim ke ${result.sent} tujuan.` });
}

// =========================================================================
// TL-SCHEMA EXPLORER (LAYER 225) & DEVELOPER TOOLS
// =========================================================================

function schemaStatsApi(req, res) {
  res.json({ ok: true, stats: registry.getStats() });
}

function searchSchemaApi(req, res) {
  const result = registry.search({
    q: req.query.q || '',
    kind: req.query.kind || 'all',
    namespace: req.query.namespace || '',
    source: req.query.source || 'all',
    limit: req.query.limit || 60,
    offset: req.query.offset || 0,
  });
  res.json({ ok: true, layer: registry.getLayer(), ...result });
}

function getSchemaItemApi(req, res) {
  const item = registry.getItemDetails(req.params.name);
  if (!item) return res.status(404).json({ error: `Item TL "${req.params.name}" tidak ditemukan.` });
  return res.json({ ok: true, layer: registry.getLayer(), item });
}

async function syncSchemaApi(req, res) {
  const stats = await registry.syncSchemaFromTelegram();
  res.json({
    ok: true,
    stats,
    message: `TL-Schema berhasil disinkronkan dari core.telegram.org (Layer ${stats.layer}, ${stats.counts.total} definisi).`,
  });
}

function convertDialogIdToolApi(req, res) {
  const { direction = 'from_bot_api', value, peerType = 'channel' } = req.body || {};
  if (direction === 'to_bot_api') {
    const botApiId = toBotApiDialogId(peerType, value);
    return res.json({
      ok: true,
      peerType,
      mtprotoId: String(value),
      botApiId: botApiId.toString(),
    });
  }
  const parsed = fromBotApiDialogId(value);
  return res.json({
    ok: true,
    type: parsed.type,
    mtprotoId: parsed.mtprotoId.toString(),
    botApiId: parsed.botApiId.toString(),
    peer: toJsonSafe(parsed.peer),
  });
}

function parseEntitiesToolApi(req, res) {
  const { text = '', parseMode = 'HTML' } = req.body || {};
  const parsed = parseFormattedText(text, parseMode);
  const previewHtml = entitiesToHtml(parsed.message, parsed.entities);
  res.json({
    ok: true,
    message: parsed.message,
    entities: toJsonSafe(parsed.entities),
    previewHtml,
  });
}

function verifyWebAppToolApi(req, res) {
  const { mode = 'webapp', initData = '', authData = null, botToken = '' } = req.body || {};
  if (!botToken) throw new Error('Bot Token wajib diisi untuk verifikasi kriptografi HMAC.');
  if (mode === 'login_widget') {
    const parsedData = parseJsonMaybe(authData, {});
    return res.json({ ok: true, verification: verifyLoginWidgetAuth(parsedData, botToken) });
  }
  return res.json({ ok: true, verification: verifyWebAppInitData(initData, botToken) });
}

module.exports = {
  showTelegramPage,
  listBotsApi,
  getBotApi,
  createBotApi,
  updateBotApi,
  deleteBotApi,
  startBotApi,
  stopBotApi,
  restartBotApi,
  clearSessionApi,
  invokeRpcApi,
  sendMessageApi,
  sendMediaApi,
  sendInteractiveApi,
  getBotCommandsApi,
  setBotCommandsApi,
  resetBotCommandsApi,
  getBotInfoApi,
  setBotInfoApi,
  chatAdminApi,
  starsApi,
  webhookControlApi,
  receiveWebhookApi,
  listPeersApi,
  resolvePeerApi,
  listUpdatesApi,
  clearUpdatesApi,
  listRulesApi,
  createRuleApi,
  updateRuleApi,
  deleteRuleApi,
  getAlertsConfigApi,
  updateAlertsConfigApi,
  testAlertApi,
  schemaStatsApi,
  searchSchemaApi,
  getSchemaItemApi,
  syncSchemaApi,
  convertDialogIdToolApi,
  parseEntitiesToolApi,
  verifyWebAppToolApi,
};
