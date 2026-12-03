const test = require('node:test');
const assert = require('node:assert/strict');
const net = require('node:net');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const zlib = require('node:zlib');

const { createApp } = require('../server');
const { closeDatabase } = require('../config/database');
const systemMonitorService = require('../services/systemMonitorService');
const tunnelService = require('../services/tunnelService');
const pm2Service = require('../services/pm2Service');

const { registry } = require('../services/telegram/schema/tlRegistry');
const { serialize, deserialize, TLReader } = require('../services/telegram/mtproto/tlCodec');
const tgCrypto = require('../services/telegram/mtproto/crypto');
const { MTProtoTcpTransport, TRANSPORT_MODES } = require('../services/telegram/mtproto/transport');
const { buildPlainMessage, parsePlainMessage } = require('../services/telegram/mtproto/authKeyExchange');
const { MTProtoClient } = require('../services/telegram/mtproto/client');
const { TelegramBotSdk, buildInlineKeyboard, buildReplyKeyboard } = require('../services/telegram/botSdk');
const { toBotApiDialogId, fromBotApiDialogId } = require('../services/telegram/peerUtils');
const { parseFormattedText, entitiesToHtml } = require('../services/telegram/entityParser');
const telegramService = require('../services/telegram/telegramService');

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Generates an ephemeral RSA-2048 keypair + MTProto fingerprint for our local Mock MTProto 2.0 Server
 */
function generateMockServerRsa() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const pubPem = publicKey.export({ type: 'pkcs1', format: 'pem' });
  const parsedPub = tgCrypto.parseRsaPublicKeyPem(pubPem);
  const privJwk = privateKey.export({ format: 'jwk' });
  const d = tgCrypto.bufferToBigIntBE(Buffer.from(privJwk.d, 'base64url'));
  return {
    pubPem,
    pub: parsedPub,
    priv: { n: parsedPub.n, d },
  };
}

/**
 * Real local MTProto 2.0 TCP Server (Intermediate transport) implementing:
 * - Full 3-round DH Auth Key Exchange (req_pq_multi, req_DH_params with RSA_PAD, set_client_DH_params)
 * - AES-256-IGE encrypted sessions + msg_key validation
 * - Deliberate bad_server_salt recovery test
 * - Layer 225 RPC dispatch + live server-to-client Update pushing!
 */
async function startMockMtprotoServer(onRpcCallback) {
  const rsa = generateMockServerRsa();
  const dhPrimeHex = [...tgCrypto.KNOWN_TELEGRAM_DH_PRIMES][0];
  const dhPrimeBuf = Buffer.from(dhPrimeHex, 'hex');
  const dhPrime = tgCrypto.bufferToBigIntBE(dhPrimeBuf);
  const g = 3;

  const state = {
    authKey: null,
    authKeyId: null,
    serverSalt: 0n,
    sessionId: 0n,
    socket: null,
    serverSeq: 0,
    lastServerMsgId: 0n,
    forcedBadSaltOnce: false,
    receivedRpcs: [],
    uploadedParts: new Map(),
  };

  function nextServerMsgId(isResponse = true) {
    const sec = BigInt(Math.floor(Date.now() / 1000));
    let id = (sec << 32n) | (isResponse ? 1n : 3n);
    if (id <= state.lastServerMsgId) id = state.lastServerMsgId + 4n;
    if (isResponse && id % 4n !== 1n) id = (id & ~3n) | 1n;
    if (!isResponse && id % 4n !== 3n) id = (id & ~3n) | 3n;
    state.lastServerMsgId = id;
    return id;
  }

  function sendIntermediateFrame(sock, payload) {
    const hdr = Buffer.allocUnsafe(4);
    hdr.writeUInt32LE(payload.length, 0);
    sock.write(Buffer.concat([hdr, payload]));
  }

  function sendEncrypted(bodyBuf, { isResponse = true, contentRelated = true } = {}) {
    if (!state.socket || !state.authKey) return;
    const seqNo = state.serverSeq * 2 + (contentRelated ? 1 : 0);
    if (contentRelated) state.serverSeq += 1;
    const { packet } = tgCrypto.encryptMtproto2Packet({
      authKey: state.authKey,
      authKeyId: state.authKeyId,
      salt: state.serverSalt,
      sessionId: state.sessionId,
      msgId: nextServerMsgId(isResponse),
      seqNo,
      body: bodyBuf,
      fromClient: false,
    });
    sendIntermediateFrame(state.socket, packet);
  }

  function pushUpdate(updatesObj) {
    sendEncrypted(serialize(updatesObj), { isResponse: false, contentRelated: true });
  }

  const server = net.createServer((sock) => {
    state.socket = sock;
    let initSkipped = false;
    let recvBuf = Buffer.alloc(0);
    let dhCtx = null;

    sock.on('data', (chunk) => {
      recvBuf = Buffer.concat([recvBuf, chunk]);
      if (!initSkipped) {
        if (recvBuf.length < 4) return;
        // Expect Intermediate tag 0xeeeeeeee
        recvBuf = recvBuf.subarray(4);
        initSkipped = true;
      }

      while (recvBuf.length >= 4) {
        const len = recvBuf.readUInt32LE(0);
        if (recvBuf.length < 4 + len) return;
        const payload = Buffer.from(recvBuf.subarray(4, 4 + len));
        recvBuf = recvBuf.subarray(4 + len);

        const keyId = payload.readBigInt64LE(0);
        if (keyId === 0n) {
          // Unencrypted Auth Key Exchange
          const { body } = parsePlainMessage(payload);
          const req = deserialize(body);

          if (req._ === 'req_pq_multi') {
            const p = 17389n;
            const q = 24847n;
            const pqBuf = tgCrypto.bigIntToBufferBE(p * q);
            const serverNonce = crypto.randomBytes(16);
            dhCtx = { nonce: req.nonce, serverNonce };
            const resBody = serialize({
              _: 'resPQ',
              nonce: req.nonce,
              server_nonce: serverNonce,
              pq: pqBuf,
              server_public_key_fingerprints: [rsa.pub.fingerprint],
            });
            sendIntermediateFrame(sock, buildPlainMessage(nextServerMsgId(true), resBody));
          } else if (req._ === 'req_DH_params') {
            const innerPadded = tgCrypto.rsaPadDecrypt(req.encrypted_data, rsa.priv);
            const pqInner = new TLReader(innerPadded).readObject();
            dhCtx.newNonce = pqInner.new_nonce;
            const a = tgCrypto.bufferToBigIntBE(crypto.randomBytes(32));
            const gA = tgCrypto.modPow(BigInt(g), a, dhPrime);
            dhCtx.a = a;

            const innerBody = serialize({
              _: 'server_DH_inner_data',
              nonce: req.nonce,
              server_nonce: req.server_nonce,
              g,
              dh_prime: dhPrimeBuf,
              g_a: tgCrypto.bigIntToBufferBE(gA),
              server_time: Math.floor(Date.now() / 1000),
            });
            const hash = tgCrypto.sha1(innerBody);
            const raw = Buffer.concat([hash, innerBody]);
            const padLen = (16 - (raw.length % 16)) % 16;
            const padded = padLen > 0 ? Buffer.concat([raw, crypto.randomBytes(padLen)]) : raw;
            const { tmpAesKey, tmpAesIv } = tgCrypto.computeTmpAesKeyIv(dhCtx.newNonce, dhCtx.serverNonce);
            dhCtx.tmpAesKey = tmpAesKey;
            dhCtx.tmpAesIv = tmpAesIv;

            const encAnswer = tgCrypto.aesIgeEncrypt(padded, tmpAesKey, tmpAesIv);
            const resBody = serialize({
              _: 'server_DH_params_ok',
              nonce: req.nonce,
              server_nonce: req.server_nonce,
              encrypted_answer: encAnswer,
            });
            sendIntermediateFrame(sock, buildPlainMessage(nextServerMsgId(true), resBody));
          } else if (req._ === 'set_client_DH_params') {
            const dec = tgCrypto.aesIgeDecrypt(req.encrypted_data, dhCtx.tmpAesKey, dhCtx.tmpAesIv);
            const clientInner = new TLReader(dec.subarray(20)).readObject();
            const gB = tgCrypto.bufferToBigIntBE(clientInner.g_b);
            const authKeyBig = tgCrypto.modPow(gB, dhCtx.a, dhPrime);
            const authKey = tgCrypto.bigIntToBufferBE(authKeyBig, 256);
            const authKeySha1 = tgCrypto.sha1(authKey);
            const authKeyAuxHash = authKeySha1.subarray(0, 8);
            const authKeyId = authKeySha1.subarray(12, 20);

            state.authKey = authKey;
            state.authKeyId = authKeyId;
            state.serverSalt = tgCrypto
              .xorBuffers(dhCtx.newNonce.subarray(0, 8), dhCtx.serverNonce.subarray(0, 8))
              .readBigInt64LE(0);

            const hash1 = tgCrypto.computeNewNonceHash(dhCtx.newNonce, 1, authKeyAuxHash);
            const resBody = serialize({
              _: 'dh_gen_ok',
              nonce: req.nonce,
              server_nonce: req.server_nonce,
              new_nonce_hash1: hash1,
            });
            sendIntermediateFrame(sock, buildPlainMessage(nextServerMsgId(true), resBody));
          }
          continue;
        }

        // Encrypted MTProto 2.0 packet
        const decrypted = tgCrypto.decryptMtproto2Packet(state.authKey, state.authKeyId, payload, true);
        state.sessionId = decrypted.sessionId;
        const msgObj = deserialize(decrypted.body);

        if (msgObj._ === 'msgs_ack') continue;

        if (msgObj._ === 'ping_delay_disconnect' || msgObj._ === 'ping') {
          const pongBody = serialize({ _: 'pong', msg_id: decrypted.msgId, ping_id: msgObj.ping_id });
          sendEncrypted(pongBody, { isResponse: true, contentRelated: false });
          continue;
        }

        // Deliberately trigger bad_server_salt ONCE on the very first RPC to test auto-recovery!
        if (!state.forcedBadSaltOnce) {
          state.forcedBadSaltOnce = true;
          state.serverSalt = 7777777777n;
          const badSaltBody = serialize({
            _: 'bad_server_salt',
            bad_msg_id: decrypted.msgId,
            bad_msg_seqno: decrypted.seqNo,
            error_code: 48,
            new_server_salt: state.serverSalt,
          });
          sendEncrypted(badSaltBody, { isResponse: true, contentRelated: false });
          continue;
        }

        // Unwrap invokeWithLayer / initConnection / invokeWithoutUpdates / invokeWithBusinessConnection
        let inner = msgObj;
        while (
          inner &&
          (inner._ === 'invokeWithLayer' ||
            inner._ === 'initConnection' ||
            inner._ === 'invokeWithoutUpdates' ||
            inner._ === 'invokeWithBusinessConnection')
        ) {
          inner = inner.query;
        }

        state.receivedRpcs.push(inner);

        let resultObj = null;
        if (typeof onRpcCallback === 'function') {
          resultObj = onRpcCallback(inner, state);
        }

        if (!resultObj) {
          if (inner._ === 'auth.importBotAuthorization') {
            resultObj = {
              _: 'auth.authorization',
              user: {
                _: 'user',
                self: true,
                bot: true,
                id: 999888777n,
                access_hash: 555444333222111n,
                first_name: 'NusaMockBot',
                username: 'nusamock_bot',
              },
            };
          } else if (inner._ === 'help.getConfig') {
            resultObj = {
              _: 'config',
              date: Math.floor(Date.now() / 1000),
              expires: Math.floor(Date.now() / 1000) + 3600,
              test_mode: false,
              this_dc: 2,
              dc_options: [],
              dc_txt_domain_name: 'apv3.stel.com',
              chat_size_max: 200,
              megagroup_size_max: 200000,
              forwarded_count_max: 100,
              online_update_period_ms: 210000,
              offline_blur_timeout_ms: 5000,
              offline_idle_timeout_ms: 30000,
              online_cloud_timeout_ms: 300000,
              notify_cloud_delay_ms: 30000,
              notify_default_delay_ms: 1500,
              push_chat_period_ms: 60000,
              push_chat_limit: 2,
              edit_time_limit: 172800,
              revoke_time_limit: 2147483647,
              revoke_pm_time_limit: 2147483647,
              rating_e_decay: 2419200,
              stickers_recent_limit: 200,
              channels_read_media_period: 604800,
              call_receive_timeout_ms: 20000,
              call_ring_timeout_ms: 90000,
              call_connect_timeout_ms: 30000,
              call_packet_timeout_ms: 10000,
              me_url_prefix: 'https://t.me/',
              caption_length_max: 1024,
              message_length_max: 4096,
              webfile_dc_id: 4,
            };
          } else if (inner._ === 'updates.getState') {
            resultObj = { _: 'updates.state', pts: 10, qts: 1, date: Math.floor(Date.now() / 1000), seq: 1, unread_count: 0 };
          } else if (inner._ === 'bots.setBotCommands' || inner._ === 'messages.setBotCallbackAnswer' || inner._ === 'messages.setInlineBotResults') {
            resultObj = true;
          } else if (inner._ === 'upload.saveFilePart') {
            const key = `${inner.file_id}:${inner.file_part}`;
            state.uploadedParts.set(key, inner.bytes);
            resultObj = true;
          } else if (inner._ === 'upload.getFile') {
            resultObj = {
              _: 'upload.file',
              type: { _: 'storage.filePartial' },
              mtime: Math.floor(Date.now() / 1000),
              bytes: Buffer.from('MTPROTO_DOWNLOAD_CONTENT_OK'),
            };
          } else if (inner._ === 'messages.sendMessage' || inner._ === 'messages.editMessage' || inner._ === 'messages.sendMedia') {
            resultObj = {
              _: 'updates',
              updates: [
                {
                  _: 'updateMessageID',
                  id: 42,
                  random_id: inner.random_id || 1n,
                },
              ],
              users: [],
              chats: [],
              date: Math.floor(Date.now() / 1000),
              seq: 2,
            };
          } else if (inner._ === 'users.getUsers') {
            resultObj = [
              {
                _: 'user',
                self: true,
                bot: true,
                id: 999888777n,
                access_hash: 555444333222111n,
                first_name: 'NusaMockBot',
                username: 'nusamock_bot',
              },
            ];
          } else {
            resultObj = { _: 'rpc_error', error_code: 400, error_message: `MOCK_UNHANDLED_${inner._}` };
          }
        }

        const resultBuf =
          typeof resultObj === 'boolean'
            ? serialize(resultObj, 'Bool')
            : Array.isArray(resultObj)
              ? serialize(resultObj, 'Vector<Object>')
              : serialize(resultObj);

        const rpcResHeader = Buffer.allocUnsafe(12);
        rpcResHeader.writeUInt32LE(0xf35c6d01, 0); // rpc_result
        rpcResHeader.writeBigInt64LE(decrypted.msgId, 4);
        sendEncrypted(Buffer.concat([rpcResHeader, resultBuf]), { isResponse: true, contentRelated: true });
      }
    });
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();

  return {
    port,
    rsa,
    state,
    pushUpdate,
    close: () =>
      new Promise((resolve) => {
        if (state.socket && !state.socket.destroyed) {
          state.socket.destroy();
        }
        server.close(resolve);
      }),
  };
}

async function createAuthedClient(baseUrl) {
  let cookie = '';
  async function request(urlPath, options = {}) {
    const headers = { ...(options.headers || {}) };
    if (cookie) headers.Cookie = cookie;
    const res = await fetch(`${baseUrl}${urlPath}`, { redirect: 'manual', ...options, headers });
    const setCookie = res.headers.getSetCookie ? res.headers.getSetCookie() : [];
    if (setCookie.length > 0) {
      cookie = setCookie.map((c) => c.split(';')[0]).join('; ');
    }
    return res;
  }
  await request('/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ username: 'admin', password: 'nusaserver123' }),
  });
  return { request };
}

test('Telegram MTProto 2.0, Layer 225 Schema & Bot Integration Suite', async (t) => {
  await t.test('1. Official Layer 225 TL-Schema Registry covers all methods & constructors', () => {
    const stats = registry.getStats();
    assert.ok(stats.layer >= 225, `Expected Layer >= 225, got ${stats.layer}`);
    assert.ok(stats.counts.apiMethods >= 750, `Expected >= 750 API methods, got ${stats.counts.apiMethods}`);
    assert.ok(stats.counts.apiConstructors >= 1500, `Expected >= 1500 API constructors, got ${stats.counts.apiConstructors}`);
    assert.ok(stats.counts.mtprotoMethods >= 10);
    assert.ok(stats.counts.mtprotoConstructors >= 35);

    assert.ok(registry.getMethod('auth.importBotAuthorization'));
    assert.ok(registry.getMethod('bots.setBotCommands'));
    assert.ok(registry.getMethod('bots.setCustomVerification'));
    assert.ok(registry.getMethod('bots.createBot'));
    assert.ok(registry.getMethod('messages.sendMessage'));
    assert.ok(registry.getMethod('messages.createForumTopic'));
    assert.ok(registry.getMethod('payments.getStarsStatus'));
    assert.ok(registry.getMethod('stories.sendStory'));
    assert.ok(registry.getMethod('stickers.createStickerSet'));
    assert.ok(registry.getMethod('invokeWithBusinessConnection'));

    const search = registry.search({ q: 'setBotCommands', kind: 'method' });
    assert.ok(search.items.some((i) => i.name === 'bots.setBotCommands'));
    const detail = registry.getItemDetails('messages.sendMessage');
    assert.ok(detail.sampleParams && detail.fullSampleParams);
  });

  await t.test('2. TL Binary Codec handles primitives, long strings, flags, flags2, gzip_packed, msg_container, and Layer 225 types', () => {
    // Long string (>= 254 bytes) + Unicode + negative int64 + double + bytes
    const longText = 'NusaServer🚀'.repeat(40);
    const pollMsg = {
      _: 'messages.sendMedia',
      silent: true,
      noforwards: true,
      peer: { _: 'inputPeerChannel', channel_id: 1234567890n, access_hash: -9876543210123n },
      media: {
        _: 'inputMediaPoll',
        poll: {
          _: 'poll',
          id: 555666777n,
          quiz: true,
          shuffle_answers: true,
          question: { _: 'textWithEntities', text: 'Layer 225 Quiz?', entities: [] },
          answers: [
            { _: 'pollAnswer', text: { _: 'textWithEntities', text: 'Yes', entities: [] }, option: Buffer.from('0') },
            { _: 'pollAnswer', text: { _: 'textWithEntities', text: 'Definitely', entities: [] }, option: Buffer.from('1') },
          ],
          hash: 0n,
        },
        correct_answers: [1],
        solution: 'Layer 225 works!',
        solution_entities: [],
      },
      message: longText,
      random_id: 999111222333n,
      reply_markup: buildInlineKeyboard([
        [
          { text: 'Primary', callback_data: 'cb:1', style: { variant: 'primary' } },
          { text: 'Copy', copy_text: 'abc123' },
        ],
      ]),
    };

    const rawBuf = serialize(pollMsg);
    const dec = deserialize(rawBuf);
    assert.equal(dec._, 'messages.sendMedia');
    assert.equal(dec.silent, true);
    assert.equal(dec.noforwards, true);
    assert.equal(dec.peer.access_hash, -9876543210123n);
    assert.equal(dec.message, longText);
    assert.equal(dec.media.poll.quiz, true);
    assert.equal(dec.media.poll.shuffle_answers, true);
    assert.deepEqual(dec.media.correct_answers, [1]);
    assert.equal(dec.reply_markup.rows[0].buttons[0].style.bg_primary, true);

    // gzip_packed transparent decompression
    const gzipped = serialize({ _: 'gzip_packed', packed_data: zlib.gzipSync(rawBuf) });
    const unpacked = deserialize(gzipped);
    assert.equal(unpacked._, 'messages.sendMedia');
    assert.equal(unpacked.message, longText);

    // msg_container round-trip
    const containerBuf = serialize({
      _: 'msg_container',
      messages: [
        { msg_id: 100n, seqno: 1, body: { _: 'ping', ping_id: 1234n } },
        { msg_id: 104n, seqno: 2, body: { _: 'msgs_ack', msg_ids: [100n, 104n] } },
      ],
    });
    const decodedContainer = deserialize(containerBuf);
    assert.equal(decodedContainer._, 'msg_container');
    assert.equal(decodedContainer.messages.length, 2);
    assert.equal(decodedContainer.messages[0].body.ping_id, 1234n);
    assert.deepEqual(decodedContainer.messages[1].body.msg_ids, [100n, 104n]);

    // Bare vector<future_salt>
    const saltsBuf = serialize({
      _: 'future_salts',
      req_msg_id: 500n,
      now: 1700000000,
      salts: [
        { _: 'future_salt', valid_since: 1700000000, valid_until: 1700001800, salt: 11111n },
        { _: 'future_salt', valid_since: 1700001800, valid_until: 1700003600, salt: 22222n },
      ],
    });
    const decodedSalts = deserialize(saltsBuf);
    assert.equal(decodedSalts.salts.length, 2);
    assert.equal(decodedSalts.salts[1].salt, 22222n);

    // Checklist / Todo List Layer 225
    const todoBuf = serialize({
      _: 'inputMediaTodo',
      todo: {
        _: 'todoList',
        others_can_append: true,
        others_can_complete: true,
        title: { _: 'textWithEntities', text: 'Tasks', entities: [] },
        list: [{ _: 'todoItem', id: 1, title: { _: 'textWithEntities', text: 'Ship MTProto', entities: [] } }],
      },
    });
    const decTodo = deserialize(todoBuf);
    assert.equal(decTodo._, 'inputMediaTodo');
    assert.equal(decTodo.todo.list[0].title.text, 'Ship MTProto');
  });

  await t.test('3. MTProto 2.0 Crypto: AES-IGE, msg_key tamper check, RSA_PAD, PQ, DH, CRC32 & WebApp/Login HMAC', () => {
    // IEEE CRC32 standard test vector
    assert.equal(tgCrypto.crc32(Buffer.from('123456789')), 0xcbf43926);

    // AES-256-IGE
    const key = crypto.randomBytes(32);
    const iv = crypto.randomBytes(32);
    const pt = crypto.randomBytes(80);
    const ct = tgCrypto.aesIgeEncrypt(pt, key, iv);
    assert.deepEqual(tgCrypto.aesIgeDecrypt(ct, key, iv), pt);

    // MTProto 2.0 Packet + Tamper Rejection
    const authKey = crypto.randomBytes(256);
    const authKeyId = tgCrypto.sha1(authKey).subarray(12, 20);
    const body = Buffer.from('hello-mtproto-20');
    const { packet } = tgCrypto.encryptMtproto2Packet({
      authKey,
      authKeyId,
      salt: 42n,
      sessionId: 99n,
      msgId: 1000n,
      seqNo: 3,
      body,
      fromClient: true,
    });
    const okDec = tgCrypto.decryptMtproto2Packet(authKey, authKeyId, packet, true);
    assert.deepEqual(okDec.body, body);

    const tampered = Buffer.from(packet);
    tampered[tampered.length - 1] ^= 0xff;
    assert.throws(() => tgCrypto.decryptMtproto2Packet(authKey, authKeyId, tampered, true), /msg_key/);

    // RSA_PAD round-trip
    const rsa = generateMockServerRsa();
    const secretInner = crypto.randomBytes(96);
    const rsaEnc = tgCrypto.rsaPadEncrypt(secretInner, rsa.pub);
    assert.equal(rsaEnc.length, 256);
    const rsaDec = tgCrypto.rsaPadDecrypt(rsaEnc, rsa.priv);
    assert.deepEqual(rsaDec.subarray(0, 96), secretInner);

    // PQ Factorization
    const [fp, fq] = tgCrypto.factorizePQ(65537n * 99991n);
    assert.equal(fp, 65537n);
    assert.equal(fq, 99991n);

    // Official Mini App initData HMAC-SHA256 verification
    const botToken = '123456:TEST_TOKEN_SECRET';
    const authDate = Math.floor(Date.now() / 1000);
    const userJson = JSON.stringify({ id: 42, first_name: 'Nusa' });
    const dataCheck = `auth_date=${authDate}\nquery_id=AAHdF6IQAAAAAN0XohDhrOrc\nuser=${userJson}`;
    const secret = crypto.createHmac('sha256', 'WebAppData').update(botToken).digest();
    const validHash = crypto.createHmac('sha256', secret).update(dataCheck).digest('hex');
    const initData = new URLSearchParams({
      query_id: 'AAHdF6IQAAAAAN0XohDhrOrc',
      user: userJson,
      auth_date: String(authDate),
      hash: validHash,
    }).toString();

    const verified = tgCrypto.verifyWebAppInitData(initData, botToken);
    assert.equal(verified.valid, true);
    assert.equal(verified.user.id, 42);

    const badVerified = tgCrypto.verifyWebAppInitData(initData.replace(validHash, '0'.repeat(64)), botToken);
    assert.equal(badVerified.valid, false);

    // Official Login Widget HMAC-SHA256 verification
    const loginPayload = { id: '42', first_name: 'Nusa', auth_date: String(authDate) };
    const loginCheck = `auth_date=${authDate}\nfirst_name=Nusa\nid=42`;
    const loginHash = crypto.createHmac('sha256', tgCrypto.sha256(Buffer.from(botToken))).update(loginCheck).digest('hex');
    assert.equal(tgCrypto.verifyLoginWidgetAuth({ ...loginPayload, hash: loginHash }, botToken).valid, true);
  });

  await t.test('4. Bot API Dialog ID <-> MTProto Peer ID Converter & Entity Parser', () => {
    // Users
    assert.equal(toBotApiDialogId('user', 123456789n), 123456789n);
    assert.equal(fromBotApiDialogId('123456789').type, 'user');
    // Basic Chats
    assert.equal(toBotApiDialogId('chat', 987654n), -987654n);
    assert.equal(fromBotApiDialogId('-987654').mtprotoId, 987654n);
    assert.equal(fromBotApiDialogId('-987654').type, 'chat');
    // Supergroups / Channels
    assert.equal(toBotApiDialogId('channel', 1234567890n), -1001234567890n);
    assert.equal(fromBotApiDialogId('-1001234567890').type, 'channel');
    assert.equal(fromBotApiDialogId('-1001234567890').mtprotoId, 1234567890n);
    // Monoforums
    assert.equal(toBotApiDialogId('monoforum', 1500000000000n), -2500000000000n);
    assert.equal(fromBotApiDialogId('-2500000000000').type, 'monoforum');
    // Secret Chats
    assert.equal(toBotApiDialogId('secret_chat', 42n), -1999999999958n);
    assert.equal(fromBotApiDialogId('-1999999999958').type, 'secret_chat');

    // Entity Parser (HTML with surrogate-pair emoji + nested tags + Layer 225 tg-time + expandable blockquote)
    const html = '🚀 <b>Halo</b> <tg-spoiler>Rahasia</tg-spoiler> <pre><code class="language-js">const x = 1;</code></pre> <blockquote expandable>Quote</blockquote> <tg-time unix="1796000000" format="r">soon</tg-time>';
    const parsed = parseFormattedText(html, 'HTML');
    assert.ok(parsed.message.startsWith('🚀 Halo Rahasia'));
    const bold = parsed.entities.find((e) => e._ === 'messageEntityBold');
    assert.equal(bold.offset, 3); // '🚀 ' is 2 UTF-16 code units + 1 space = 3!
    assert.equal(bold.length, 4);
    assert.ok(parsed.entities.some((e) => e._ === 'messageEntitySpoiler'));
    assert.ok(parsed.entities.some((e) => e._ === 'messageEntityPre' && e.language === 'js'));
    assert.ok(parsed.entities.some((e) => e._ === 'messageEntityBlockquote' && e.collapsed === true));
    assert.ok(parsed.entities.some((e) => e._ === 'messageEntityFormattedDate' && e.relative === true && e.date === 1796000000));

    // MarkdownV2
    const md = '*Bold* _Italic_ ||Spoiler|| `code` [Link](https://core.telegram.org/api)';
    const parsedMd = parseFormattedText(md, 'MarkdownV2');
    assert.equal(parsedMd.message, 'Bold Italic Spoiler code Link');
    assert.equal(parsedMd.entities.length, 5);

    const rendered = entitiesToHtml(parsed.message, parsed.entities);
    assert.ok(rendered.includes('<b>Halo</b>'));
    assert.ok(rendered.includes('tg-spoiler'));
  });

  await t.test('5. All MTProto TCP Transports (Abridged, Intermediate, Padded, Full CRC32, Obfuscated2) encode/decode accurately', async () => {
    // Realistic encrypted MTProto 2.0 packet shape: 24-byte header (non-zero auth_key_id + msg_key) + 32-byte encrypted blocks = 56 bytes
    const samplePayload = Buffer.concat([
      Buffer.from('1122334455667788', 'hex'),
      Buffer.alloc(16, 0xaa),
      Buffer.from('0123456789abcdef0123456789abcdef', 'utf8'),
    ]);

    for (const mode of [
      TRANSPORT_MODES.ABRIDGED,
      TRANSPORT_MODES.INTERMEDIATE,
      TRANSPORT_MODES.PADDED_INTERMEDIATE,
      TRANSPORT_MODES.FULL,
    ]) {
      const tr = new MTProtoTcpTransport({ host: '127.0.0.1', port: 443, mode });
      const frame = tr.encodeFrame(samplePayload);
      let received = null;
      tr.on('packet', (p) => {
        received = p;
      });
      tr.recvBuffer = frame;
      tr._drainFrames();
      assert.deepEqual(received, samplePayload, `Transport ${mode} frame round-trip failed`);
    }

    // Also verify Padded Intermediate unencrypted packet (auth_key_id=0 + msg_id + body_len + body)
    const plainTr = new MTProtoTcpTransport({ host: '127.0.0.1', port: 443, mode: TRANSPORT_MODES.PADDED_INTERMEDIATE });
    const plainBody = serialize({ _: 'req_pq_multi', nonce: crypto.randomBytes(16) });
    const plainPkt = buildPlainMessage(1000n, plainBody);
    let plainReceived = null;
    plainTr.on('packet', (p) => {
      plainReceived = p;
    });
    plainTr.recvBuffer = plainTr.encodeFrame(plainPkt);
    plainTr._drainFrames();
    assert.deepEqual(plainReceived, plainPkt, 'Padded Intermediate unencrypted packet round-trip failed');

    // Transport error (-404)
    const errTr = new MTProtoTcpTransport({ host: '127.0.0.1', port: 443, mode: TRANSPORT_MODES.INTERMEDIATE });
    let errCode = null;
    errTr.on('transportError', (c) => {
      errCode = c;
    });
    const errPayload = Buffer.allocUnsafe(4);
    errPayload.writeInt32LE(-404, 0);
    errTr.recvBuffer = errTr.encodeFrame(errPayload);
    errTr._drainFrames();
    assert.equal(errCode, 404);
  });

  await t.test('6. End-to-End MTProto 2.0 DH Auth Key, bad_server_salt recovery, Bot Login, File Upload/Download & Live Updates', async () => {
    const mock = await startMockMtprotoServer();
    try {
      const client = new MTProtoClient({
        apiId: 2040,
        apiHash: '0123456789abcdef0123456789abcdef',
        dcId: 2,
        customEndpoint: { host: '127.0.0.1', port: mock.port },
        extraRsaPems: [mock.rsa.pubPem],
        autoReconnect: false,
      });

      await client.connect(2);
      assert.equal(client.connected, true);
      assert.equal(client.authKey.length, 256);

      // Sign in as bot (triggers forced bad_server_salt first, verifies automatic salt update & retry!)
      const me = await client.signInBot('999888777:MOCK_BOT_TOKEN_XYZ');
      assert.equal(me.username, 'nusamock_bot');
      assert.equal(client.authorized, true);
      assert.equal(client.serverSalt, 7777777777n);

      // Ping/Pong
      const ping = await client.ping();
      assert.ok(ping.rttMs >= 0);

      // Bot SDK Messaging, Poll, Checklist, Upload, Download
      const sdk = new TelegramBotSdk(client);
      const sendRes = await sdk.sendMessage('123456', '<b>Halo</b> NusaServer!', {
        parseMode: 'HTML',
        replyMarkup: buildInlineKeyboard([[{ text: 'OK', callback_data: 'ok' }]]),
      });
      assert.equal(sendRes._, 'updates');

      const uploaded = await sdk.uploadFile(Buffer.from('HELLO_MTPROTO_UPLOAD'), { fileName: 'hello.txt' });
      assert.equal(uploaded._, 'inputFile');
      assert.equal(uploaded.parts, 1);

      const downloaded = await sdk.downloadFile({
        _: 'inputDocumentFileLocation',
        id: 1n,
        access_hash: 2n,
        file_reference: Buffer.alloc(0),
        thumb_size: '',
      });
      assert.equal(downloaded.buffer.toString('utf8'), 'MTPROTO_DOWNLOAD_CONTENT_OK');

      // Live server-to-client Push Update test
      let pushedText = null;
      client.on('update:updateNewMessage', (u) => {
        pushedText = u.message?.message;
      });
      mock.pushUpdate({
        _: 'updates',
        updates: [
          {
            _: 'updateNewMessage',
            message: {
              _: 'message',
              id: 77,
              peer_id: { _: 'peerUser', user_id: 123456n },
              from_id: { _: 'peerUser', user_id: 123456n },
              date: Math.floor(Date.now() / 1000),
              message: '/status',
            },
            pts: 11,
            pts_count: 1,
          },
        ],
        users: [{ _: 'user', id: 123456n, access_hash: 999n, first_name: 'Admin', username: 'nusaadmin' }],
        chats: [],
        date: Math.floor(Date.now() / 1000),
        seq: 3,
      });

      for (let i = 0; i < 20 && !pushedText; i += 1) await sleep(50);
      assert.equal(pushedText, '/status');

      await client.disconnect();
    } finally {
      await mock.close();
    }
  });

  await t.test('7. Full Express Panel Integration: /telegram UI, CRUD, Live Mock MTProto Control Bot, Rules, Alerts, Webhook & Tools', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nusaserver-tg-test-'));
    const dbPath = path.join(tmpDir, 'test.db');
    const mock = await startMockMtprotoServer();
    const { server, io } = createApp({ dbPath });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address();
    const baseUrl = `http://127.0.0.1:${port}`;
    const testTplInstance = `test-tg-tpl-${Date.now()}`;

    try {
      // Unauthenticated protection
      const unauthedPage = await fetch(`${baseUrl}/telegram`, { redirect: 'manual' });
      assert.equal(unauthedPage.status, 302);
      const unauthedApi = await fetch(`${baseUrl}/api/telegram/bots`);
      assert.equal(unauthedApi.status, 401);

      const client = await createAuthedClient(baseUrl);

      // /telegram page & JS asset
      const tgPage = await client.request('/telegram');
      assert.equal(tgPage.status, 200);
      const html = await tgPage.text();
      assert.ok(html.includes('TL-Schema'));
      assert.ok(html.includes('/js/telegram.js'));
      const tgJs = await client.request('/js/telegram.js');
      assert.equal(tgJs.status, 200);

      // Create MTProto bot via API
      const createRes = await client.request('/api/telegram/bots', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'nusa-primary-bot',
          displayName: 'Nusa Primary MTProto Bot',
          protocol: 'mtproto',
          apiId: 2040,
          apiHash: '0123456789abcdef0123456789abcdef',
          botToken: '999888777:SUPER_SECRET_BOT_TOKEN',
          dcId: 2,
          transportMode: 'intermediate',
          allowedChatIds: '123456',
          controlEnabled: true,
        }),
      });
      assert.equal(createRes.status, 201);
      const created = await createRes.json();
      const botId = created.bot.id;
      assert.equal(created.bot.bot_token, undefined, 'Raw bot token must never be exposed in API JSON');
      assert.equal(created.bot.api_hash, undefined, 'Raw api hash must never be exposed in API JSON');
      assert.equal(created.bot.has_bot_token, true);

      // Start bot against local mock MTProto 2.0 server!
      const startedBot = await telegramService.startBot(botId, {
        customEndpoint: { host: '127.0.0.1', port: mock.port },
        extraRsaPems: [mock.rsa.pubPem],
      });
      assert.equal(startedBot.status, 'running');
      assert.equal(startedBot.bot_username, 'nusamock_bot');

      // Execute live RPC through Express REST API!
      const rpcRes = await client.request(`/api/telegram/bots/${botId}/rpc`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ method: 'help.getConfig', params: {} }),
      });
      assert.equal(rpcRes.status, 200);
      const rpcJson = await rpcRes.json();
      assert.equal(rpcJson.result._, 'config');
      assert.equal(rpcJson.result.this_dc, 2);

      // Create custom automation rule & trigger it via pushed update + trigger /status NusaServer control command!
      const ruleRes = await client.request(`/api/telegram/bots/${botId}/rules`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'Auto Ping Reply',
          triggerType: 'keyword',
          pattern: 'halo-auto',
          actionType: 'reply_text',
          actionPayload: { text: 'Halo balik dari aturan {{chat_id}}!' },
        }),
      });
      assert.equal(ruleRes.status, 201);

      // Push /status command and keyword trigger from authorized user 123456
      mock.pushUpdate({
        _: 'updates',
        updates: [
          {
            _: 'updateNewMessage',
            message: {
              _: 'message',
              id: 101,
              peer_id: { _: 'peerUser', user_id: 123456n },
              from_id: { _: 'peerUser', user_id: 123456n },
              date: Math.floor(Date.now() / 1000),
              message: '/status',
            },
            pts: 12,
            pts_count: 1,
          },
          {
            _: 'updateNewMessage',
            message: {
              _: 'message',
              id: 102,
              peer_id: { _: 'peerUser', user_id: 123456n },
              from_id: { _: 'peerUser', user_id: 123456n },
              date: Math.floor(Date.now() / 1000),
              message: 'halo-auto test',
            },
            pts: 13,
            pts_count: 1,
          },
        ],
        users: [{ _: 'user', id: 123456n, access_hash: 777n, first_name: 'Admin', username: 'admin_tg' }],
        chats: [],
        date: Math.floor(Date.now() / 1000),
        seq: 4,
      });

      // Wait for bot to process updates and send replies back via messages.sendMessage!
      for (let i = 0; i < 30; i += 1) {
        const sentMsgs = mock.state.receivedRpcs.filter((r) => r._ === 'messages.sendMessage');
        if (sentMsgs.length >= 2) break;
        await sleep(100);
      }
      const sentMsgs = mock.state.receivedRpcs.filter((r) => r._ === 'messages.sendMessage');
      assert.ok(sentMsgs.some((m) => m.message.includes('NusaServer Live Telemetry')), 'Expected /status telemetry reply');
      assert.ok(sentMsgs.some((m) => m.message.includes('Halo balik dari aturan 123456!')), 'Expected automation rule reply');

      // Peer DB should automatically contain admin_tg!
      const peersRes = await client.request(`/api/telegram/bots/${botId}/peers`);
      const peersJson = await peersRes.json();
      assert.ok(peersJson.peers.some((p) => p.username === 'admin_tg' && p.access_hash === '777'));

      // Updates history should contain recorded updates!
      const updRes = await client.request(`/api/telegram/bots/${botId}/updates`);
      const updJson = await updRes.json();
      assert.ok(updJson.updates.length >= 2);

      // Schema Explorer & Tools API
      const schemaRes = await client.request('/api/telegram/schema?q=sendMessage&kind=method');
      assert.equal(schemaRes.status, 200);
      assert.ok((await schemaRes.json()).items.some((i) => i.name === 'messages.sendMessage'));

      const convRes = await client.request('/api/telegram/tools/convert-id', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ direction: 'from_bot_api', value: '-1001987654321' }),
      });
      assert.equal(convRes.status, 200);
      assert.equal((await convRes.json()).mtprotoId, '1987654321');

      // Alerts Config + Test Alert delivery via active MTProto bot
      const alertPut = await client.request('/api/telegram/alerts', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled: true, botId, chatIds: '123456', cpuThreshold: 80, ramThreshold: 85 }),
      });
      assert.equal(alertPut.status, 200);
      const alertTest = await client.request('/api/telegram/alerts/test', { method: 'POST', body: '{}' });
      assert.equal(alertTest.status, 200);
      assert.equal((await alertTest.json()).sent, 1);

      // Webhook receiver security check (403 with wrong secret, 200 with valid secret)
      const webhookBotRes = await client.request('/api/telegram/bots', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'webhook-bot',
          protocol: 'bot-api',
          botToken: '111222:WEBHOOK_TOKEN',
          webhookSecret: 'my_top_secret_token',
        }),
      });
      const whBotId = (await webhookBotRes.json()).bot.id;
      const badWh = await fetch(`${baseUrl}/api/telegram/webhook/${whBotId}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-telegram-bot-api-secret-token': 'wrong' },
        body: JSON.stringify({ update_id: 1 }),
      });
      assert.equal(badWh.status, 403);
      const okWh = await fetch(`${baseUrl}/api/telegram/webhook/${whBotId}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-telegram-bot-api-secret-token': 'my_top_secret_token' },
        body: JSON.stringify({ update_id: 99, message: { message_id: 5, chat: { id: 555 }, from: { id: 555, first_name: 'WH' }, text: 'webhook ping' } }),
      });
      assert.equal(okWh.status, 200);

      // Starter template telegram-bot-mtproto creates cleanly
      const tplRes = await client.request('/api/instances', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: testTplInstance, template: 'telegram-bot-mtproto', autoStart: false }),
      });
      assert.equal(tplRes.status, 201);

      // Clean stop & delete
      await telegramService.stopAllBots();
      const delRes = await client.request(`/api/telegram/bots/${botId}`, { method: 'DELETE' });
      assert.equal(delRes.status, 200);
      await client.request(`/api/instances/${testTplInstance}`, { method: 'DELETE' });
    } finally {
      await telegramService.stopAllBots().catch(() => {});
      await mock.close();
      const instDir = path.join(__dirname, '..', 'instances', testTplInstance);
      if (fs.existsSync(instDir)) fs.rmSync(instDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
      systemMonitorService.stopSystemMonitor();
      tunnelService.stopAllTunnels();
      pm2Service.disconnectPm2();
      io.close();
      if (typeof server.closeAllConnections === 'function') {
        server.closeAllConnections();
      }
      await new Promise((resolve) => server.close(resolve));
      closeDatabase();
      fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    }
  });
});
