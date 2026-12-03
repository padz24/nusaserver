const crypto = require('crypto');
const os = require('os');
const { EventEmitter } = require('events');
const { registry } = require('../schema/tlRegistry');
const {
  serialize,
  deserialize,
  resolveExpectedReturnType,
} = require('./tlCodec');
const {
  sha1,
  encryptMtproto2Packet,
  decryptMtproto2Packet,
} = require('./crypto');
const { dcRegistry } = require('./dcConfig');
const { createTransport, TRANSPORT_MODES } = require('./transport');
const { performAuthKeyExchange } = require('./authKeyExchange');

class TelegramRpcError extends Error {
  constructor(code, errorMessage, method = '') {
    super(`Telegram RPC Error ${code}: ${errorMessage}${method ? ` (${method})` : ''}`);
    this.name = 'TelegramRpcError';
    this.code = Number(code) || 500;
    this.errorMessage = String(errorMessage || 'UNKNOWN_ERROR');
    this.method = method;

    const floodMatch = this.errorMessage.match(/(?:FLOOD_WAIT|FLOOD_PREMIUM_WAIT|SLOWMODE_WAIT)_(\d+)/);
    this.seconds = floodMatch ? Number(floodMatch[1]) : null;

    const migrateMatch = this.errorMessage.match(/(?:USER|PHONE|NETWORK|FILE|STATS)_MIGRATE_(\d+)/);
    this.migrateDcId = migrateMatch ? Number(migrateMatch[1]) : null;
    this.migrateType = migrateMatch ? this.errorMessage.split('_MIGRATE_')[0] : null;
  }
}

function randomInt64() {
  return crypto.randomBytes(8).readBigInt64LE(0);
}

class MTProtoClient extends EventEmitter {
  constructor(options = {}) {
    super();
    this.apiId = Number(options.apiId || 0);
    this.apiHash = String(options.apiHash || '');
    this.dcId = Number(options.dcId || 2);
    this.testMode = Boolean(options.testMode);
    this.transportMode = options.transportMode || TRANSPORT_MODES.INTERMEDIATE;
    this.proxySecret = options.proxySecret || null;
    this.customEndpoint = options.customEndpoint || null;
    this.extraRsaPems = options.extraRsaPems || [];
    this.allowSmallTestPrime = Boolean(options.allowSmallTestPrime);
    this.rpcTimeoutMs = Number(options.rpcTimeoutMs || 30000);
    this.connectTimeoutMs = Number(options.connectTimeoutMs || 15000);
    this.autoReconnect = options.autoReconnect !== false;
    this.maxAutoFloodWaitSec = Number(options.maxAutoFloodWaitSec ?? 10);
    this.deviceModel = options.deviceModel || `NusaServer (${os.arch()})`;
    this.systemVersion = options.systemVersion || `${os.type()} ${os.release()}`;
    this.appVersion = options.appVersion || '1.0.0';
    this.langCode = options.langCode || 'en';

    this.sessionStore = options.sessionStore || null;
    this.onEntities = options.onEntities || null;

    this.transport = null;
    this.authKey = null;
    this.authKeyId = null;
    this.serverSalt = 0n;
    this.timeOffset = 0;
    this.sessionId = randomInt64();
    this.seqNo = 0;
    this.lastMsgId = 0n;
    this.needsInitConnection = true;

    this.state = { pts: 0, qts: 0, date: 0, seq: 0 };
    this.me = null;
    this.config = null;

    this.connected = false;
    this.authorized = false;
    this.explicitlyClosed = false;
    this.reconnectAttempts = 0;
    this.reconnectTimer = null;
    this.pingTimer = null;
    this.ackTimer = null;

    this.pendingRequests = new Map(); // msgId (BigInt) -> { ... }
    this.pendingAcks = new Set(); // msgId (BigInt)
    this.receivedMsgIds = new Set(); // replay guard window
    this.dcExportedClients = new Map(); // dcId -> MTProtoClient

    this.stats = {
      connectedAt: null,
      lastPingMs: null,
      rpcSent: 0,
      rpcSuccess: 0,
      rpcErrors: 0,
      updatesReceived: 0,
      bytesSent: 0,
      bytesReceived: 0,
    };
  }

  async loadSessionFromStore(dcId = this.dcId) {
    if (!this.sessionStore || typeof this.sessionStore.load !== 'function') return null;
    return this.sessionStore.load(dcId, this.testMode);
  }

  async saveSessionToStore() {
    if (!this.sessionStore || typeof this.sessionStore.save !== 'function') return;
    if (!this.authKey) return;
    await this.sessionStore.save({
      dcId: this.dcId,
      testMode: this.testMode,
      authKeyHex: this.authKey.toString('hex'),
      authKeyIdHex: this.authKeyId ? this.authKeyId.toString('hex') : '',
      serverSalt: this.serverSalt.toString(),
      timeOffset: this.timeOffset,
      pts: this.state.pts,
      qts: this.state.qts,
      date: this.state.date,
      seq: this.state.seq,
      authorized: this.authorized,
    });
  }

  getStatusSnapshot() {
    return {
      connected: this.connected,
      authorized: this.authorized,
      dcId: this.dcId,
      testMode: this.testMode,
      transportMode: this.transportMode,
      layer: registry.getLayer(),
      authKeyIdHex: this.authKeyId ? this.authKeyId.toString('hex') : null,
      sessionId: this.sessionId.toString(),
      serverSalt: this.serverSalt.toString(),
      timeOffset: this.timeOffset,
      updateState: { ...this.state },
      me: this.me
        ? {
            id: this.me.id ? this.me.id.toString() : null,
            username: this.me.username || null,
            firstName: this.me.first_name || '',
            bot: Boolean(this.me.bot),
          }
        : null,
      stats: { ...this.stats },
    };
  }

  nextMsgId() {
    const nowMs = Date.now() + this.timeOffset * 1000;
    const sec = BigInt(Math.floor(nowMs / 1000));
    const msPart = BigInt(Math.max(0, nowMs % 1000));
    let id = ((sec << 32n) | (msPart << 22n)) & ~3n;
    if (id <= this.lastMsgId) {
      id = this.lastMsgId + 4n;
    }
    this.lastMsgId = id;
    return id;
  }

  nextSeqNo(isContentRelated) {
    const seq = this.seqNo * 2 + (isContentRelated ? 1 : 0);
    if (isContentRelated) {
      this.seqNo += 1;
    }
    return seq;
  }

  async connect(dcId = this.dcId) {
    this.explicitlyClosed = false;
    this.dcId = Number(dcId) || 2;
    this._clearTimers();
    if (this.transport) {
      this._detachTransport(this.transport);
      this.transport.close();
      this.transport = null;
    }

    // Try restoring persisted authKey for this DC
    const saved = await this.loadSessionFromStore(this.dcId);
    if (saved && saved.authKeyHex && saved.authKeyHex.length === 512) {
      this.authKey = Buffer.from(saved.authKeyHex, 'hex');
      this.authKeyId = sha1(this.authKey).subarray(12, 20);
      this.serverSalt = BigInt(saved.serverSalt || '0');
      this.timeOffset = Number(saved.timeOffset || 0);
      this.state = {
        pts: Number(saved.pts || 0),
        qts: Number(saved.qts || 0),
        date: Number(saved.date || 0),
        seq: Number(saved.seq || 0),
      };
      this.authorized = Boolean(saved.authorized);
    } else {
      this.authKey = null;
      this.authKeyId = null;
      this.serverSalt = 0n;
      this.authorized = false;
    }

    const dc = dcRegistry.getDc(this.dcId, this.testMode, this.customEndpoint);
    const transport = createTransport({
      host: dc.host,
      port: dc.port,
      httpUrl: dc.httpUrl,
      mode: this.transportMode,
      dcId: this.dcId,
      testMode: this.testMode,
      proxySecret: this.proxySecret,
      connectTimeoutMs: this.connectTimeoutMs,
    });
    this.transport = transport;
    await transport.connect();

    if (!this.authKey) {
      this.emit('log', { level: 'info', message: `Memulai MTProto 2.0 DH Auth Key Exchange ke DC${this.dcId} (${dc.host}:${dc.port})...` });
      const dh = await performAuthKeyExchange(transport, {
        dcId: this.dcId,
        testMode: this.testMode,
        extraRsaPems: this.extraRsaPems,
        timeoutMs: this.connectTimeoutMs,
        allowSmallTestPrime: this.allowSmallTestPrime,
      });
      this.authKey = dh.authKey;
      this.authKeyId = dh.authKeyId;
      this.serverSalt = dh.serverSalt;
      this.timeOffset = dh.timeOffset;
      await this.saveSessionToStore();
      this.emit('authKeyCreated', {
        dcId: this.dcId,
        authKeyIdHex: dh.authKeyIdHex,
        timeOffset: dh.timeOffset,
      });
      this.emit('log', {
        level: 'info',
        message: `Auth Key 2048-bit berhasil dibuat untuk DC${this.dcId} (key_id=${dh.authKeyIdHex}).`,
      });
    }

    this.sessionId = randomInt64();
    this.seqNo = 0;
    this.needsInitConnection = true;
    this.connected = true;
    this.reconnectAttempts = 0;
    this.stats.connectedAt = new Date().toISOString();

    this._attachTransport(transport);
    this._startTimers();
    this.emit('connected', this.getStatusSnapshot());
    return this.getStatusSnapshot();
  }

  _attachTransport(transport) {
    transport._onPacket = (buf) => this._handleIncomingPacket(buf);
    transport._onTransportError = (code) => this._handleTransportError(code);
    transport._onError = (err) => this.emit('error', err);
    transport._onClose = () => this._handleTransportClose();

    transport.on('packet', transport._onPacket);
    transport.on('transportError', transport._onTransportError);
    transport.on('error', transport._onError);
    transport.on('close', transport._onClose);
  }

  _detachTransport(transport) {
    if (!transport) return;
    if (transport._onPacket) transport.off('packet', transport._onPacket);
    if (transport._onTransportError) transport.off('transportError', transport._onTransportError);
    if (transport._onError) transport.off('error', transport._onError);
    if (transport._onClose) transport.off('close', transport._onClose);
  }

  _startTimers() {
    this._clearTimers();
    if (this.transportMode !== TRANSPORT_MODES.HTTPS) {
      this.pingTimer = setInterval(() => {
        if (!this.connected) return;
        this.ping().catch(() => {});
      }, 45000);
      if (typeof this.pingTimer.unref === 'function') this.pingTimer.unref();
    }

    this.ackTimer = setInterval(() => {
      this._flushAcks();
    }, 2000);
    if (typeof this.ackTimer.unref === 'function') this.ackTimer.unref();
  }

  _clearTimers() {
    if (this.pingTimer) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
    if (this.ackTimer) {
      clearInterval(this.ackTimer);
      this.ackTimer = null;
    }
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  async ping(disconnectDelay = 75) {
    const pingId = randomInt64();
    const started = Date.now();
    const res = await this._sendEncryptedQuery(
      { _: 'ping_delay_disconnect', ping_id: pingId, disconnect_delay: disconnectDelay },
      { isContentRelated: false, expectedReturnType: 'Pong', skipInitConnection: true, trackPingId: pingId }
    );
    this.stats.lastPingMs = Date.now() - started;
    return { pong: res, rttMs: this.stats.lastPingMs };
  }

  _flushAcks() {
    if (!this.connected || this.pendingAcks.size === 0) return;
    const ids = [...this.pendingAcks].slice(0, 8192);
    for (const id of ids) this.pendingAcks.delete(id);
    try {
      const body = serialize({ _: 'msgs_ack', msg_ids: ids });
      const msgId = this.nextMsgId();
      const seqNo = this.nextSeqNo(false);
      const { packet } = encryptMtproto2Packet({
        authKey: this.authKey,
        authKeyId: this.authKeyId,
        salt: this.serverSalt,
        sessionId: this.sessionId,
        msgId,
        seqNo,
        body,
        fromClient: true,
      });
      this.stats.bytesSent += packet.length;
      this.transport.send(packet);
    } catch (_) {
      // ignore transient ack send errors
    }
  }

  _queueAck(msgId) {
    this.pendingAcks.add(msgId);
    if (this.pendingAcks.size >= 16) {
      this._flushAcks();
    }
  }

  async invoke(methodOrObj, params = {}, options = {}) {
    let query =
      typeof methodOrObj === 'string'
        ? { _: methodOrObj, ...(params || {}) }
        : { ...(methodOrObj || {}) };

    if (!query._) {
      throw new Error('Nama method TL wajib ditentukan.');
    }

    if (options.businessConnectionId) {
      query = {
        _: 'invokeWithBusinessConnection',
        connection_id: String(options.businessConnectionId),
        query,
      };
    }
    if (options.withoutUpdates) {
      query = { _: 'invokeWithoutUpdates', query };
    }
    if (options.afterMsgId) {
      query = { _: 'invokeAfterMsg', msg_id: options.afterMsgId, query };
    }
    if (options.takeoutId) {
      query = { _: 'invokeWithTakeout', takeout_id: options.takeoutId, query };
    }

    const expectedReturnType = resolveExpectedReturnType(query);

    try {
      const result = await this._sendEncryptedQuery(query, {
        isContentRelated: true,
        expectedReturnType,
        timeoutMs: options.timeoutMs || this.rpcTimeoutMs,
      });
      this._harvestEntities(result);
      return result;
    } catch (err) {
      if (err instanceof TelegramRpcError) {
        // Auto-handle FLOOD_WAIT if small
        if (err.seconds && err.seconds > 0 && err.seconds <= this.maxAutoFloodWaitSec && !options._floodRetried) {
          this.emit('log', {
            level: 'warning',
            message: `FLOOD_WAIT_${err.seconds}s pada ${query._}, menunggu otomatis...`,
          });
          await new Promise((r) => setTimeout(r, (err.seconds + 1) * 1000));
          return this.invoke(methodOrObj, params, { ...options, _floodRetried: true });
        }

        // Auto-handle DC Migration (USER_MIGRATE / PHONE_MIGRATE / NETWORK_MIGRATE)
        if (
          err.migrateDcId &&
          ['USER', 'PHONE', 'NETWORK'].includes(err.migrateType) &&
          !options._migrated
        ) {
          this.emit('log', {
            level: 'info',
            message: `Migrasi DC otomatis (${err.errorMessage}): DC${this.dcId} -> DC${err.migrateDcId}`,
          });
          await this.migrateToDc(err.migrateDcId);
          return this.invoke(methodOrObj, params, { ...options, _migrated: true });
        }
      }
      throw err;
    }
  }

  _sendEncryptedQuery(queryObj, options = {}) {
    if (!this.connected || !this.transport || !this.authKey) {
      return Promise.reject(new Error('MTProto client belum terhubung.'));
    }

    let outgoing = queryObj;
    const isContentRelated = options.isContentRelated !== false;

    if (this.needsInitConnection && !options.skipInitConnection && isContentRelated) {
      outgoing = {
        _: 'invokeWithLayer',
        layer: registry.getLayer(),
        query: {
          _: 'initConnection',
          api_id: this.apiId,
          device_model: this.deviceModel,
          system_version: this.systemVersion,
          app_version: this.appVersion,
          system_lang_code: this.langCode,
          lang_pack: '',
          lang_code: this.langCode,
          query: queryObj,
        },
      };
      this.needsInitConnection = false;
    }

    const body = serialize(outgoing);
    const msgId = this.nextMsgId();
    const seqNo = this.nextSeqNo(isContentRelated);
    const timeoutMs = Number(options.timeoutMs || this.rpcTimeoutMs);

    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pendingRequests.delete(msgId);
        this.stats.rpcErrors += 1;
        reject(new Error(`RPC timeout (${timeoutMs}ms) untuk ${queryObj._}`));
      }, timeoutMs);
      if (typeof timer.unref === 'function') timer.unref();

      this.pendingRequests.set(msgId, {
        queryObj,
        outgoing,
        isContentRelated,
        expectedReturnType: options.expectedReturnType || null,
        trackPingId: options.trackPingId || null,
        retries: Number(options._retries || 0),
        resolve,
        reject,
        timer,
        sentAt: Date.now(),
      });

      try {
        const { packet } = encryptMtproto2Packet({
          authKey: this.authKey,
          authKeyId: this.authKeyId,
          salt: this.serverSalt,
          sessionId: this.sessionId,
          msgId,
          seqNo,
          body,
          fromClient: true,
        });
        this.stats.rpcSent += 1;
        this.stats.bytesSent += packet.length;
        this.transport.send(packet);
      } catch (err) {
        clearTimeout(timer);
        this.pendingRequests.delete(msgId);
        reject(err);
      }
    });
  }

  _resendPendingRequest(oldMsgId, { resetSession = false } = {}) {
    const entry = this.pendingRequests.get(oldMsgId);
    if (!entry) return;
    this.pendingRequests.delete(oldMsgId);
    clearTimeout(entry.timer);

    if (entry.retries >= 4) {
      entry.reject(new Error(`RPC ${entry.queryObj._} gagal setelah 4 kali percobaan ulang otomatis.`));
      return;
    }

    if (resetSession) {
      this.sessionId = randomInt64();
      this.seqNo = 0;
      this.needsInitConnection = true;
    }

    const body = serialize(entry.outgoing);
    const newMsgId = this.nextMsgId();
    const newSeqNo = this.nextSeqNo(entry.isContentRelated);
    const timer = setTimeout(() => {
      this.pendingRequests.delete(newMsgId);
      entry.reject(new Error(`RPC timeout pada percobaan ulang ${entry.queryObj._}`));
    }, this.rpcTimeoutMs);
    if (typeof timer.unref === 'function') timer.unref();

    this.pendingRequests.set(newMsgId, {
      ...entry,
      retries: entry.retries + 1,
      timer,
    });

    try {
      const { packet } = encryptMtproto2Packet({
        authKey: this.authKey,
        authKeyId: this.authKeyId,
        salt: this.serverSalt,
        sessionId: this.sessionId,
        msgId: newMsgId,
        seqNo: newSeqNo,
        body,
        fromClient: true,
      });
      this.stats.bytesSent += packet.length;
      this.transport.send(packet);
    } catch (err) {
      clearTimeout(timer);
      this.pendingRequests.delete(newMsgId);
      entry.reject(err);
    }
  }

  _handleIncomingPacket(rawPacket) {
    this.stats.bytesReceived += rawPacket.length;
    if (!this.authKey || !this.authKeyId) return;

    let decrypted;
    try {
      decrypted = decryptMtproto2Packet(this.authKey, this.authKeyId, rawPacket, false);
    } catch (err) {
      this.emit('log', { level: 'error', message: `Gagal mendekripsi paket MTProto: ${err.message}` });
      return;
    }

    // Replay protection window
    const msgIdKey = decrypted.msgId.toString();
    if (this.receivedMsgIds.has(msgIdKey)) {
      return;
    }
    this.receivedMsgIds.add(msgIdKey);
    if (this.receivedMsgIds.size > 2000) {
      const oldest = this.receivedMsgIds.values().next().value;
      this.receivedMsgIds.delete(oldest);
    }

    if ((decrypted.seqNo & 1) === 1) {
      this._queueAck(decrypted.msgId);
    }

    let obj;
    try {
      obj = deserialize(decrypted.body, null, {
        resolveResultType: (reqMsgId) => {
          const pending = this.pendingRequests.get(reqMsgId);
          return pending ? pending.expectedReturnType : null;
        },
      });
    } catch (err) {
      this.emit('log', { level: 'error', message: `Gagal decode objek TL: ${err.message}` });
      return;
    }

    this._processDecodedObject(obj, decrypted.msgId);
  }

  _processDecodedObject(obj, envelopeMsgId) {
    if (!obj || typeof obj !== 'object') return;

    if (obj._ === 'msg_container') {
      for (const item of obj.messages || []) {
        if ((item.seqno & 1) === 1) {
          this._queueAck(item.msg_id);
        }
        this._processDecodedObject(item.body, item.msg_id);
      }
      return;
    }

    if (obj._ === 'msg_copy') {
      if (obj.orig_message) {
        this._processDecodedObject(obj.orig_message.body, obj.orig_message.msg_id);
      }
      return;
    }

    if (obj._ === 'rpc_result') {
      const pending = this.pendingRequests.get(obj.req_msg_id);
      if (!pending) return;
      this.pendingRequests.delete(obj.req_msg_id);
      clearTimeout(pending.timer);

      if (obj.result && obj.result._ === 'rpc_error') {
        this.stats.rpcErrors += 1;
        pending.reject(
          new TelegramRpcError(obj.result.error_code, obj.result.error_message, pending.queryObj._)
        );
      } else {
        this.stats.rpcSuccess += 1;
        pending.resolve(obj.result);
      }
      return;
    }

    if (obj._ === 'pong') {
      const pending =
        this.pendingRequests.get(obj.msg_id) ||
        [...this.pendingRequests.values()].find((p) => p.trackPingId === obj.ping_id);
      if (pending) {
        for (const [k, v] of this.pendingRequests.entries()) {
          if (v === pending) {
            this.pendingRequests.delete(k);
            break;
          }
        }
        clearTimeout(pending.timer);
        pending.resolve(obj);
      }
      return;
    }

    if (obj._ === 'bad_server_salt') {
      this.serverSalt = obj.new_server_salt;
      this.saveSessionToStore().catch(() => {});
      this.emit('log', {
        level: 'info',
        message: `Server salt diperbarui otomatis (${this.serverSalt.toString()}), mengirim ulang RPC...`,
      });
      this._resendPendingRequest(obj.bad_msg_id);
      return;
    }

    if (obj._ === 'bad_msg_notification') {
      const code = Number(obj.error_code);
      if (code === 16 || code === 17) {
        const serverSec = Number(envelopeMsgId >> 32n);
        this.timeOffset = serverSec - Math.floor(Date.now() / 1000);
        this.saveSessionToStore().catch(() => {});
        this.emit('log', {
          level: 'warning',
          message: `Sinkronisasi waktu otomatis (bad_msg code=${code}, offset=${this.timeOffset}s).`,
        });
        this._resendPendingRequest(obj.bad_msg_id);
      } else if (code === 32 || code === 33) {
        this.emit('log', {
          level: 'warning',
          message: `Reset sesi MTProto otomatis (bad_msg seqno code=${code}).`,
        });
        this._resendPendingRequest(obj.bad_msg_id, { resetSession: true });
      } else {
        const pending = this.pendingRequests.get(obj.bad_msg_id);
        if (pending) {
          this.pendingRequests.delete(obj.bad_msg_id);
          clearTimeout(pending.timer);
          pending.reject(new Error(`MTProto bad_msg_notification error_code=${code}`));
        }
      }
      return;
    }

    if (obj._ === 'new_session_created') {
      this.serverSalt = obj.server_salt;
      this.saveSessionToStore().catch(() => {});
      this.emit('newSessionCreated', obj);
      return;
    }

    if (obj._ === 'msgs_ack' || obj._ === 'future_salts' || obj._ === 'msgs_state_info' || obj._ === 'msg_detailed_info' || obj._ === 'msg_new_detailed_info') {
      this.emit('serviceMessage', obj);
      return;
    }

    // Handle Updates containers pushed by Telegram server
    if (
      obj._ === 'updates' ||
      obj._ === 'updatesCombined' ||
      obj._ === 'updateShort' ||
      obj._ === 'updateShortMessage' ||
      obj._ === 'updateShortChatMessage' ||
      obj._ === 'updateShortSentMessage' ||
      obj._ === 'updatesTooLong'
    ) {
      this._handleUpdatesObject(obj);
      return;
    }

    this.emit('unhandledObject', obj);
  }

  _harvestEntities(obj) {
    if (!obj || typeof obj !== 'object') return;
    const users = [];
    const chats = [];

    const visit = (node, depth = 0) => {
      if (!node || typeof node !== 'object' || depth > 5) return;
      if (Array.isArray(node)) {
        for (const item of node) visit(item, depth + 1);
        return;
      }
      if (node._ === 'user' && node.id !== undefined) {
        users.push(node);
      } else if ((node._ === 'chat' || node._ === 'channel' || node._ === 'chatForbidden' || node._ === 'channelForbidden') && node.id !== undefined) {
        chats.push(node);
      }
      if (Array.isArray(node.users)) visit(node.users, depth + 1);
      if (Array.isArray(node.chats)) visit(node.chats, depth + 1);
      if (node.user && typeof node.user === 'object') visit(node.user, depth + 1);
      if (node.chat && typeof node.chat === 'object') visit(node.chat, depth + 1);
    };

    visit(obj);
    if ((users.length > 0 || chats.length > 0) && typeof this.onEntities === 'function') {
      try {
        this.onEntities({ users, chats });
      } catch (_) {
        // non-critical peer cache error
      }
    }
  }

  _handleUpdatesObject(updatesObj) {
    this._harvestEntities(updatesObj);
    this.emit('updates', updatesObj);

    const entityContext = {
      users: updatesObj.users || [],
      chats: updatesObj.chats || [],
    };

    if (updatesObj._ === 'updatesTooLong') {
      this.syncDifference().catch(() => {});
      return;
    }

    if (updatesObj._ === 'updateShort') {
      this._emitSingleUpdate(updatesObj.update, entityContext);
      return;
    }

    if (updatesObj._ === 'updateShortMessage') {
      const normalized = {
        _: 'updateNewMessage',
        message: {
          _: 'message',
          id: updatesObj.id,
          out: Boolean(updatesObj.out),
          mentioned: Boolean(updatesObj.mentioned),
          media_unread: Boolean(updatesObj.media_unread),
          silent: Boolean(updatesObj.silent),
          peer_id: { _: 'peerUser', user_id: updatesObj.user_id },
          from_id: updatesObj.out
            ? this.me ? { _: 'peerUser', user_id: this.me.id } : undefined
            : { _: 'peerUser', user_id: updatesObj.user_id },
          message: updatesObj.message,
          date: updatesObj.date,
          fwd_from: updatesObj.fwd_from,
          via_bot_id: updatesObj.via_bot_id,
          reply_to: updatesObj.reply_to,
          entities: updatesObj.entities,
          ttl_period: updatesObj.ttl_period,
        },
        pts: updatesObj.pts,
        pts_count: updatesObj.pts_count,
      };
      this._emitSingleUpdate(normalized, entityContext);
      return;
    }

    if (updatesObj._ === 'updateShortChatMessage') {
      const normalized = {
        _: 'updateNewMessage',
        message: {
          _: 'message',
          id: updatesObj.id,
          out: Boolean(updatesObj.out),
          mentioned: Boolean(updatesObj.mentioned),
          media_unread: Boolean(updatesObj.media_unread),
          silent: Boolean(updatesObj.silent),
          peer_id: { _: 'peerChat', chat_id: updatesObj.chat_id },
          from_id: { _: 'peerUser', user_id: updatesObj.from_id },
          message: updatesObj.message,
          date: updatesObj.date,
          fwd_from: updatesObj.fwd_from,
          via_bot_id: updatesObj.via_bot_id,
          reply_to: updatesObj.reply_to,
          entities: updatesObj.entities,
          ttl_period: updatesObj.ttl_period,
        },
        pts: updatesObj.pts,
        pts_count: updatesObj.pts_count,
      };
      this._emitSingleUpdate(normalized, entityContext);
      return;
    }

    if (updatesObj._ === 'updates' || updatesObj._ === 'updatesCombined') {
      if (updatesObj.date) this.state.date = Math.max(this.state.date, Number(updatesObj.date));
      if (updatesObj.seq) this.state.seq = Math.max(this.state.seq, Number(updatesObj.seq));
      for (const upd of updatesObj.updates || []) {
        this._emitSingleUpdate(upd, entityContext);
      }
      this.saveSessionToStore().catch(() => {});
    }
  }

  _emitSingleUpdate(update, context = {}) {
    if (!update || !update._) return;
    this.stats.updatesReceived += 1;
    if (typeof update.pts === 'number' && !update.channel_id) {
      this.state.pts = Math.max(this.state.pts, update.pts);
    }
    if (typeof update.qts === 'number') {
      this.state.qts = Math.max(this.state.qts, update.qts);
    }
    this.emit('update', update, context);
    this.emit(`update:${update._}`, update, context);
  }

  async syncDifference() {
    if (!this.authorized || !this.connected) return null;
    if (!this.state.pts || !this.state.date) {
      const st = await this.invoke('updates.getState');
      if (st && st._ === 'updates.state') {
        this.state = {
          pts: Number(st.pts || 0),
          qts: Number(st.qts || 0),
          date: Number(st.date || 0),
          seq: Number(st.seq || 0),
        };
        await this.saveSessionToStore();
      }
      return st;
    }

    const diff = await this.invoke('updates.getDifference', {
      pts: this.state.pts,
      date: this.state.date,
      qts: this.state.qts,
    });
    this._harvestEntities(diff);

    if (diff && (diff._ === 'updates.difference' || diff._ === 'updates.differenceSlice')) {
      const ctx = { users: diff.users || [], chats: diff.chats || [] };
      for (const msg of diff.new_messages || []) {
        this._emitSingleUpdate({ _: 'updateNewMessage', message: msg }, ctx);
      }
      for (const upd of diff.other_updates || []) {
        this._emitSingleUpdate(upd, ctx);
      }
      const nextState = diff.state || diff.intermediate_state;
      if (nextState) {
        this.state = {
          pts: Number(nextState.pts || this.state.pts),
          qts: Number(nextState.qts || this.state.qts),
          date: Number(nextState.date || this.state.date),
          seq: Number(nextState.seq || this.state.seq),
        };
        await this.saveSessionToStore();
      }
    }
    return diff;
  }

  async migrateToDc(targetDcId) {
    const nextDc = Number(targetDcId);
    if (!nextDc || nextDc === this.dcId) return;
    await this.connect(nextDc);
  }

  async signInBot(botToken) {
    if (!this.connected) {
      await this.connect(this.dcId);
    }
    if (!this.apiId || !this.apiHash) {
      throw new Error('api_id dan api_hash wajib diisi untuk autentikasi MTProto Bot.');
    }
    if (!botToken || !String(botToken).includes(':')) {
      throw new Error('Format bot_token tidak valid (harus berupa <bot_id>:<secret>).');
    }

    // Check if existing session is already authorized
    if (this.authorized) {
      try {
        const users = await this.invoke('users.getUsers', { id: [{ _: 'inputUserSelf' }] });
        if (Array.isArray(users) && users[0] && users[0]._ === 'user') {
          this.me = users[0];
          this._harvestEntities({ users });
          await this._postAuthorizeSetup();
          return this.me;
        }
      } catch (err) {
        // Session invalid/revoked -> re-authorize with bot token
        this.authorized = false;
      }
    }

    const auth = await this.invoke('auth.importBotAuthorization', {
      flags: 0,
      api_id: this.apiId,
      api_hash: this.apiHash,
      bot_auth_token: String(botToken).trim(),
    });

    if (auth && auth.user) {
      this.me = auth.user;
      this._harvestEntities({ users: [auth.user] });
    }
    this.authorized = true;
    await this.saveSessionToStore();
    await this._postAuthorizeSetup();
    this.emit('authorized', this.me);
    return this.me;
  }

  async _postAuthorizeSetup() {
    try {
      const cfg = await this.invoke('help.getConfig');
      if (cfg && cfg._ === 'config') {
        this.config = cfg;
        dcRegistry.updateFromConfig(cfg, this.testMode);
      }
    } catch (_) {
      // non-fatal
    }

    try {
      const st = await this.invoke('updates.getState');
      if (st && st._ === 'updates.state') {
        this.state = {
          pts: Number(st.pts || 0),
          qts: Number(st.qts || 0),
          date: Number(st.date || 0),
          seq: Number(st.seq || 0),
        };
        await this.saveSessionToStore();
      }
    } catch (_) {
      // non-fatal
    }
  }

  /**
   * Opens or returns a cross-DC MTProto client authorized via auth.exportAuthorization / auth.importAuthorization
   * Used for FILE_MIGRATE_X downloads/uploads on remote DCs
   */
  async getExportedDcClient(targetDcId) {
    const id = Number(targetDcId);
    if (id === this.dcId) return this;

    const existing = this.dcExportedClients.get(id);
    if (existing && existing.connected && existing.authorized) {
      return existing;
    }

    const exported = await this.invoke('auth.exportAuthorization', { dc_id: id });
    const subClient = new MTProtoClient({
      apiId: this.apiId,
      apiHash: this.apiHash,
      dcId: id,
      testMode: this.testMode,
      transportMode: this.transportMode,
      proxySecret: this.proxySecret,
      extraRsaPems: this.extraRsaPems,
      sessionStore: this.sessionStore,
      autoReconnect: false,
    });
    await subClient.connect(id);
    await subClient.invoke('auth.importAuthorization', {
      id: exported.id,
      bytes: exported.bytes,
    });
    subClient.authorized = true;
    await subClient.saveSessionToStore();
    this.dcExportedClients.set(id, subClient);
    return subClient;
  }

  _handleTransportError(code) {
    this.emit('log', { level: 'error', message: `MTProto Transport Error -${code} pada DC${this.dcId}` });
    if (code === 404) {
      // Auth key not recognized by server -> wipe local authKey and reconnect
      this.authKey = null;
      this.authKeyId = null;
      this.authorized = false;
    }
    this._handleTransportClose();
  }

  _handleTransportClose() {
    const wasConnected = this.connected;
    this.connected = false;
    this._clearTimers();

    // Reject all in-flight RPCs cleanly
    for (const [msgId, entry] of this.pendingRequests.entries()) {
      clearTimeout(entry.timer);
      entry.reject(new Error('Koneksi MTProto terputus sebelum menerima balasan RPC.'));
      this.pendingRequests.delete(msgId);
    }

    if (wasConnected) {
      this.emit('disconnected', { dcId: this.dcId, explicit: this.explicitlyClosed });
    }

    if (!this.explicitlyClosed && this.autoReconnect) {
      this.reconnectAttempts += 1;
      const delayMs = Math.min(30000, 2000 * 2 ** Math.min(this.reconnectAttempts - 1, 4));
      this.emit('log', {
        level: 'warning',
        message: `Koneksi MTProto terputus. Mencoba hubungkan ulang dalam ${Math.round(delayMs / 1000)} detik...`,
      });
      this.reconnectTimer = setTimeout(() => {
        if (this.explicitlyClosed) return;
        this.connect(this.dcId)
          .then(() => {
            if (this.authorized) {
              return this.syncDifference().catch(() => {});
            }
            return null;
          })
          .catch((err) => {
            this.emit('log', { level: 'error', message: `Reconnect gagal: ${err.message}` });
            this._handleTransportClose();
          });
      }, delayMs);
      if (typeof this.reconnectTimer.unref === 'function') this.reconnectTimer.unref();
    }
  }

  async disconnect() {
    this.explicitlyClosed = true;
    this._clearTimers();
    this.connected = false;

    for (const [, sub] of this.dcExportedClients.entries()) {
      await sub.disconnect().catch(() => {});
    }
    this.dcExportedClients.clear();

    for (const [msgId, entry] of this.pendingRequests.entries()) {
      clearTimeout(entry.timer);
      entry.reject(new Error('MTProto client dihentikan.'));
      this.pendingRequests.delete(msgId);
    }

    if (this.transport) {
      this._detachTransport(this.transport);
      this.transport.close();
      this.transport = null;
    }
    this.emit('disconnected', { dcId: this.dcId, explicit: true });
  }
}

module.exports = {
  MTProtoClient,
  TelegramRpcError,
  randomInt64,
};
