const fs = require('fs');
const path = require('path');
const { EventEmitter } = require('events');

/**
 * Full Official Telegram HTTP Bot API Client & Long-Polling / Webhook Adapter
 * Supports https://api.telegram.org or any self-hosted telegram-bot-api server URL.
 */
class TelegramBotApiClient extends EventEmitter {
  constructor(options = {}) {
    super();
    this.botToken = String(options.botToken || '')
      .trim()
      .replace(/^bot(?=\d+:)/i, '');
    this.apiBaseUrl = String(options.apiBaseUrl || 'https://api.telegram.org').replace(/\/+$/, '');
    this.testMode = Boolean(options.testMode);
    this.pollTimeoutSec = Number(options.pollTimeoutSec || 25);
    this.fetchFn = options.fetchFn || fetch;

    this.running = false;
    this.polling = false;
    this.pollOffset = Number(options.pollOffset || 0);
    this.pollAbort = null;
    this.me = null;
    this.stats = {
      connectedAt: null,
      rpcSent: 0,
      rpcSuccess: 0,
      rpcErrors: 0,
      updatesReceived: 0,
    };
  }

  _endpoint(method) {
    const prefix = this.testMode ? `/bot${this.botToken}/test/` : `/bot${this.botToken}/`;
    return `${this.apiBaseUrl}${prefix}${method}`;
  }

  getStatusSnapshot() {
    return {
      connected: this.running,
      authorized: Boolean(this.me),
      protocol: 'bot-api',
      polling: this.polling,
      apiBaseUrl: this.apiBaseUrl,
      testMode: this.testMode,
      pollOffset: this.pollOffset,
      me: this.me
        ? {
            id: String(this.me.id),
            username: this.me.username || null,
            firstName: this.me.first_name || '',
            bot: true,
          }
        : null,
      stats: { ...this.stats },
    };
  }

  async call(method, params = {}, options = {}) {
    this.stats.rpcSent += 1;
    const url = this._endpoint(method);
    let body;
    const headers = {};

    if (params instanceof FormData) {
      body = params;
    } else {
      headers['Content-Type'] = 'application/json';
      body = JSON.stringify(params || {});
    }

    const res = await this.fetchFn(url, {
      method: 'POST',
      headers,
      body,
      signal: options.signal,
    });
    const json = await res.json().catch(() => ({ ok: false, description: `HTTP ${res.status}` }));
    if (!json.ok) {
      this.stats.rpcErrors += 1;
      const code = json.error_code || res.status;
      let detail = json.description || 'Request failed';
      if (code === 401 && this.testMode) {
        detail +=
          ' — Mode Test DC sedang aktif (/test/). Token @BotFather reguler hanya berlaku di Production: matikan opsi "Gunakan Telegram Test DC".';
      }
      const err = new Error(`Bot API Error ${code}: ${detail} (${method})`);
      err.code = code;
      err.parameters = json.parameters || null;
      throw err;
    }
    this.stats.rpcSuccess += 1;
    return json.result;
  }

  async connect({ startPolling = true, allowedUpdates = [] } = {}) {
    this.me = await this.call('getMe');
    this.running = true;
    this.stats.connectedAt = new Date().toISOString();
    this.emit('authorized', this.me);
    this.emit('connected', this.getStatusSnapshot());
    if (startPolling) {
      this.startPolling({ allowedUpdates });
    }
    return this.me;
  }

  startPolling({ allowedUpdates = [] } = {}) {
    if (this.polling) return;
    this.polling = true;
    this._pollLoop(allowedUpdates).catch(() => {});
  }

  async _pollLoop(allowedUpdates = []) {
    while (this.polling && this.running) {
      this.pollAbort = new AbortController();
      try {
        const updates = await this.call(
          'getUpdates',
          {
            offset: this.pollOffset,
            limit: 100,
            timeout: this.pollTimeoutSec,
            allowed_updates: allowedUpdates.length ? allowedUpdates : undefined,
          },
          { signal: this.pollAbort.signal }
        );
        if (Array.isArray(updates)) {
          for (const upd of updates) {
            if (typeof upd.update_id === 'number') {
              this.pollOffset = Math.max(this.pollOffset, upd.update_id + 1);
            }
            this.handleIncomingWebhookUpdate(upd);
          }
        }
      } catch (err) {
        if (!this.polling || err.name === 'AbortError') break;
        this.emit('log', { level: 'warning', message: `Bot API polling error: ${err.message}` });
        await new Promise((r) => setTimeout(r, 3000));
      } finally {
        this.pollAbort = null;
      }
    }
  }

  handleIncomingWebhookUpdate(upd) {
    if (!upd || typeof upd !== 'object') return;
    this.stats.updatesReceived += 1;
    this.emit('botApiUpdate', upd);
  }

  async sendMessage(chatId, text, options = {}) {
    return this.call('sendMessage', {
      chat_id: chatId,
      text: String(text ?? ''),
      parse_mode: options.parseMode || options.parse_mode || 'HTML',
      disable_notification: Boolean(options.silent),
      protect_content: Boolean(options.noforwards || options.protect_content),
      message_thread_id: options.top_msg_id || options.message_thread_id || undefined,
      reply_parameters: options.replyToMsgId ? { message_id: Number(options.replyToMsgId) } : undefined,
      reply_markup: options.replyMarkup || options.reply_markup || undefined,
      business_connection_id: options.businessConnectionId || undefined,
    });
  }

  async editMessage(chatId, messageId, text, options = {}) {
    return this.call('editMessageText', {
      chat_id: chatId,
      message_id: Number(messageId),
      text: String(text ?? ''),
      parse_mode: options.parseMode || options.parse_mode || 'HTML',
      reply_markup: options.replyMarkup || options.reply_markup || undefined,
    });
  }

  async sendDocument(chatId, fileInput, options = {}) {
    const fd = new FormData();
    fd.append('chat_id', String(chatId));
    if (options.caption) fd.append('caption', String(options.caption));
    if (options.parseMode || options.parse_mode) fd.append('parse_mode', options.parseMode || options.parse_mode);

    if (typeof fileInput === 'string' && fs.existsSync(fileInput)) {
      const buf = fs.readFileSync(fileInput);
      const name = options.fileName || path.basename(fileInput);
      fd.append('document', new Blob([buf]), name);
    } else if (Buffer.isBuffer(fileInput)) {
      fd.append('document', new Blob([fileInput]), options.fileName || 'file.bin');
    } else {
      fd.append('document', String(fileInput));
    }
    return this.call('sendDocument', fd);
  }

  async sendPhoto(chatId, fileInput, options = {}) {
    const fd = new FormData();
    fd.append('chat_id', String(chatId));
    if (options.caption) fd.append('caption', String(options.caption));
    if (options.parseMode || options.parse_mode) fd.append('parse_mode', options.parseMode || options.parse_mode);
    if (typeof fileInput === 'string' && fs.existsSync(fileInput)) {
      const buf = fs.readFileSync(fileInput);
      fd.append('photo', new Blob([buf]), options.fileName || path.basename(fileInput));
    } else if (Buffer.isBuffer(fileInput)) {
      fd.append('photo', new Blob([fileInput]), options.fileName || 'photo.jpg');
    } else {
      fd.append('photo', String(fileInput));
    }
    return this.call('sendPhoto', fd);
  }

  async answerCallbackQuery(queryId, options = {}) {
    return this.call('answerCallbackQuery', {
      callback_query_id: String(queryId),
      text: options.message ?? options.text ?? undefined,
      show_alert: Boolean(options.alert || options.show_alert),
      url: options.url || undefined,
      cache_time: Number(options.cache_time || 0),
    });
  }

  async setWebhook(url, options = {}) {
    return this.call('setWebhook', {
      url: String(url || ''),
      secret_token: options.secretToken || undefined,
      max_connections: Number(options.maxConnections || 40),
      drop_pending_updates: Boolean(options.dropPendingUpdates),
      allowed_updates: options.allowedUpdates || undefined,
    });
  }

  async deleteWebhook(dropPendingUpdates = false) {
    return this.call('deleteWebhook', { drop_pending_updates: Boolean(dropPendingUpdates) });
  }

  async getWebhookInfo() {
    return this.call('getWebhookInfo');
  }

  async setMyCommands(commands = [], options = {}) {
    return this.call('setMyCommands', {
      commands: commands.map((c) => ({
        command: String(c.command || '').replace(/^\//, ''),
        description: String(c.description || ''),
      })),
      language_code: options.lang_code || undefined,
    });
  }

  async disconnect() {
    this.polling = false;
    this.running = false;
    if (this.pollAbort) {
      try {
        this.pollAbort.abort();
      } catch (_) {
        // ignore
      }
      this.pollAbort = null;
    }
    this.emit('disconnected', { explicit: true });
  }
}

module.exports = {
  TelegramBotApiClient,
};
