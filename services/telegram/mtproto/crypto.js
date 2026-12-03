const crypto = require('crypto');
const { TLWriter } = require('./tlCodec');

// Official Telegram Server RSA-2048 Public Keys (from official TDLib PublicRsaKeySharedMain.cpp)
const TELEGRAM_RSA_PEMS = {
  prod: [
    '-----BEGIN RSA PUBLIC KEY-----\n' +
      'MIIBCgKCAQEA6LszBcC1LGzyr992NzE0ieY+BSaOW622Aa9Bd4ZHLl+TuFQ4lo4g\n' +
      '5nKaMBwK/BIb9xUfg0Q29/2mgIR6Zr9krM7HjuIcCzFvDtr+L0GQjae9H0pRB2OO\n' +
      '62cECs5HKhT5DZ98K33vmWiLowc621dQuwKWSQKjWf50XYFw42h21P2KXUGyp2y/\n' +
      '+aEyZ+uVgLLQbRA1dEjSDZ2iGRy12Mk5gpYc397aYp438fsJoHIgJ2lgMv5h7WY9\n' +
      't6N/byY9Nw9p21Og3AoXSL2q/2IJ1WRUhebgAdGVMlV1fkuOQoEzR7EdpqtQD9Cs\n' +
      '5+bfo3Nhmcyvk5ftB0WkJ9z6bNZ7yxrP8wIDAQAB\n' +
      '-----END RSA PUBLIC KEY-----',
  ],
  test: [
    '-----BEGIN RSA PUBLIC KEY-----\n' +
      'MIIBCgKCAQEAyMEdY1aR+sCR3ZSJrtztKTKqigvO/vBfqACJLZtS7QMgCGXJ6XIR\n' +
      'yy7mx66W0/sOFa7/1mAZtEoIokDP3ShoqF4fVNb6XeqgQfaUHd8wJpDWHcR2OFwv\n' +
      'plUUI1PLTktZ9uW2WE23b+ixNwJjJGwBDJPQEQFBE+vfmH0JP503wr5INS1poWg/\n' +
      'j25sIWeYPHYeOrFp/eXaqhISP6G+q2IeTaWTXpwZj4LzXq5YOpk4bYEQ6mvRq7D1\n' +
      'aHWfYmlEGepfaYR8Q0YqvvhYtMte3ITnuSJs171+GDqpdKcSwHnd6FudwGO4pcCO\n' +
      'j4WcDuXc2CTHgH8gFTNhp/Y8/SpDOhvn9QIDAQAB\n' +
      '-----END RSA PUBLIC KEY-----',
  ],
};

// Known official Telegram 2048-bit safe prime (from https://core.telegram.org/mtproto/auth_key)
const KNOWN_TELEGRAM_DH_PRIMES = new Set([
  (
    'c71caeb9c6b1c9048e6c522f70f13f73980d40238e3e21c14934d037563d930f' +
    '48198a0aa7c14058229493d22530f4dbfa336f6e0ac925139543aed44cce7c37' +
    '20fd51f69458705ac68cd4fe6b6b13abdc9746512969328454f18faf8c595f64' +
    '2477fe96bb2a941d5bcd1d4ac8cc49880708fa9b378e3c4f3a9060bee67cf9a4' +
    'a4a695811051907e162753b56b0f6b410dba74d8a84b2a14b3144e0ef1284754' +
    'fd17ed950d5965b4b9dd46582db1178d169c6bc465b0d6ff9ca3928fef5b9ae4' +
    'e418fc15e83ebea0f87fa9ff5eed70050ded2849f47bf959d956850ce929851f' +
    '0d8115f635b105ee2e4e15d04b2454bf6f4fadf034b10403119cd8e3b92fcc5b'
  ).toLowerCase(),
]);

function sha1(buf) {
  return crypto.createHash('sha1').update(buf).digest();
}

function sha256(buf) {
  return crypto.createHash('sha256').update(buf).digest();
}

function xorBuffers(a, b) {
  const len = Math.min(a.length, b.length);
  const out = Buffer.allocUnsafe(len);
  for (let i = 0; i < len; i += 1) {
    out[i] = a[i] ^ b[i];
  }
  return out;
}

function bufferToBigIntBE(buf) {
  if (!buf || buf.length === 0) return 0n;
  return BigInt(`0x${buf.toString('hex')}`);
}

function bigIntToBufferBE(num, fixedLength = null) {
  let hex = num.toString(16);
  if (hex.length % 2 === 1) hex = `0${hex}`;
  let buf = Buffer.from(hex, 'hex');
  if (fixedLength !== null) {
    if (buf.length > fixedLength) {
      buf = buf.subarray(buf.length - fixedLength);
    } else if (buf.length < fixedLength) {
      buf = Buffer.concat([Buffer.alloc(fixedLength - buf.length, 0), buf]);
    }
  }
  return buf;
}

function stripLeadingZeroBytes(buf) {
  let start = 0;
  while (start < buf.length - 1 && buf[start] === 0) {
    start += 1;
  }
  return buf.subarray(start);
}

function modPow(base, exp, mod) {
  if (mod === 1n) return 0n;
  let result = 1n;
  let b = ((base % mod) + mod) % mod;
  let e = exp;
  while (e > 0n) {
    if ((e & 1n) === 1n) {
      result = (result * b) % mod;
    }
    e >>= 1n;
    b = (b * b) % mod;
  }
  return result;
}

function parseRsaPublicKeyPem(pem) {
  const keyObj = crypto.createPublicKey(pem);
  const jwk = keyObj.export({ format: 'jwk' });
  const nBuf = stripLeadingZeroBytes(Buffer.from(jwk.n, 'base64url'));
  const eBuf = stripLeadingZeroBytes(Buffer.from(jwk.e, 'base64url'));

  // Official MTProto RSA fingerprint: lower 64 bits of SHA1(rsa_public_key n:string e:string)
  const writer = new TLWriter();
  writer.writeBytes(nBuf);
  writer.writeBytes(eBuf);
  const hash = sha1(writer.toBuffer());
  const fingerprint = hash.readBigInt64LE(12);

  return {
    pem,
    nBuf,
    eBuf,
    n: bufferToBigIntBE(nBuf),
    e: bufferToBigIntBE(eBuf),
    fingerprint,
    fingerprintHex: Buffer.from(hash.subarray(12, 20)).toString('hex'),
  };
}

let cachedRsaKeys = null;
function getTelegramRsaKeys(testMode = false, extraPems = []) {
  if (!cachedRsaKeys) {
    cachedRsaKeys = {
      prod: TELEGRAM_RSA_PEMS.prod.map(parseRsaPublicKeyPem),
      test: TELEGRAM_RSA_PEMS.test.map(parseRsaPublicKeyPem),
    };
  }
  const base = testMode ? [...cachedRsaKeys.test, ...cachedRsaKeys.prod] : [...cachedRsaKeys.prod];
  if (extraPems && extraPems.length > 0) {
    return [...extraPems.map(parseRsaPublicKeyPem), ...base];
  }
  return base;
}

function findRsaKeyByFingerprints(fingerprints, testMode = false, extraPems = []) {
  const keys = getTelegramRsaKeys(testMode, extraPems);
  const fpSet = new Set((fingerprints || []).map((f) => BigInt.asIntN(64, BigInt(f))));
  for (const key of keys) {
    if (fpSet.has(key.fingerprint)) {
      return key;
    }
  }
  return null;
}

/**
 * Pure Node.js AES-256-IGE (Infinite Garble Extension) using native OpenSSL AES-256-ECB primitive
 */
function aesIgeEncrypt(plaintext, key, iv) {
  if (key.length !== 32) throw new Error(`AES-256-IGE key must be 32 bytes, got ${key.length}`);
  if (iv.length !== 32) throw new Error(`AES-256-IGE iv must be 32 bytes, got ${iv.length}`);
  if (plaintext.length % 16 !== 0) {
    throw new Error(`AES-256-IGE plaintext must be 16-byte aligned, got ${plaintext.length}`);
  }

  const cipher = crypto.createCipheriv('aes-256-ecb', key, null);
  cipher.setAutoPadding(false);

  const out = Buffer.allocUnsafe(plaintext.length);
  let iv1 = Buffer.from(iv.subarray(0, 16)); // previous ciphertext
  let iv2 = Buffer.from(iv.subarray(16, 32)); // previous plaintext
  const xored = Buffer.allocUnsafe(16);

  for (let offset = 0; offset < plaintext.length; offset += 16) {
    for (let j = 0; j < 16; j += 1) {
      xored[j] = plaintext[offset + j] ^ iv1[j];
    }
    const encrypted = cipher.update(xored);
    for (let j = 0; j < 16; j += 1) {
      out[offset + j] = encrypted[j] ^ iv2[j];
    }
    iv1 = out.subarray(offset, offset + 16);
    iv2 = plaintext.subarray(offset, offset + 16);
  }
  return out;
}

function aesIgeDecrypt(ciphertext, key, iv) {
  if (key.length !== 32) throw new Error(`AES-256-IGE key must be 32 bytes, got ${key.length}`);
  if (iv.length !== 32) throw new Error(`AES-256-IGE iv must be 32 bytes, got ${iv.length}`);
  if (ciphertext.length % 16 !== 0) {
    throw new Error(`AES-256-IGE ciphertext must be 16-byte aligned, got ${ciphertext.length}`);
  }

  const decipher = crypto.createDecipheriv('aes-256-ecb', key, null);
  decipher.setAutoPadding(false);

  const out = Buffer.allocUnsafe(ciphertext.length);
  let iv1 = Buffer.from(iv.subarray(0, 16)); // previous ciphertext
  let iv2 = Buffer.from(iv.subarray(16, 32)); // previous plaintext
  const xored = Buffer.allocUnsafe(16);

  for (let offset = 0; offset < ciphertext.length; offset += 16) {
    for (let j = 0; j < 16; j += 1) {
      xored[j] = ciphertext[offset + j] ^ iv2[j];
    }
    const decrypted = decipher.update(xored);
    for (let j = 0; j < 16; j += 1) {
      out[offset + j] = decrypted[j] ^ iv1[j];
    }
    iv1 = ciphertext.subarray(offset, offset + 16);
    iv2 = out.subarray(offset, offset + 16);
  }
  return out;
}

/**
 * MTProto 2.0 RSA_PAD (https://core.telegram.org/mtproto/auth_key#41-rsa-pad)
 */
function rsaPadEncrypt(data, rsaKey) {
  if (data.length > 144) {
    throw new Error(`RSA_PAD data length must be <= 144 bytes, got ${data.length}`);
  }
  const zeroIv = Buffer.alloc(32, 0);

  for (let attempt = 0; attempt < 64; attempt += 1) {
    const padding = crypto.randomBytes(192 - data.length);
    const dataWithPadding = Buffer.concat([data, padding]);
    const dataPadReversed = Buffer.from(dataWithPadding).reverse();
    const tempKey = crypto.randomBytes(32);
    const hash = sha256(Buffer.concat([tempKey, dataWithPadding]));
    const dataWithHash = Buffer.concat([dataPadReversed, hash]); // 224 bytes
    const aesEncrypted = aesIgeEncrypt(dataWithHash, tempKey, zeroIv); // 224 bytes
    const tempKeyXor = xorBuffers(tempKey, sha256(aesEncrypted)); // 32 bytes
    const keyAesEncrypted = Buffer.concat([tempKeyXor, aesEncrypted]); // 256 bytes

    const m = bufferToBigIntBE(keyAesEncrypted);
    if (m >= rsaKey.n) {
      continue;
    }

    const c = modPow(m, rsaKey.e, rsaKey.n);
    return bigIntToBufferBE(c, 256);
  }
  throw new Error('RSA_PAD gagal menghasilkan blok < modulus setelah 64 percobaan.');
}

/**
 * Inverse of RSA_PAD for server-side verification/testing using private exponent d
 */
function rsaPadDecrypt(encryptedBuf, privateKeyInfo) {
  const c = bufferToBigIntBE(encryptedBuf);
  const m = modPow(c, privateKeyInfo.d, privateKeyInfo.n);
  const keyAesEncrypted = bigIntToBufferBE(m, 256);
  const tempKeyXor = keyAesEncrypted.subarray(0, 32);
  const aesEncrypted = keyAesEncrypted.subarray(32, 256);
  const tempKey = xorBuffers(tempKeyXor, sha256(aesEncrypted));
  const dataWithHash = aesIgeDecrypt(aesEncrypted, tempKey, Buffer.alloc(32, 0));
  const dataPadReversed = dataWithHash.subarray(0, 192);
  const expectedHash = dataWithHash.subarray(192, 224);
  const dataWithPadding = Buffer.from(dataPadReversed).reverse();
  const actualHash = sha256(Buffer.concat([tempKey, dataWithPadding]));
  if (!crypto.timingSafeEqual(expectedHash, actualHash)) {
    throw new Error('RSA_PAD hash mismatch');
  }
  return dataWithPadding;
}

/**
 * MTProto 2.0 KDF (https://core.telegram.org/mtproto/description#defining-aes-key-and-initialization-vector)
 */
function computeMtproto2AesKeyIv(authKey, msgKey, fromClient) {
  const x = fromClient ? 0 : 8;
  const sha256A = sha256(Buffer.concat([msgKey, authKey.subarray(x, x + 36)]));
  const sha256B = sha256(Buffer.concat([authKey.subarray(40 + x, 40 + x + 36), msgKey]));
  const aesKey = Buffer.concat([
    sha256A.subarray(0, 8),
    sha256B.subarray(8, 24),
    sha256A.subarray(24, 32),
  ]);
  const aesIv = Buffer.concat([
    sha256B.subarray(0, 8),
    sha256A.subarray(8, 24),
    sha256B.subarray(24, 32),
  ]);
  return { aesKey, aesIv };
}

function encryptMtproto2Packet({ authKey, authKeyId, salt, sessionId, msgId, seqNo, body, fromClient = true }) {
  const header = Buffer.allocUnsafe(32);
  header.writeBigInt64LE(BigInt.asIntN(64, BigInt(salt)), 0);
  header.writeBigInt64LE(BigInt.asIntN(64, BigInt(sessionId)), 8);
  header.writeBigInt64LE(BigInt.asIntN(64, BigInt(msgId)), 16);
  header.writeInt32LE(seqNo | 0, 24);
  header.writeInt32LE(body.length, 28);

  const plainCoreLen = 32 + body.length;
  // MTProto 2.0 requires 12..1024 padding bytes and total length divisible by 16
  let padLen = 16 - (plainCoreLen % 16);
  if (padLen < 12) padLen += 16;
  // Add small random extra multiple of 16 (0..3 * 16) for better traffic obfuscation while staying <= 1024
  const extraBlocks = crypto.randomInt(0, 4);
  padLen += extraBlocks * 16;

  const padding = crypto.randomBytes(padLen);
  const plaintext = Buffer.concat([header, body, padding]);

  const x = fromClient ? 0 : 8;
  const msgKeyLarge = sha256(Buffer.concat([authKey.subarray(88 + x, 88 + x + 32), plaintext]));
  const msgKey = msgKeyLarge.subarray(8, 24);
  const { aesKey, aesIv } = computeMtproto2AesKeyIv(authKey, msgKey, fromClient);
  const encryptedData = aesIgeEncrypt(plaintext, aesKey, aesIv);

  return {
    packet: Buffer.concat([authKeyId, msgKey, encryptedData]),
    msgKey,
    msgKeyLarge,
  };
}

function decryptMtproto2Packet(authKey, authKeyId, payload, expectedFromClient = false) {
  if (payload.length < 24 + 32) {
    throw new Error(`MTProto packet terlalu pendek (${payload.length} byte).`);
  }
  const receivedKeyId = payload.subarray(0, 8);
  if (!crypto.timingSafeEqual(receivedKeyId, authKeyId)) {
    throw new Error('MTProto auth_key_id tidak cocok.');
  }
  const msgKey = payload.subarray(8, 24);
  const encryptedData = payload.subarray(24);
  if (encryptedData.length % 16 !== 0) {
    throw new Error('MTProto encrypted_data tidak kelipatan 16 byte.');
  }

  const { aesKey, aesIv } = computeMtproto2AesKeyIv(authKey, msgKey, expectedFromClient);
  const plaintext = aesIgeDecrypt(encryptedData, aesKey, aesIv);

  const x = expectedFromClient ? 0 : 8;
  const expectedMsgKey = sha256(
    Buffer.concat([authKey.subarray(88 + x, 88 + x + 32), plaintext])
  ).subarray(8, 24);
  if (!crypto.timingSafeEqual(msgKey, expectedMsgKey)) {
    throw new Error('Verifikasi msg_key MTProto 2.0 gagal (kemungkinan korupsi/tampering).');
  }

  const salt = plaintext.readBigInt64LE(0);
  const sessionId = plaintext.readBigInt64LE(8);
  const msgId = plaintext.readBigInt64LE(16);
  const seqNo = plaintext.readInt32LE(24);
  const msgLen = plaintext.readInt32LE(28);

  if (msgLen < 0 || 32 + msgLen > plaintext.length) {
    throw new Error(`MTProto message_data_length tidak valid: ${msgLen}`);
  }
  const padLen = plaintext.length - (32 + msgLen);
  if (padLen < 12 || padLen > 1024) {
    throw new Error(`MTProto 2.0 padding length di luar rentang 12..1024: ${padLen}`);
  }

  return {
    salt,
    sessionId,
    msgId,
    seqNo,
    msgLen,
    body: Buffer.from(plaintext.subarray(32, 32 + msgLen)),
  };
}

function computeTmpAesKeyIv(newNonce, serverNonce) {
  const s1 = sha1(Buffer.concat([newNonce, serverNonce]));
  const s2 = sha1(Buffer.concat([serverNonce, newNonce]));
  const s3 = sha1(Buffer.concat([newNonce, newNonce]));
  const tmpAesKey = Buffer.concat([s1, s2.subarray(0, 12)]);
  const tmpAesIv = Buffer.concat([s2.subarray(12, 20), s3, newNonce.subarray(0, 4)]);
  return { tmpAesKey, tmpAesIv };
}

function computeNewNonceHash(newNonce, numByte, authKeyAuxHash) {
  return sha1(Buffer.concat([newNonce, Buffer.from([numByte]), authKeyAuxHash])).subarray(4, 20);
}

function gcdBigInt(a, b) {
  let x = a < 0n ? -a : a;
  let y = b < 0n ? -b : b;
  while (y !== 0n) {
    const t = x % y;
    x = y;
    y = t;
  }
  return x;
}

/**
 * Fast 64-bit semiprime factorization using Pollard's Rho (Brent variant)
 */
function factorizePQ(pqInput) {
  const n = typeof pqInput === 'bigint' ? pqInput : bufferToBigIntBE(pqInput);
  if (n < 4n) throw new Error(`Invalid pq value: ${n}`);
  if (n % 2n === 0n) {
    const q = n / 2n;
    return 2n < q ? [2n, q] : [q, 2n];
  }

  for (let c = 1n; c < 100n; c += 1n) {
    let y = 2n;
    let r = 1n;
    let q = 1n;
    let g = 1n;
    let x = 2n;
    let ys = 2n;
    const m = 128n;

    while (g === 1n) {
      x = y;
      for (let i = 0n; i < r; i += 1n) {
        y = (y * y + c) % n;
      }
      let k = 0n;
      while (k < r && g === 1n) {
        ys = y;
        const lim = r - k < m ? r - k : m;
        for (let i = 0n; i < lim; i += 1n) {
          y = (y * y + c) % n;
          const diff = x > y ? x - y : y - x;
          q = (q * diff) % n;
        }
        g = gcdBigInt(q, n);
        k += m;
      }
      r <<= 1n;
    }

    if (g === n) {
      do {
        ys = (ys * ys + c) % n;
        const diff = x > ys ? x - ys : ys - x;
        g = gcdBigInt(diff, n);
      } while (g === 1n);
    }

    if (g > 1n && g < n) {
      const other = n / g;
      return g < other ? [g, other] : [other, g];
    }
  }

  throw new Error(`Gagal memfaktorkan pq=${n.toString()}`);
}

function isProbablePrimeMillerRabin(n, rounds = 15) {
  if (n < 2n) return false;
  const smallPrimes = [2n, 3n, 5n, 7n, 11n, 13n, 17n, 19n, 23n, 29n, 31n, 37n];
  for (const p of smallPrimes) {
    if (n === p) return true;
    if (n % p === 0n) return false;
  }
  let d = n - 1n;
  let s = 0;
  while ((d & 1n) === 0n) {
    d >>= 1n;
    s += 1;
  }
  for (let i = 0; i < rounds; i += 1) {
    const a = 2n + (bufferToBigIntBE(crypto.randomBytes(16)) % (n - 3n));
    let x = modPow(a, d, n);
    if (x === 1n || x === n - 1n) continue;
    let composite = true;
    for (let r = 1; r < s; r += 1) {
      x = (x * x) % n;
      if (x === n - 1n) {
        composite = false;
        break;
      }
    }
    if (composite) return false;
  }
  return true;
}

/**
 * Strict MTProto DH parameter validation (https://core.telegram.org/mtproto/auth_key#6-server-responds-with)
 */
function verifyDhParams(g, dhPrimeBuf, gABuf, options = {}) {
  const p = bufferToBigIntBE(dhPrimeBuf);
  const gA = bufferToBigIntBE(gABuf);
  const minPrime = 1n << 2047n;
  const maxPrime = 1n << 2048n;

  if (!options.allowSmallTestPrime) {
    if (p <= minPrime || p >= maxPrime) {
      throw new Error('DH prime bukan 2048-bit (harus 2^2047 < p < 2^2048).');
    }

    const primeHex = dhPrimeBuf.toString('hex').toLowerCase();
    if (!KNOWN_TELEGRAM_DH_PRIMES.has(primeHex)) {
      if (!isProbablePrimeMillerRabin(p, 15) || !isProbablePrimeMillerRabin((p - 1n) >> 1n, 15)) {
        throw new Error('DH prime gagal verifikasi safe prime.');
      }
    }

    const gInt = Number(g);
    if (gInt === 2 && p % 8n !== 7n) throw new Error('DH g=2 tidak memenuhi p mod 8 = 7.');
    if (gInt === 3 && p % 3n !== 2n) throw new Error('DH g=3 tidak memenuhi p mod 3 = 2.');
    if (gInt === 5 && p % 5n !== 1n && p % 5n !== 4n) {
      throw new Error('DH g=5 tidak memenuhi p mod 5 in {1, 4}.');
    }
    if (gInt === 6 && p % 24n !== 19n && p % 24n !== 23n) {
      throw new Error('DH g=6 tidak memenuhi p mod 24 in {19, 23}.');
    }
    if (gInt === 7 && p % 7n !== 3n && p % 7n !== 5n && p % 7n !== 6n) {
      throw new Error('DH g=7 tidak memenuhi p mod 7 in {3, 5, 6}.');
    }
    if (![2, 3, 4, 5, 6, 7].includes(gInt)) {
      throw new Error(`DH generator g=${gInt} tidak diizinkan.`);
    }

    const safetyMargin = 1n << (2048n - 64n);
    if (gA <= safetyMargin || gA >= p - safetyMargin) {
      throw new Error('Nilai g_a di luar batas keamanan MTProto (2^(2048-64) .. p - 2^(2048-64)).');
    }
  } else {
    if (gA <= 1n || gA >= p - 1n) {
      throw new Error('Nilai g_a di luar batas (1 < g_a < p - 1).');
    }
  }

  return { p, gA };
}

// IEEE CRC32 table for MTProto Full TCP Transport
const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    crc = CRC32_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/**
 * Official Telegram Mini App (WebApp) initData HMAC-SHA256 verification
 * https://core.telegram.org/bots/webapps#validating-data-received-via-the-mini-app
 */
function verifyWebAppInitData(initData, botToken, maxAgeSeconds = 86400) {
  const params = new URLSearchParams(String(initData || ''));
  const hash = params.get('hash');
  if (!hash) {
    return { valid: false, error: 'Parameter hash tidak ditemukan pada initData.' };
  }
  params.delete('hash');

  const pairs = [];
  for (const [k, v] of [...params.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    pairs.push(`${k}=${v}`);
  }
  const dataCheckString = pairs.join('\n');
  const secretKey = crypto.createHmac('sha256', 'WebAppData').update(String(botToken || '')).digest();
  const computedHash = crypto.createHmac('sha256', secretKey).update(dataCheckString).digest('hex');

  const hashBuf = Buffer.from(hash, 'hex');
  const computedBuf = Buffer.from(computedHash, 'hex');
  const hashValid = hashBuf.length === computedBuf.length && crypto.timingSafeEqual(hashBuf, computedBuf);

  const authDate = Number(params.get('auth_date') || 0);
  const nowSec = Math.floor(Date.now() / 1000);
  const expired = maxAgeSeconds > 0 && authDate > 0 && nowSec - authDate > maxAgeSeconds;

  let user = null;
  if (params.get('user')) {
    try {
      user = JSON.parse(params.get('user'));
    } catch (_) {
      user = null;
    }
  }

  return {
    valid: hashValid && !expired,
    hashValid,
    expired,
    authDate,
    user,
    queryId: params.get('query_id') || null,
    startParam: params.get('start_param') || null,
    chatType: params.get('chat_type') || null,
    chatInstance: params.get('chat_instance') || null,
  };
}

/**
 * Official Telegram Login Widget hash verification
 * https://core.telegram.org/widgets/login#checking-authorization
 */
function verifyLoginWidgetAuth(authData, botToken, maxAgeSeconds = 86400) {
  const data = { ...(authData || {}) };
  const hash = String(data.hash || '');
  if (!hash) {
    return { valid: false, error: 'Field hash tidak ditemukan.' };
  }
  delete data.hash;

  const pairs = Object.keys(data)
    .filter((k) => data[k] !== undefined && data[k] !== null && data[k] !== '')
    .sort()
    .map((k) => `${k}=${data[k]}`);
  const dataCheckString = pairs.join('\n');
  const secretKey = sha256(Buffer.from(String(botToken || ''), 'utf8'));
  const computedHash = crypto.createHmac('sha256', secretKey).update(dataCheckString).digest('hex');

  const hashBuf = Buffer.from(hash, 'hex');
  const computedBuf = Buffer.from(computedHash, 'hex');
  const hashValid = hashBuf.length === computedBuf.length && crypto.timingSafeEqual(hashBuf, computedBuf);
  const authDate = Number(data.auth_date || 0);
  const expired = maxAgeSeconds > 0 && authDate > 0 && Math.floor(Date.now() / 1000) - authDate > maxAgeSeconds;

  return {
    valid: hashValid && !expired,
    hashValid,
    expired,
    authDate,
    data,
  };
}

module.exports = {
  TELEGRAM_RSA_PEMS,
  KNOWN_TELEGRAM_DH_PRIMES,
  sha1,
  sha256,
  xorBuffers,
  bufferToBigIntBE,
  bigIntToBufferBE,
  stripLeadingZeroBytes,
  modPow,
  parseRsaPublicKeyPem,
  getTelegramRsaKeys,
  findRsaKeyByFingerprints,
  aesIgeEncrypt,
  aesIgeDecrypt,
  rsaPadEncrypt,
  rsaPadDecrypt,
  computeMtproto2AesKeyIv,
  encryptMtproto2Packet,
  decryptMtproto2Packet,
  computeTmpAesKeyIv,
  computeNewNonceHash,
  factorizePQ,
  isProbablePrimeMillerRabin,
  verifyDhParams,
  crc32,
  verifyWebAppInitData,
  verifyLoginWidgetAuth,
};
