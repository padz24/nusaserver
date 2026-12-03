const crypto = require('crypto');
const { serialize, deserialize, TLReader } = require('./tlCodec');
const {
  sha1,
  xorBuffers,
  bufferToBigIntBE,
  bigIntToBufferBE,
  modPow,
  findRsaKeyByFingerprints,
  aesIgeEncrypt,
  aesIgeDecrypt,
  rsaPadEncrypt,
  computeTmpAesKeyIv,
  computeNewNonceHash,
  factorizePQ,
  verifyDhParams,
} = require('./crypto');

function buildPlainMessage(msgId, bodyBuf) {
  const header = Buffer.allocUnsafe(20);
  header.writeBigInt64LE(0n, 0); // auth_key_id = 0 (unencrypted)
  header.writeBigInt64LE(msgId, 8);
  header.writeInt32LE(bodyBuf.length, 16);
  return Buffer.concat([header, bodyBuf]);
}

function parsePlainMessage(packetBuf) {
  if (packetBuf.length < 20) {
    throw new Error(`Unencrypted MTProto packet terlalu pendek (${packetBuf.length} byte).`);
  }
  const authKeyId = packetBuf.readBigInt64LE(0);
  if (authKeyId !== 0n) {
    throw new Error(`Expected unencrypted packet (auth_key_id=0), got ${authKeyId.toString()}`);
  }
  const msgId = packetBuf.readBigInt64LE(8);
  const bodyLen = packetBuf.readInt32LE(16);
  if (bodyLen < 0 || 20 + bodyLen > packetBuf.length) {
    throw new Error(`Invalid unencrypted MTProto body length: ${bodyLen}`);
  }
  const body = packetBuf.subarray(20, 20 + bodyLen);
  return { msgId, body };
}

/**
 * Full 3-round MTProto 2.0 Diffie-Hellman Authorization Key Exchange
 * Spec: https://core.telegram.org/mtproto/auth_key
 */
async function performAuthKeyExchange(transport, options = {}) {
  const dcId = Number(options.dcId || 2);
  const testMode = Boolean(options.testMode);
  const mediaOnly = Boolean(options.mediaOnly);
  const extraRsaPems = options.extraRsaPems || [];
  const timeoutMs = Number(options.timeoutMs || 20000);
  const allowSmallTestPrime = Boolean(options.allowSmallTestPrime);

  let lastMsgId = 0n;
  const nextPlainMsgId = () => {
    const nowSec = BigInt(Math.floor(Date.now() / 1000));
    const frac = BigInt(Date.now() % 1000) << 22n;
    let id = ((nowSec << 32n) | frac) & ~3n;
    if (id <= lastMsgId) id = lastMsgId + 4n;
    lastMsgId = id;
    return id;
  };

  const sendPlainRpc = (tlObj) =>
    new Promise((resolve, reject) => {
      const body = serialize(tlObj);
      const packet = buildPlainMessage(nextPlainMsgId(), body);

      let settled = false;
      const cleanup = () => {
        clearTimeout(timer);
        transport.off('packet', onPacket);
        transport.off('transportError', onTransportError);
        transport.off('error', onError);
        transport.off('close', onClose);
      };

      const onPacket = (rawPacket) => {
        if (settled) return;
        settled = true;
        cleanup();
        try {
          const parsed = parsePlainMessage(rawPacket);
          const obj = deserialize(parsed.body);
          resolve({ msgId: parsed.msgId, obj });
        } catch (err) {
          reject(err);
        }
      };

      const onTransportError = (code) => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(new Error(`MTProto Transport Error -${code} saat pembuatan Auth Key (DC${dcId}).`));
      };

      const onError = (err) => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(err);
      };

      const onClose = () => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(new Error('Koneksi ditutup saat handshake pembuatan Auth Key.'));
      };

      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(new Error(`Handshake Auth Key melebihi batas waktu (${timeoutMs}ms).`));
      }, timeoutMs);

      transport.on('packet', onPacket);
      transport.on('transportError', onTransportError);
      transport.on('error', onError);
      transport.on('close', onClose);

      try {
        transport.send(packet);
      } catch (err) {
        if (!settled) {
          settled = true;
          cleanup();
          reject(err);
        }
      }
    });

  // Step 1: req_pq_multi -> resPQ
  const nonce = crypto.randomBytes(16);
  const { obj: resPQ } = await sendPlainRpc({ _: 'req_pq_multi', nonce });
  if (!resPQ || resPQ._ !== 'resPQ') {
    throw new Error(`Expected resPQ, got ${resPQ?._ || 'unknown'}`);
  }
  if (!crypto.timingSafeEqual(resPQ.nonce, nonce)) {
    throw new Error('resPQ nonce mismatch.');
  }

  const serverNonce = resPQ.server_nonce;
  const pqBuf = resPQ.pq;

  // Step 2: Factor pq = p * q (p < q)
  const [pBig, qBig] = factorizePQ(pqBuf);
  const pBuf = bigIntToBufferBE(pBig);
  const qBuf = bigIntToBufferBE(qBig);

  // Step 3: Match server RSA public key by fingerprint & encrypt p_q_inner_data_dc using RSA_PAD
  const rsaKey = findRsaKeyByFingerprints(resPQ.server_public_key_fingerprints, testMode, extraRsaPems);
  if (!rsaKey) {
    throw new Error(
      `Tidak ada RSA Public Key yang cocok dengan fingerprints server: ${(resPQ.server_public_key_fingerprints || []).map(String).join(', ')}`
    );
  }

  const newNonce = crypto.randomBytes(32);
  let encodedDcId = testMode ? dcId + 10000 : dcId;
  if (mediaOnly) encodedDcId = -encodedDcId;

  const pqInnerData = serialize({
    _: 'p_q_inner_data_dc',
    pq: pqBuf,
    p: pBuf,
    q: qBuf,
    nonce,
    server_nonce: serverNonce,
    new_nonce: newNonce,
    dc: encodedDcId,
  });

  const encryptedData = rsaPadEncrypt(pqInnerData, rsaKey);

  // Step 4: req_DH_params -> server_DH_params_ok
  const { obj: dhParamsRes } = await sendPlainRpc({
    _: 'req_DH_params',
    nonce,
    server_nonce: serverNonce,
    p: pBuf,
    q: qBuf,
    public_key_fingerprint: rsaKey.fingerprint,
    encrypted_data: encryptedData,
  });

  if (!dhParamsRes || dhParamsRes._ !== 'server_DH_params_ok') {
    throw new Error(`Expected server_DH_params_ok, got ${dhParamsRes?._ || 'unknown'}`);
  }
  if (
    !crypto.timingSafeEqual(dhParamsRes.nonce, nonce) ||
    !crypto.timingSafeEqual(dhParamsRes.server_nonce, serverNonce)
  ) {
    throw new Error('server_DH_params_ok nonce/server_nonce mismatch.');
  }

  // Step 5: Decrypt server_DH_inner_data with tmp_aes_key / tmp_aes_iv & verify SHA-1
  const { tmpAesKey, tmpAesIv } = computeTmpAesKeyIv(newNonce, serverNonce);
  const answerWithHash = aesIgeDecrypt(dhParamsRes.encrypted_answer, tmpAesKey, tmpAesIv);
  const expectedSha1 = answerWithHash.subarray(0, 20);
  const reader = new TLReader(answerWithHash.subarray(20));
  const innerStart = 20;
  const serverDhInner = reader.readObject();
  const innerEnd = innerStart + reader.offset;
  const actualSha1 = sha1(answerWithHash.subarray(innerStart, innerEnd));

  if (!crypto.timingSafeEqual(expectedSha1, actualSha1)) {
    throw new Error('SHA-1 server_DH_inner_data tidak cocok.');
  }
  if (!serverDhInner || serverDhInner._ !== 'server_DH_inner_data') {
    throw new Error(`Expected server_DH_inner_data, got ${serverDhInner?._}`);
  }
  if (
    !crypto.timingSafeEqual(serverDhInner.nonce, nonce) ||
    !crypto.timingSafeEqual(serverDhInner.server_nonce, serverNonce)
  ) {
    throw new Error('server_DH_inner_data nonce/server_nonce mismatch.');
  }

  // Step 6: Validate DH parameters strictly per MTProto 2.0 security guidelines
  const { p: dhPrime, gA } = verifyDhParams(serverDhInner.g, serverDhInner.dh_prime, serverDhInner.g_a, {
    allowSmallTestPrime,
  });
  const gBig = BigInt(serverDhInner.g);
  const timeOffset = Number(serverDhInner.server_time) - Math.floor(Date.now() / 1000);

  // Step 7: Compute b, g_b = g^b mod p, auth_key = g_a^b mod p & send set_client_DH_params (with retry support)
  let retryId = 0n;
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const bBuf = crypto.randomBytes(256);
    const bBig = bufferToBigIntBE(bBuf);
    const gBBig = modPow(gBig, bBig, dhPrime);
    const gBBuf = bigIntToBufferBE(gBBig);

    const authKeyBig = modPow(gA, bBig, dhPrime);
    const authKey = bigIntToBufferBE(authKeyBig, 256);
    const authKeyHashFull = sha1(authKey);
    const authKeyAuxHash = authKeyHashFull.subarray(0, 8);
    const authKeyId = authKeyHashFull.subarray(12, 20);

    const clientDhInner = serialize({
      _: 'client_DH_inner_data',
      nonce,
      server_nonce: serverNonce,
      retry_id: retryId,
      g_b: gBBuf,
    });
    const clientDataHash = sha1(clientDhInner);
    const rawBlock = Buffer.concat([clientDataHash, clientDhInner]);
    const padLen = (16 - (rawBlock.length % 16)) % 16;
    const paddedClientData = padLen > 0 ? Buffer.concat([rawBlock, crypto.randomBytes(padLen)]) : rawBlock;
    const encryptedClientDh = aesIgeEncrypt(paddedClientData, tmpAesKey, tmpAesIv);

    const { obj: dhGenRes } = await sendPlainRpc({
      _: 'set_client_DH_params',
      nonce,
      server_nonce: serverNonce,
      encrypted_data: encryptedClientDh,
    });

    if (
      !dhGenRes ||
      !crypto.timingSafeEqual(dhGenRes.nonce, nonce) ||
      !crypto.timingSafeEqual(dhGenRes.server_nonce, serverNonce)
    ) {
      throw new Error('set_client_DH_params response nonce mismatch.');
    }

    if (dhGenRes._ === 'dh_gen_ok') {
      const expectedHash1 = computeNewNonceHash(newNonce, 1, authKeyAuxHash);
      if (!crypto.timingSafeEqual(expectedHash1, dhGenRes.new_nonce_hash1)) {
        throw new Error('Verifikasi new_nonce_hash1 gagal pada dh_gen_ok.');
      }
      const serverSalt = xorBuffers(newNonce.subarray(0, 8), serverNonce.subarray(0, 8)).readBigInt64LE(0);
      return {
        dcId,
        testMode,
        authKey,
        authKeyId,
        authKeyIdHex: authKeyId.toString('hex'),
        serverSalt,
        timeOffset,
        rsaFingerprint: rsaKey.fingerprint.toString(),
      };
    }

    if (dhGenRes._ === 'dh_gen_retry') {
      const expectedHash2 = computeNewNonceHash(newNonce, 2, authKeyAuxHash);
      if (!crypto.timingSafeEqual(expectedHash2, dhGenRes.new_nonce_hash2)) {
        throw new Error('Verifikasi new_nonce_hash2 gagal pada dh_gen_retry.');
      }
      retryId = authKeyAuxHash.readBigInt64LE(0);
      continue;
    }

    throw new Error(`DH Auth Key Exchange ditolak server (${dhGenRes._}).`);
  }

  throw new Error('DH Auth Key Exchange gagal setelah 5 percobaan.');
}

module.exports = {
  buildPlainMessage,
  parsePlainMessage,
  performAuthKeyExchange,
};
