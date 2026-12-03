const zlib = require('zlib');
const { registry, toUint32 } = require('../schema/tlRegistry');

const CONSTRUCTOR_VECTOR = 0x1cb5c415;
const CONSTRUCTOR_BOOL_TRUE = 0x997275b5;
const CONSTRUCTOR_BOOL_FALSE = 0xbc799737;
const CONSTRUCTOR_NULL = 0x56730bcc;
const CONSTRUCTOR_GZIP_PACKED = 0x3072cfa1;
const CONSTRUCTOR_MSG_CONTAINER = 0x73f1f8dc;
const CONSTRUCTOR_RPC_RESULT = 0xf35c6d01;

function toBigInt64(value) {
  if (typeof value === 'bigint') return BigInt.asIntN(64, value);
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return 0n;
    return BigInt.asIntN(64, BigInt(Math.trunc(value)));
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return 0n;
    return BigInt.asIntN(64, BigInt(trimmed));
  }
  if (Buffer.isBuffer(value) && value.length >= 8) {
    return value.readBigInt64LE(0);
  }
  return 0n;
}

function toBuffer(value, expectedLength = null) {
  let buf;
  if (Buffer.isBuffer(value)) {
    buf = value;
  } else if (value instanceof Uint8Array) {
    buf = Buffer.from(value);
  } else if (value && typeof value === 'object' && typeof value._bytes === 'string') {
    if (value._bytes.startsWith('base64:')) {
      buf = Buffer.from(value._bytes.slice(7), 'base64');
    } else if (value._bytes.startsWith('hex:')) {
      buf = Buffer.from(value._bytes.slice(4), 'hex');
    } else if (value._bytes.startsWith('utf8:')) {
      buf = Buffer.from(value._bytes.slice(5), 'utf8');
    } else {
      buf = Buffer.from(value._bytes, 'base64');
    }
  } else if (typeof value === 'string') {
    if (expectedLength && /^[0-9a-fA-F]+$/.test(value) && value.length === expectedLength * 2) {
      buf = Buffer.from(value, 'hex');
    } else if (value.startsWith('0x') && expectedLength) {
      buf = Buffer.from(value.slice(2).padStart(expectedLength * 2, '0'), 'hex');
    } else {
      buf = Buffer.from(value, 'utf8');
    }
  } else if (Array.isArray(value)) {
    buf = Buffer.from(value);
  } else {
    buf = Buffer.alloc(expectedLength || 0);
  }

  if (expectedLength !== null) {
    if (buf.length === expectedLength) return buf;
    const out = Buffer.alloc(expectedLength);
    buf.copy(out, 0, 0, Math.min(buf.length, expectedLength));
    return out;
  }
  return buf;
}

class TLWriter {
  constructor() {
    this.chunks = [];
    this.totalLength = 0;
  }

  push(buf) {
    this.chunks.push(buf);
    this.totalLength += buf.length;
    return this;
  }

  writeInt32(val) {
    const b = Buffer.allocUnsafe(4);
    b.writeInt32LE((Number(val) || 0) | 0, 0);
    return this.push(b);
  }

  writeUInt32(val) {
    const b = Buffer.allocUnsafe(4);
    b.writeUInt32LE(toUint32(val), 0);
    return this.push(b);
  }

  writeInt64(val) {
    const b = Buffer.allocUnsafe(8);
    b.writeBigInt64LE(toBigInt64(val), 0);
    return this.push(b);
  }

  writeDouble(val) {
    const b = Buffer.allocUnsafe(8);
    b.writeDoubleLE(Number(val) || 0, 0);
    return this.push(b);
  }

  writeInt128(val) {
    return this.push(toBuffer(val, 16));
  }

  writeInt256(val) {
    return this.push(toBuffer(val, 32));
  }

  writeBool(val) {
    return this.writeUInt32(val ? CONSTRUCTOR_BOOL_TRUE : CONSTRUCTOR_BOOL_FALSE);
  }

  writeBytes(val) {
    const data = toBuffer(val);
    const len = data.length;
    let header;
    let total;
    if (len <= 253) {
      header = Buffer.from([len]);
      total = 1 + len;
    } else {
      header = Buffer.from([0xfe, len & 0xff, (len >> 8) & 0xff, (len >> 16) & 0xff]);
      total = 4 + len;
    }
    this.push(header);
    if (len > 0) this.push(data);
    const padLen = (4 - (total % 4)) % 4;
    if (padLen > 0) {
      this.push(Buffer.alloc(padLen, 0));
    }
    return this;
  }

  writeString(val) {
    return this.writeBytes(Buffer.from(String(val ?? ''), 'utf8'));
  }

  writeValue(value, typeName, options = {}) {
    if (typeName === 'int') return this.writeInt32(value);
    if (typeName === 'long') return this.writeInt64(value);
    if (typeName === 'double') return this.writeDouble(value);
    if (typeName === 'string') return this.writeString(value);
    if (typeName === 'bytes') return this.writeBytes(value);
    if (typeName === 'Bool') return this.writeBool(value);
    if (typeName === 'true') return this;
    if (typeName === 'int128') return this.writeInt128(value);
    if (typeName === 'int256') return this.writeInt256(value);

    if (typeName === '!X' || typeName === 'Object' || typeName === 'X') {
      if (Buffer.isBuffer(value)) {
        return this.push(value);
      }
      return this.writeObject(value);
    }

    if (typeName.startsWith('Vector<') && typeName.endsWith('>')) {
      const inner = typeName.slice(7, -1);
      const isBareItem = inner.startsWith('%');
      const itemType = isBareItem ? inner.slice(1) : inner;
      const arr = Array.isArray(value) ? value : [];
      this.writeUInt32(CONSTRUCTOR_VECTOR);
      this.writeInt32(arr.length);
      for (const item of arr) {
        this.writeValue(item, itemType, { isBare: isBareItem });
      }
      return this;
    }

    if (typeName.startsWith('vector<') && typeName.endsWith('>')) {
      const inner = typeName.slice(7, -1);
      const isBareItem = inner.startsWith('%') || inner === 'future_salt';
      const itemType = inner.startsWith('%') ? inner.slice(1) : inner;
      const arr = Array.isArray(value) ? value : [];
      this.writeInt32(arr.length);
      for (const item of arr) {
        this.writeValue(item, itemType, { isBare: isBareItem });
      }
      return this;
    }

    return this.writeObject(value, { isBare: Boolean(options.isBare), expectedType: typeName });
  }

  writeObject(obj, options = {}) {
    if (Buffer.isBuffer(obj)) {
      return this.push(obj);
    }
    if (obj === null || obj === undefined) {
      return this.writeUInt32(CONSTRUCTOR_NULL);
    }
    if (typeof obj === 'boolean') {
      return this.writeBool(obj);
    }

    const name = obj._;
    if (!name) {
      throw new Error(
        `Objek TL wajib menyertakan field "_" (nama method/constructor). Expected: ${options.expectedType || 'Object'}`
      );
    }

    if (name === 'gzip_packed') {
      const innerBuf = Buffer.isBuffer(obj.packed_data)
        ? obj.packed_data
        : zlib.gzipSync(serialize(obj.data || obj.packed_data));
      if (!options.isBare) this.writeUInt32(CONSTRUCTOR_GZIP_PACKED);
      return this.writeBytes(innerBuf);
    }

    if (name === 'msg_container') {
      if (!options.isBare) this.writeUInt32(CONSTRUCTOR_MSG_CONTAINER);
      const messages = Array.isArray(obj.messages) ? obj.messages : [];
      this.writeInt32(messages.length);
      for (const msg of messages) {
        const bodyBuf = Buffer.isBuffer(msg.body) ? msg.body : serialize(msg.body);
        this.writeInt64(msg.msg_id);
        this.writeInt32(msg.seqno);
        this.writeInt32(bodyBuf.length);
        this.push(bodyBuf);
      }
      return this;
    }

    if (name === 'message' && options.isBare) {
      const bodyBuf = Buffer.isBuffer(obj.body) ? obj.body : serialize(obj.body);
      this.writeInt64(obj.msg_id);
      this.writeInt32(obj.seqno);
      this.writeInt32(bodyBuf.length);
      return this.push(bodyBuf);
    }

    const def = registry.getByName(name);
    if (!def) {
      throw new Error(`Constructor atau method TL "${name}" tidak ditemukan pada Layer ${registry.getLayer()}.`);
    }

    if (!options.isBare) {
      this.writeUInt32(def.id);
    }

    // Pre-compute flag bitmasks (flags, flags2)
    const computedFlags = {};
    for (const p of def.params) {
      if (p.isFlagMarker) {
        let mask = 0;
        for (const sub of def.params) {
          if (sub.flagField !== p.name) continue;
          const val = obj[sub.name];
          if (sub.isTrueFlag) {
            if (val === true) mask |= 1 << sub.flagBit;
          } else if (val !== undefined && val !== null) {
            mask |= 1 << sub.flagBit;
          }
        }
        computedFlags[p.name] = mask >>> 0;
      }
    }

    for (const p of def.params) {
      if (p.isFlagMarker) {
        this.writeUInt32(computedFlags[p.name] || 0);
        continue;
      }

      if (p.isOptional) {
        const mask = computedFlags[p.flagField] || 0;
        const active = ((mask >>> p.flagBit) & 1) === 1;
        if (!active || p.isTrueFlag) {
          continue;
        }
      }

      const val = obj[p.name];
      if (p.isVector) {
        const vecType = `${p.isBareVector ? 'vector' : 'Vector'}<${p.isBareItem ? '%' : ''}${p.vectorItemType}>`;
        this.writeValue(val, vecType);
      } else {
        this.writeValue(val, p.type, { isBare: p.isBareItem });
      }
    }

    return this;
  }

  toBuffer() {
    return Buffer.concat(this.chunks, this.totalLength);
  }
}

class TLReader {
  constructor(buffer, options = {}) {
    this.buffer = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);
    this.offset = 0;
    this.resolveResultType = options.resolveResultType || null;
  }

  remaining() {
    return this.buffer.length - this.offset;
  }

  ensureAvailable(n) {
    if (this.offset + n > this.buffer.length) {
      throw new Error(
        `TLReader EOF: membutuhkan ${n} byte pada offset ${this.offset}, tersisa ${this.remaining()} byte.`
      );
    }
  }

  readInt32() {
    this.ensureAvailable(4);
    const val = this.buffer.readInt32LE(this.offset);
    this.offset += 4;
    return val;
  }

  readUInt32() {
    this.ensureAvailable(4);
    const val = this.buffer.readUInt32LE(this.offset);
    this.offset += 4;
    return val;
  }

  readInt64() {
    this.ensureAvailable(8);
    const val = this.buffer.readBigInt64LE(this.offset);
    this.offset += 8;
    return val;
  }

  readDouble() {
    this.ensureAvailable(8);
    const val = this.buffer.readDoubleLE(this.offset);
    this.offset += 8;
    return val;
  }

  readBytesRaw(len) {
    this.ensureAvailable(len);
    const slice = Buffer.from(this.buffer.subarray(this.offset, this.offset + len));
    this.offset += len;
    return slice;
  }

  readInt128() {
    return this.readBytesRaw(16);
  }

  readInt256() {
    return this.readBytesRaw(32);
  }

  readBytes() {
    this.ensureAvailable(1);
    const first = this.buffer[this.offset];
    let len;
    let headerSize;
    if (first <= 253) {
      len = first;
      headerSize = 1;
      this.offset += 1;
    } else if (first === 254) {
      this.ensureAvailable(4);
      len =
        this.buffer[this.offset + 1] |
        (this.buffer[this.offset + 2] << 8) |
        (this.buffer[this.offset + 3] << 16);
      headerSize = 4;
      this.offset += 4;
    } else {
      throw new Error(`Invalid TL byte-string header byte: 0x${first.toString(16)}`);
    }

    const data = this.readBytesRaw(len);
    const padLen = (4 - ((headerSize + len) % 4)) % 4;
    if (padLen > 0) {
      this.ensureAvailable(padLen);
      this.offset += padLen;
    }
    return data;
  }

  readString() {
    return this.readBytes().toString('utf8');
  }

  readValue(typeName, options = {}) {
    if (typeName === 'int') return this.readInt32();
    if (typeName === 'long') return this.readInt64();
    if (typeName === 'double') return this.readDouble();
    if (typeName === 'string') return this.readString();
    if (typeName === 'bytes') return this.readBytes();
    if (typeName === 'int128') return this.readInt128();
    if (typeName === 'int256') return this.readInt256();
    if (typeName === 'true') return true;
    if (typeName === 'Bool') {
      const cid = this.readUInt32();
      if (cid === CONSTRUCTOR_BOOL_TRUE) return true;
      if (cid === CONSTRUCTOR_BOOL_FALSE) return false;
      throw new Error(`Expected Bool constructor, got 0x${cid.toString(16)}`);
    }

    if (typeName && typeName.startsWith('Vector<') && typeName.endsWith('>')) {
      const inner = typeName.slice(7, -1);
      const isBareItem = inner.startsWith('%');
      const itemType = isBareItem ? inner.slice(1) : inner;
      const cid = this.readUInt32();
      if (cid === CONSTRUCTOR_GZIP_PACKED) {
        const unpacked = zlib.gunzipSync(this.readBytes());
        return new TLReader(unpacked, { resolveResultType: this.resolveResultType }).readValue(typeName);
      }
      if (cid !== CONSTRUCTOR_VECTOR) {
        throw new Error(`Expected Vector#1cb5c415, got 0x${cid.toString(16)}`);
      }
      const count = this.readInt32();
      const arr = [];
      for (let i = 0; i < count; i += 1) {
        arr.push(this.readValue(itemType, { isBare: isBareItem }));
      }
      return arr;
    }

    if (typeName && typeName.startsWith('vector<') && typeName.endsWith('>')) {
      const inner = typeName.slice(7, -1);
      const isBareItem = inner.startsWith('%') || inner === 'future_salt';
      const itemType = inner.startsWith('%') ? inner.slice(1) : inner;
      const count = this.readInt32();
      const arr = [];
      for (let i = 0; i < count; i += 1) {
        arr.push(this.readValue(itemType, { isBare: isBareItem }));
      }
      return arr;
    }

    return this.readObject(typeName, Boolean(options.isBare));
  }

  readObject(expectedType = null, isBare = false) {
    if (isBare) {
      if (expectedType === 'Message' || expectedType === 'message') {
        const msgId = this.readInt64();
        const seqno = this.readInt32();
        const bytes = this.readInt32();
        const bodySlice = this.readBytesRaw(bytes);
        const body = new TLReader(bodySlice, { resolveResultType: this.resolveResultType }).readObject();
        return { _: 'message', msg_id: msgId, seqno, bytes, body };
      }
      const bareDef =
        registry.getConstructor(expectedType) ||
        (registry.getConstructorsForType(expectedType).length === 1
          ? registry.getConstructorsForType(expectedType)[0]
          : null);
      if (!bareDef) {
        throw new Error(`Bare TL type "${expectedType}" tidak dapat diidentifikasi.`);
      }
      return this.readDefinitionFields(bareDef);
    }

    const cid = this.readUInt32();

    if (cid === CONSTRUCTOR_BOOL_TRUE) return true;
    if (cid === CONSTRUCTOR_BOOL_FALSE) return false;
    if (cid === CONSTRUCTOR_NULL) return null;

    if (cid === CONSTRUCTOR_GZIP_PACKED) {
      const packed = this.readBytes();
      const unpacked = zlib.gunzipSync(packed);
      const subReader = new TLReader(unpacked, { resolveResultType: this.resolveResultType });
      return subReader.readValue(expectedType || 'Object');
    }

    if (cid === CONSTRUCTOR_VECTOR) {
      let itemType = 'Object';
      if (expectedType && (expectedType.startsWith('Vector<') || expectedType.startsWith('vector<'))) {
        itemType = expectedType.slice(7, -1).replace(/^%/, '');
      }
      const count = this.readInt32();
      const arr = [];
      for (let i = 0; i < count; i += 1) {
        arr.push(this.readValue(itemType));
      }
      return arr;
    }

    if (cid === CONSTRUCTOR_MSG_CONTAINER) {
      const count = this.readInt32();
      const messages = [];
      for (let i = 0; i < count; i += 1) {
        const msgId = this.readInt64();
        const seqno = this.readInt32();
        const bytes = this.readInt32();
        const bodySlice = this.readBytesRaw(bytes);
        let body;
        try {
          body = new TLReader(bodySlice, { resolveResultType: this.resolveResultType }).readObject();
        } catch (err) {
          body = { _: '_decode_error', error: err.message, raw: bodySlice };
        }
        messages.push({ _: 'message', msg_id: msgId, seqno, bytes, body });
      }
      return { _: 'msg_container', messages };
    }

    if (cid === CONSTRUCTOR_RPC_RESULT) {
      const reqMsgId = this.readInt64();
      const resultExpectedType =
        typeof this.resolveResultType === 'function' ? this.resolveResultType(reqMsgId) : null;
      const result = this.readValue(resultExpectedType || 'Object');
      return { _: 'rpc_result', req_msg_id: reqMsgId, result };
    }

    const def = registry.getById(cid);
    if (!def) {
      throw new Error(
        `Unknown TL constructor ID 0x${cid.toString(16).padStart(8, '0')} pada offset ${this.offset - 4} (Layer ${registry.getLayer()}).`
      );
    }

    return this.readDefinitionFields(def);
  }

  readDefinitionFields(def) {
    const out = { _: def.name };
    const flagValues = {};

    for (const p of def.params) {
      if (p.isFlagMarker) {
        flagValues[p.name] = this.readUInt32();
        continue;
      }

      if (p.isOptional) {
        const mask = flagValues[p.flagField] || 0;
        const active = ((mask >>> p.flagBit) & 1) === 1;
        if (p.isTrueFlag) {
          out[p.name] = active;
          continue;
        }
        if (!active) {
          continue;
        }
      }

      if (p.isVector) {
        const vecType = `${p.isBareVector ? 'vector' : 'Vector'}<${p.isBareItem ? '%' : ''}${p.vectorItemType}>`;
        out[p.name] = this.readValue(vecType);
      } else {
        out[p.name] = this.readValue(p.type, { isBare: p.isBareItem });
      }
    }

    return out;
  }
}

function serialize(obj, expectedType = null) {
  const writer = new TLWriter();
  if (expectedType) {
    writer.writeValue(obj, expectedType);
  } else {
    writer.writeObject(obj);
  }
  return writer.toBuffer();
}

function deserialize(buffer, expectedType = null, options = {}) {
  const reader = new TLReader(buffer, options);
  if (expectedType) {
    return reader.readValue(expectedType);
  }
  return reader.readObject();
}

function unwrapQueryMethodName(obj) {
  if (!obj || typeof obj !== 'object') return null;
  const wrapperMethods = new Set([
    'invokeWithLayer',
    'initConnection',
    'invokeAfterMsg',
    'invokeAfterMsgs',
    'invokeWithoutUpdates',
    'invokeWithMessagesRange',
    'invokeWithTakeout',
    'invokeWithBusinessConnection',
    'invokeWithGooglePlayIntegrity',
    'invokeWithApnsSecret',
    'invokeWithReCaptcha',
  ]);
  if (wrapperMethods.has(obj._) && obj.query && typeof obj.query === 'object') {
    return unwrapQueryMethodName(obj.query);
  }
  return obj._ || null;
}

function resolveExpectedReturnType(queryObj) {
  const innerName = unwrapQueryMethodName(queryObj);
  if (!innerName) return null;
  const def = registry.getMethod(innerName);
  if (!def) return null;
  if (def.type === 'X' || def.type === 'Object') return null;
  return def.type;
}

function toJsonSafe(value) {
  if (value === null || value === undefined) return value;
  if (typeof value === 'bigint') return value.toString();
  if (Buffer.isBuffer(value)) {
    return {
      _bytes: `base64:${value.toString('base64')}`,
      length: value.length,
    };
  }
  if (value instanceof Uint8Array) {
    const b = Buffer.from(value);
    return {
      _bytes: `base64:${b.toString('base64')}`,
      length: b.length,
    };
  }
  if (Array.isArray(value)) {
    return value.map((item) => toJsonSafe(item));
  }
  if (typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      out[k] = toJsonSafe(v);
    }
    return out;
  }
  return value;
}

function fromJsonSafe(value) {
  if (value === null || value === undefined) return value;
  if (Array.isArray(value)) return value.map((item) => fromJsonSafe(item));
  if (typeof value === 'object') {
    if (typeof value._bytes === 'string') {
      return toBuffer(value);
    }
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      out[k] = fromJsonSafe(v);
    }
    return out;
  }
  return value;
}

module.exports = {
  CONSTRUCTOR_VECTOR,
  CONSTRUCTOR_BOOL_TRUE,
  CONSTRUCTOR_BOOL_FALSE,
  CONSTRUCTOR_NULL,
  CONSTRUCTOR_GZIP_PACKED,
  CONSTRUCTOR_MSG_CONTAINER,
  CONSTRUCTOR_RPC_RESULT,
  TLWriter,
  TLReader,
  serialize,
  deserialize,
  unwrapQueryMethodName,
  resolveExpectedReturnType,
  toBigInt64,
  toBuffer,
  toJsonSafe,
  fromJsonSafe,
};
