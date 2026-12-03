const net = require('net');
const crypto = require('crypto');
const { EventEmitter } = require('events');
const { crc32, sha256 } = require('./crypto');

const TRANSPORT_MODES = {
  ABRIDGED: 'abridged',
  INTERMEDIATE: 'intermediate',
  PADDED_INTERMEDIATE: 'padded_intermediate',
  FULL: 'full',
  OBFUSCATED_INTERMEDIATE: 'obfuscated_intermediate',
  OBFUSCATED_PADDED: 'obfuscated_padded',
  HTTPS: 'https',
};

const FORBIDDEN_OBFUSCATION_FIRST_INTS = new Set([
  0x44414548, // HEAD
  0x54534f50, // POST
  0x20544547, // GET
  0x4954504f, // OPTI
  0x02010316, // TLS
  0xdddddddd, // Padded Intermediate
  0xeeeeeeee, // Intermediate
]);

function getProtocolTag(mode) {
  if (mode === TRANSPORT_MODES.ABRIDGED) return Buffer.from([0xef]);
  if (mode === TRANSPORT_MODES.INTERMEDIATE || mode === TRANSPORT_MODES.OBFUSCATED_INTERMEDIATE) {
    return Buffer.from([0xee, 0xee, 0xee, 0xee]);
  }
  if (mode === TRANSPORT_MODES.PADDED_INTERMEDIATE || mode === TRANSPORT_MODES.OBFUSCATED_PADDED) {
    return Buffer.from([0xdd, 0xdd, 0xdd, 0xdd]);
  }
  return null; // Full transport has no init tag
}

/**
 * Generates Obfuscated2 (AES-256-CTR) handshake & cipher pair per https://core.telegram.org/mtproto/mtproto-transports#transport-obfuscation
 */
function createObfuscated2State(protocolTag4, { dcId = null, proxySecret = null } = {}) {
  const init = Buffer.alloc(64);
  for (;;) {
    crypto.randomFillSync(init, 0, 56);
    if (init[0] === 0xef) continue;
    const firstInt = init.readUInt32LE(0);
    if (FORBIDDEN_OBFUSCATION_FIRST_INTS.has(firstInt)) continue;
    const secondInt = init.readUInt32LE(4);
    if (secondInt === 0) continue;
    break;
  }

  protocolTag4.copy(init, 56, 0, 4);
  if (dcId !== null && dcId !== undefined) {
    init.writeInt16LE(Number(dcId), 60);
    crypto.randomFillSync(init, 62, 2);
  } else {
    crypto.randomFillSync(init, 60, 4);
  }

  const initRev = Buffer.from(init).reverse();
  let encryptKey = Buffer.from(init.subarray(8, 40));
  const encryptIv = Buffer.from(init.subarray(40, 56));
  let decryptKey = Buffer.from(initRev.subarray(8, 40));
  const decryptIv = Buffer.from(initRev.subarray(40, 56));

  if (proxySecret) {
    let secretBuf = Buffer.isBuffer(proxySecret)
      ? proxySecret
      : Buffer.from(String(proxySecret).replace(/^0x/i, ''), 'hex');
    if (secretBuf.length === 17 && (secretBuf[0] === 0xdd || secretBuf[0] === 0xee)) {
      secretBuf = secretBuf.subarray(1, 17);
    }
    encryptKey = sha256(Buffer.concat([encryptKey, secretBuf]));
    decryptKey = sha256(Buffer.concat([decryptKey, secretBuf]));
  }

  const encryptor = crypto.createCipheriv('aes-256-ctr', encryptKey, encryptIv);
  const decryptor = crypto.createDecipheriv('aes-256-ctr', decryptKey, decryptIv);

  const encryptedInit = encryptor.update(init);
  const finalInit = Buffer.concat([init.subarray(0, 56), encryptedInit.subarray(56, 64)]);

  return { finalInit, encryptor, decryptor };
}

class MTProtoTcpTransport extends EventEmitter {
  constructor(options = {}) {
    super();
    this.host = options.host;
    this.port = Number(options.port || 443);
    this.mode = options.mode || TRANSPORT_MODES.INTERMEDIATE;
    this.dcId = options.dcId || 2;
    this.testMode = Boolean(options.testMode);
    this.proxySecret = options.proxySecret || null;
    this.connectTimeoutMs = Number(options.connectTimeoutMs || 15000);

    this.socket = null;
    this.connected = false;
    this.closed = false;
    this.recvBuffer = Buffer.alloc(0);
    this.fullSendSeqNo = 0;
    this.obf = null;
  }

  isObfuscated() {
    return (
      this.mode === TRANSPORT_MODES.OBFUSCATED_INTERMEDIATE ||
      this.mode === TRANSPORT_MODES.OBFUSCATED_PADDED
    );
  }

  baseFramingMode() {
    if (this.mode === TRANSPORT_MODES.OBFUSCATED_INTERMEDIATE) return TRANSPORT_MODES.INTERMEDIATE;
    if (this.mode === TRANSPORT_MODES.OBFUSCATED_PADDED) return TRANSPORT_MODES.PADDED_INTERMEDIATE;
    return this.mode;
  }

  connect() {
    return new Promise((resolve, reject) => {
      if (this.connected && this.socket) return resolve();
      this.closed = false;
      this.recvBuffer = Buffer.alloc(0);
      this.fullSendSeqNo = 0;

      let settled = false;
      const socket = net.createConnection({ host: this.host, port: this.port });
      this.socket = socket;
      socket.setNoDelay(true);
      socket.setKeepAlive(true, 30000);

      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        socket.destroy();
        reject(new Error(`Koneksi TCP ke ${this.host}:${this.port} melebihi batas waktu (${this.connectTimeoutMs}ms).`));
      }, this.connectTimeoutMs);

      socket.once('connect', () => {
        clearTimeout(timer);
        this.connected = true;

        if (this.isObfuscated()) {
          const tag = getProtocolTag(this.mode);
          const encodedDc = this.proxySecret
            ? this.testMode
              ? Number(this.dcId) + 10000
              : Number(this.dcId)
            : null;
          this.obf = createObfuscated2State(tag, { dcId: encodedDc, proxySecret: this.proxySecret });
          socket.write(this.obf.finalInit);
        } else {
          const tag = getProtocolTag(this.mode);
          if (tag) socket.write(tag);
        }

        if (!settled) {
          settled = true;
          this.emit('connect');
          resolve();
        }
      });

      socket.on('data', (chunk) => {
        try {
          const plainChunk = this.obf ? this.obf.decryptor.update(chunk) : chunk;
          this.recvBuffer = Buffer.concat([this.recvBuffer, plainChunk]);
          this._drainFrames();
        } catch (err) {
          this.emit('error', err);
        }
      });

      socket.on('error', (err) => {
        clearTimeout(timer);
        if (!settled) {
          settled = true;
          reject(err);
        } else {
          this.emit('error', err);
        }
      });

      socket.on('close', (hadError) => {
        clearTimeout(timer);
        const wasConnected = this.connected;
        this.connected = false;
        this.socket = null;
        if (!settled) {
          settled = true;
          reject(new Error(`Koneksi TCP ditutup sebelum siap (hadError=${hadError}).`));
        } else if (wasConnected) {
          this.emit('close', hadError);
        }
      });
    });
  }

  encodeFrame(payload) {
    const framing = this.baseFramingMode();

    if (framing === TRANSPORT_MODES.ABRIDGED) {
      if (payload.length % 4 !== 0) {
        throw new Error(`Abridged payload length must be multiple of 4, got ${payload.length}`);
      }
      const words = payload.length / 4;
      let header;
      if (words < 127) {
        header = Buffer.from([words]);
      } else {
        header = Buffer.from([0x7f, words & 0xff, (words >> 8) & 0xff, (words >> 16) & 0xff]);
      }
      return Buffer.concat([header, payload]);
    }

    if (framing === TRANSPORT_MODES.INTERMEDIATE) {
      const header = Buffer.allocUnsafe(4);
      header.writeUInt32LE(payload.length, 0);
      return Buffer.concat([header, payload]);
    }

    if (framing === TRANSPORT_MODES.PADDED_INTERMEDIATE) {
      const padLen = crypto.randomInt(0, 16);
      const pad = padLen > 0 ? crypto.randomBytes(padLen) : Buffer.alloc(0);
      const header = Buffer.allocUnsafe(4);
      header.writeUInt32LE(payload.length + padLen, 0);
      return Buffer.concat([header, payload, pad]);
    }

    if (framing === TRANSPORT_MODES.FULL) {
      const totalLen = payload.length + 12;
      const body = Buffer.allocUnsafe(8 + payload.length);
      body.writeUInt32LE(totalLen, 0);
      body.writeInt32LE(this.fullSendSeqNo, 4);
      payload.copy(body, 8);
      this.fullSendSeqNo += 1;
      const checksum = Buffer.allocUnsafe(4);
      checksum.writeUInt32LE(crc32(body), 0);
      return Buffer.concat([body, checksum]);
    }

    throw new Error(`Mode transport MTProto tidak dikenal: ${this.mode}`);
  }

  send(payload) {
    if (!this.connected || !this.socket || this.socket.destroyed) {
      throw new Error('MTProto TCP transport tidak terhubung.');
    }
    const frame = this.encodeFrame(payload);
    const wire = this.obf ? this.obf.encryptor.update(frame) : frame;
    this.socket.write(wire);
  }

  _drainFrames() {
    const framing = this.baseFramingMode();

    while (this.recvBuffer.length > 0) {
      if (framing === TRANSPORT_MODES.ABRIDGED) {
        const first = this.recvBuffer[0];
        // Quick ACK packet (MSB set, 4 bytes)
        if ((first & 0x80) !== 0) {
          if (this.recvBuffer.length < 4) return;
          const quickAck = Buffer.from(this.recvBuffer.subarray(0, 4)).reverse();
          this.recvBuffer = this.recvBuffer.subarray(4);
          this.emit('quickAck', quickAck.readUInt32LE(0));
          continue;
        }
        let headerLen = 1;
        let payloadLen;
        if (first < 127) {
          payloadLen = first * 4;
        } else {
          if (this.recvBuffer.length < 4) return;
          headerLen = 4;
          const words =
            this.recvBuffer[1] | (this.recvBuffer[2] << 8) | (this.recvBuffer[3] << 16);
          payloadLen = words * 4;
        }
        if (this.recvBuffer.length < headerLen + payloadLen) return;
        const payload = Buffer.from(this.recvBuffer.subarray(headerLen, headerLen + payloadLen));
        this.recvBuffer = this.recvBuffer.subarray(headerLen + payloadLen);
        this._dispatchPayload(payload);
        continue;
      }

      if (framing === TRANSPORT_MODES.INTERMEDIATE || framing === TRANSPORT_MODES.PADDED_INTERMEDIATE) {
        if (this.recvBuffer.length < 4) return;
        const lenVal = this.recvBuffer.readUInt32LE(0);
        // Intermediate Quick ACK (MSB set)
        if (framing === TRANSPORT_MODES.INTERMEDIATE && (lenVal & 0x80000000) !== 0) {
          this.recvBuffer = this.recvBuffer.subarray(4);
          this.emit('quickAck', lenVal >>> 0);
          continue;
        }
        if (this.recvBuffer.length < 4 + lenVal) return;
        let payload = Buffer.from(this.recvBuffer.subarray(4, 4 + lenVal));
        this.recvBuffer = this.recvBuffer.subarray(4 + lenVal);

        if (framing === TRANSPORT_MODES.PADDED_INTERMEDIATE) {
          if (payload.length >= 8 && payload.length <= 16 && payload.readUInt32LE(0) === 0xffffffff) {
            this.emit('quickAck', payload.readUInt32LE(4));
            continue;
          }
          // Strip 0..15 random padding bytes per official MTProto Padded Intermediate spec:
          // - Transport errors: 4 bytes (+ 0..15 padding => length < 20)
          // - Unencrypted packets (auth_key_id == 0): exact length is 20 + message_data_length
          // - Encrypted MTProto 2.0 packets: exact length is 24 + 16*k (so (len - 24) % 16 is exact padding)
          if (payload.length >= 4 && payload.length < 20 && payload.readInt32LE(0) < 0) {
            payload = payload.subarray(0, 4);
          } else if (payload.length >= 20 && payload.readBigInt64LE(0) === 0n) {
            const bodyLen = payload.readInt32LE(16);
            const exactLen = 20 + bodyLen;
            if (bodyLen >= 0 && exactLen <= payload.length && payload.length - exactLen < 16) {
              payload = payload.subarray(0, exactLen);
            }
          } else if (payload.length >= 40) {
            const pad = (payload.length - 24) % 16;
            if (pad > 0) {
              payload = payload.subarray(0, payload.length - pad);
            }
          } else {
            const pad = payload.length % 4;
            if (pad > 0) payload = payload.subarray(0, payload.length - pad);
          }
        }
        this._dispatchPayload(payload);
        continue;
      }

      if (framing === TRANSPORT_MODES.FULL) {
        if (this.recvBuffer.length < 4) return;
        const totalLen = this.recvBuffer.readInt32LE(0);
        if (totalLen < 0) {
          // 4-byte negative transport error
          this.recvBuffer = this.recvBuffer.subarray(4);
          this.emit('transportError', Math.abs(totalLen));
          continue;
        }
        if (totalLen < 12) {
          throw new Error(`MTProto Full frame length tidak valid: ${totalLen}`);
        }
        if (this.recvBuffer.length < totalLen) return;
        const frame = this.recvBuffer.subarray(0, totalLen);
        this.recvBuffer = this.recvBuffer.subarray(totalLen);
        const expectedCrc = frame.readUInt32LE(totalLen - 4);
        const actualCrc = crc32(frame.subarray(0, totalLen - 4));
        if (expectedCrc !== actualCrc) {
          throw new Error(
            `MTProto Full transport CRC32 mismatch (expected 0x${expectedCrc.toString(16)}, got 0x${actualCrc.toString(16)})`
          );
        }
        const payload = Buffer.from(frame.subarray(8, totalLen - 4));
        this._dispatchPayload(payload);
        continue;
      }

      break;
    }
  }

  _dispatchPayload(payload) {
    if (payload.length === 4) {
      const code = payload.readInt32LE(0);
      if (code < 0) {
        this.emit('transportError', Math.abs(code));
        return;
      }
    }
    this.emit('packet', payload);
  }

  close() {
    this.closed = true;
    this.connected = false;
    if (this.socket) {
      try {
        this.socket.destroy();
      } catch (_) {
        // ignore
      }
      this.socket = null;
    }
  }
}

/**
 * HTTP/HTTPS MTProto Transport (https://core.telegram.org/mtproto/transports#http)
 */
class MTProtoHttpTransport extends EventEmitter {
  constructor(options = {}) {
    super();
    this.url = options.httpUrl || `http://${options.host}:${options.port || 80}/apiw1`;
    this.timeoutMs = Number(options.connectTimeoutMs || 30000);
    this.connected = false;
  }

  async connect() {
    this.connected = true;
    this.emit('connect');
  }

  async send(payload) {
    if (!this.connected) throw new Error('MTProto HTTP transport tidak terhubung.');
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const res = await fetch(this.url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/octet-stream' },
        body: payload,
        signal: controller.signal,
      });
      if (!res.ok) {
        this.emit('transportError', res.status);
        return;
      }
      const arrBuf = await res.arrayBuffer();
      const buf = Buffer.from(arrBuf);
      if (buf.length === 4) {
        const code = buf.readInt32LE(0);
        if (code < 0) {
          this.emit('transportError', Math.abs(code));
          return;
        }
      }
      if (buf.length > 0) {
        this.emit('packet', buf);
      }
    } catch (err) {
      this.emit('error', err);
    } finally {
      clearTimeout(timer);
    }
  }

  close() {
    this.connected = false;
    this.emit('close', false);
  }
}

function createTransport(options = {}) {
  if (options.mode === TRANSPORT_MODES.HTTPS) {
    return new MTProtoHttpTransport(options);
  }
  return new MTProtoTcpTransport(options);
}

module.exports = {
  TRANSPORT_MODES,
  createObfuscated2State,
  MTProtoTcpTransport,
  MTProtoHttpTransport,
  createTransport,
};
