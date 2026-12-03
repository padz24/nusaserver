/**
 * Official Telegram Bot API Dialog ID <-> MTProto Peer ID Converter
 * Spec: https://core.telegram.org/api/bots/ids
 */

const MAX_USER_ID = 0xffffffffffn; // 1099511627775
const MAX_CHAT_ID = 999999999999n;
const CHANNEL_OFFSET = 1000000000000n;
const MAX_CHANNEL_ID = 997852516352n;
const MIN_MONOFORUM_ID = 1002147483649n;
const MAX_MONOFORUM_ID = 3000000000000n;
const SECRET_CHAT_OFFSET = 2000000000000n;
const MIN_SECRET_CHAT_ID = -2147483648n;
const MAX_SECRET_CHAT_ID = 2147483647n;

function toBigInt(val) {
  if (typeof val === 'bigint') return val;
  if (typeof val === 'number') return BigInt(Math.trunc(val));
  return BigInt(String(val || '0').trim());
}

/**
 * Convert MTProto peer (or { type, id }) to unified Bot API Dialog ID (BigInt)
 */
function toBotApiDialogId(peerOrType, rawId = null) {
  let type;
  let id;

  if (typeof peerOrType === 'string') {
    type = peerOrType.toLowerCase();
    id = toBigInt(rawId);
  } else if (peerOrType && typeof peerOrType === 'object') {
    const p = peerOrType;
    if (p._ === 'peerUser' || p._ === 'inputPeerUser' || p._ === 'user') {
      type = 'user';
      id = toBigInt(p.user_id ?? p.id);
    } else if (p._ === 'peerChat' || p._ === 'inputPeerChat' || p._ === 'chat' || p._ === 'chatForbidden') {
      type = 'chat';
      id = toBigInt(p.chat_id ?? p.id);
    } else if (p._ === 'peerChannel' || p._ === 'inputPeerChannel' || p._ === 'channel' || p._ === 'channelForbidden') {
      type = p.monoforum ? 'monoforum' : 'channel';
      id = toBigInt(p.channel_id ?? p.id);
    } else if (p.type && p.id !== undefined) {
      type = String(p.type).toLowerCase();
      id = toBigInt(p.id);
    } else {
      throw new Error(`Objek peer tidak dikenali: ${p._ || JSON.stringify(p)}`);
    }
  } else {
    throw new Error('Argumen peer tidak valid.');
  }

  if (type === 'user') {
    if (id < 1n || id > MAX_USER_ID) {
      throw new Error(`MTProto user_id di luar rentang (1..${MAX_USER_ID}): ${id}`);
    }
    return id;
  }

  if (type === 'chat') {
    if (id < 1n || id > MAX_CHAT_ID) {
      throw new Error(`MTProto chat_id di luar rentang (1..${MAX_CHAT_ID}): ${id}`);
    }
    return -id;
  }

  if (type === 'channel' || type === 'supergroup') {
    if (id >= MIN_MONOFORUM_ID && id <= MAX_MONOFORUM_ID) {
      return -(CHANNEL_OFFSET + id);
    }
    if (id < 1n || id > MAX_CHANNEL_ID) {
      throw new Error(`MTProto channel_id di luar rentang (1..${MAX_CHANNEL_ID}): ${id}`);
    }
    return -(CHANNEL_OFFSET + id);
  }

  if (type === 'monoforum') {
    if (id < MIN_MONOFORUM_ID || id > MAX_MONOFORUM_ID) {
      throw new Error(`MTProto monoforum_id di luar rentang (${MIN_MONOFORUM_ID}..${MAX_MONOFORUM_ID}): ${id}`);
    }
    return -(CHANNEL_OFFSET + id);
  }

  if (type === 'secret_chat' || type === 'secretchat') {
    if (id < MIN_SECRET_CHAT_ID || id > MAX_SECRET_CHAT_ID) {
      throw new Error(`MTProto secret_chat_id di luar rentang (${MIN_SECRET_CHAT_ID}..${MAX_SECRET_CHAT_ID}): ${id}`);
    }
    return id - SECRET_CHAT_OFFSET;
  }

  throw new Error(`Tipe peer tidak dikenal: ${type}`);
}

/**
 * Convert Bot API Dialog ID to MTProto peer descriptor
 */
function fromBotApiDialogId(dialogIdInput) {
  const id = toBigInt(dialogIdInput);

  if (id >= 1n && id <= MAX_USER_ID) {
    return {
      type: 'user',
      mtprotoId: id,
      botApiId: id,
      peer: { _: 'peerUser', user_id: id },
    };
  }

  if (id <= -1n && id >= -MAX_CHAT_ID) {
    const chatId = -id;
    return {
      type: 'chat',
      mtprotoId: chatId,
      botApiId: id,
      peer: { _: 'peerChat', chat_id: chatId },
    };
  }

  if (id <= -(CHANNEL_OFFSET + 1n) && id >= -(CHANNEL_OFFSET + MAX_CHANNEL_ID)) {
    const channelId = -id - CHANNEL_OFFSET;
    return {
      type: 'channel',
      mtprotoId: channelId,
      botApiId: id,
      peer: { _: 'peerChannel', channel_id: channelId },
    };
  }

  if (id <= -(CHANNEL_OFFSET + MIN_MONOFORUM_ID) && id >= -(CHANNEL_OFFSET + MAX_MONOFORUM_ID)) {
    const monoId = -id - CHANNEL_OFFSET;
    return {
      type: 'monoforum',
      mtprotoId: monoId,
      botApiId: id,
      peer: { _: 'peerChannel', channel_id: monoId },
    };
  }

  const minSecretBotApi = MIN_SECRET_CHAT_ID - SECRET_CHAT_OFFSET; // -2002147483648
  const maxSecretBotApi = MAX_SECRET_CHAT_ID - SECRET_CHAT_OFFSET; // -1997852516353
  if (id >= minSecretBotApi && id <= maxSecretBotApi) {
    const secretId = id + SECRET_CHAT_OFFSET;
    return {
      type: 'secret_chat',
      mtprotoId: secretId,
      botApiId: id,
      peer: { _: 'encryptedChat', id: Number(secretId) },
    };
  }

  throw new Error(`Bot API Dialog ID di luar semua rentang resmi Telegram: ${id.toString()}`);
}

function buildInputPeerFromPeerRecord(record) {
  if (!record) return null;
  if (record.peer_type === 'user') {
    return {
      _: 'inputPeerUser',
      user_id: BigInt(record.mtproto_id),
      access_hash: BigInt(record.access_hash || '0'),
    };
  }
  if (record.peer_type === 'chat') {
    return {
      _: 'inputPeerChat',
      chat_id: BigInt(record.mtproto_id),
    };
  }
  if (record.peer_type === 'channel' || record.peer_type === 'monoforum') {
    return {
      _: 'inputPeerChannel',
      channel_id: BigInt(record.mtproto_id),
      access_hash: BigInt(record.access_hash || '0'),
    };
  }
  return null;
}

function buildInputUserFromPeerRecord(record) {
  if (!record || record.peer_type !== 'user') return null;
  return {
    _: 'inputUser',
    user_id: BigInt(record.mtproto_id),
    access_hash: BigInt(record.access_hash || '0'),
  };
}

function buildInputChannelFromPeerRecord(record) {
  if (!record || (record.peer_type !== 'channel' && record.peer_type !== 'monoforum')) return null;
  return {
    _: 'inputChannel',
    channel_id: BigInt(record.mtproto_id),
    access_hash: BigInt(record.access_hash || '0'),
  };
}

module.exports = {
  toBotApiDialogId,
  fromBotApiDialogId,
  buildInputPeerFromPeerRecord,
  buildInputUserFromPeerRecord,
  buildInputChannelFromPeerRecord,
};
