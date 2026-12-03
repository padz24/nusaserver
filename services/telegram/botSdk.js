const path = require('path');
const { randomInt64 } = require('./mtproto/client');
const { parseFormattedText } = require('./entityParser');
const {
  toBotApiDialogId,
  fromBotApiDialogId,
  buildInputPeerFromPeerRecord,
  buildInputUserFromPeerRecord,
  buildInputChannelFromPeerRecord,
} = require('./peerUtils');
const { uploadFile, downloadFile } = require('./fileTransfer');
const { verifyWebAppInitData, verifyLoginWidgetAuth } = require('./mtproto/crypto');

const MIME_BY_EXT = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.oga': 'audio/ogg',
  '.wav': 'audio/wav',
  '.pdf': 'application/pdf',
  '.zip': 'application/zip',
  '.tar': 'application/x-tar',
  '.gz': 'application/gzip',
  '.json': 'application/json',
  '.txt': 'text/plain',
  '.log': 'text/plain',
  '.tgs': 'application/x-tgsticker',
};

function guessMimeType(fileName, fallback = 'application/octet-stream') {
  const ext = path.extname(String(fileName || '')).toLowerCase();
  return MIME_BY_EXT[ext] || fallback;
}

function buildButtonStyle(style) {
  if (!style || typeof style !== 'object') return undefined;
  if (style._ === 'keyboardButtonStyle') return style;
  return {
    _: 'keyboardButtonStyle',
    bg_primary: Boolean(style.bg_primary || style.variant === 'primary'),
    bg_danger: Boolean(style.bg_danger || style.variant === 'danger'),
    bg_success: Boolean(style.bg_success || style.variant === 'success'),
    icon: style.icon !== undefined ? BigInt(style.icon) : undefined,
  };
}

/**
 * Builds any Layer 225 KeyboardButton constructor from ergonomic shorthand or raw TL object
 */
function buildKeyboardButton(btn) {
  if (!btn || typeof btn !== 'object') {
    return { _: 'keyboardButton', text: String(btn ?? '') };
  }
  if (btn._) return btn;

  const style = buildButtonStyle(btn.style);
  const text = String(btn.text || btn.label || '');

  if (btn.url) {
    return { _: 'keyboardButtonUrl', text, url: String(btn.url), style };
  }
  if (btn.callback_data !== undefined || btn.callbackData !== undefined) {
    const raw = btn.callback_data ?? btn.callbackData;
    const data = Buffer.isBuffer(raw) ? raw : Buffer.from(String(raw), 'utf8');
    return {
      _: 'keyboardButtonCallback',
      requires_password: Boolean(btn.requires_password),
      text,
      data,
      style,
    };
  }
  if (btn.web_app || btn.webApp) {
    const url = typeof (btn.web_app || btn.webApp) === 'string'
      ? (btn.web_app || btn.webApp)
      : (btn.web_app || btn.webApp).url;
    return {
      _: btn.simple ? 'keyboardButtonSimpleWebView' : 'keyboardButtonWebView',
      text,
      url: String(url || ''),
      style,
    };
  }
  if (btn.copy_text !== undefined || btn.copyText !== undefined) {
    const copy = btn.copy_text ?? btn.copyText;
    return {
      _: 'keyboardButtonCopy',
      text,
      copy_text: typeof copy === 'object' ? String(copy.text || '') : String(copy),
      style,
    };
  }
  if (btn.switch_inline_query !== undefined || btn.switch_inline_query_current_chat !== undefined) {
    const samePeer = btn.switch_inline_query_current_chat !== undefined;
    const query = String(samePeer ? btn.switch_inline_query_current_chat : btn.switch_inline_query);
    return {
      _: 'keyboardButtonSwitchInline',
      same_peer: samePeer,
      text,
      query,
      peer_types: btn.peer_types,
      style,
    };
  }
  if (btn.login_url) {
    const lu = typeof btn.login_url === 'string' ? { url: btn.login_url } : btn.login_url;
    return {
      _: 'inputKeyboardButtonUrlAuth',
      request_write_access: Boolean(lu.request_write_access),
      text,
      fwd_text: lu.forward_text || lu.fwd_text,
      url: String(lu.url || ''),
      bot: lu.bot || { _: 'inputUserSelf' },
      style,
    };
  }
  if (btn.pay) {
    return { _: 'keyboardButtonBuy', text, style };
  }
  if (btn.callback_game) {
    return { _: 'keyboardButtonGame', text, style };
  }
  if (btn.user_id) {
    return { _: 'keyboardButtonUserProfile', text, user_id: BigInt(btn.user_id), style };
  }
  if (btn.request_contact) {
    return { _: 'keyboardButtonRequestPhone', text, style };
  }
  if (btn.request_location) {
    return { _: 'keyboardButtonRequestGeoLocation', text, style };
  }
  if (btn.request_poll) {
    return {
      _: 'keyboardButtonRequestPoll',
      quiz: btn.request_poll.type === 'quiz' ? true : btn.request_poll.type === 'regular' ? false : undefined,
      text,
      style,
    };
  }
  if (btn.request_peer) {
    return {
      _: 'inputKeyboardButtonRequestPeer',
      name_requested: Boolean(btn.request_peer.name_requested),
      username_requested: Boolean(btn.request_peer.username_requested),
      photo_requested: Boolean(btn.request_peer.photo_requested),
      text,
      button_id: Number(btn.request_peer.button_id || 1),
      peer_type: btn.request_peer.peer_type || { _: 'requestPeerTypeUser' },
      max_quantity: Number(btn.request_peer.max_quantity || 1),
      style,
    };
  }

  return { _: 'keyboardButton', text, style };
}

function buildInlineKeyboard(rows = []) {
  return {
    _: 'replyInlineMarkup',
    rows: (rows || []).map((row) => ({
      _: 'keyboardButtonRow',
      buttons: (Array.isArray(row) ? row : [row]).map(buildKeyboardButton),
    })),
  };
}

function buildReplyKeyboard(rows = [], options = {}) {
  return {
    _: 'replyKeyboardMarkup',
    resize: options.resize !== false,
    single_use: Boolean(options.single_use || options.one_time_keyboard),
    selective: Boolean(options.selective),
    persistent: Boolean(options.persistent || options.is_persistent),
    placeholder: options.placeholder || options.input_field_placeholder || undefined,
    rows: (rows || []).map((row) => ({
      _: 'keyboardButtonRow',
      buttons: (Array.isArray(row) ? row : [row]).map(buildKeyboardButton),
    })),
  };
}

function buildRemoveKeyboard(selective = false) {
  return { _: 'replyKeyboardHide', selective: Boolean(selective) };
}

function buildForceReply(options = {}) {
  return {
    _: 'replyKeyboardForceReply',
    single_use: Boolean(options.single_use),
    selective: Boolean(options.selective),
    placeholder: options.placeholder || options.input_field_placeholder || undefined,
  };
}

function normalizeReplyMarkup(markup) {
  if (!markup) return undefined;
  if (markup._) return markup;
  if (Array.isArray(markup.inline_keyboard)) return buildInlineKeyboard(markup.inline_keyboard);
  if (Array.isArray(markup.keyboard)) return buildReplyKeyboard(markup.keyboard, markup);
  if (markup.remove_keyboard) return buildRemoveKeyboard(markup.selective);
  if (markup.force_reply) return buildForceReply(markup);
  if (Array.isArray(markup)) return buildInlineKeyboard(markup);
  return markup;
}

function buildSendMessageAction(action, extra = {}) {
  if (action && typeof action === 'object' && action._) return action;
  const map = {
    typing: { _: 'sendMessageTypingAction' },
    cancel: { _: 'sendMessageCancelAction' },
    record_video: { _: 'sendMessageRecordVideoAction' },
    upload_video: { _: 'sendMessageUploadVideoAction', progress: Number(extra.progress || 0) },
    record_voice: { _: 'sendMessageRecordAudioAction' },
    record_audio: { _: 'sendMessageRecordAudioAction' },
    upload_voice: { _: 'sendMessageUploadAudioAction', progress: Number(extra.progress || 0) },
    upload_audio: { _: 'sendMessageUploadAudioAction', progress: Number(extra.progress || 0) },
    upload_photo: { _: 'sendMessageUploadPhotoAction', progress: Number(extra.progress || 0) },
    upload_document: { _: 'sendMessageUploadDocumentAction', progress: Number(extra.progress || 0) },
    find_location: { _: 'sendMessageGeoLocationAction' },
    choose_contact: { _: 'sendMessageChooseContactAction' },
    game_play: { _: 'sendMessageGamePlayAction' },
    record_video_note: { _: 'sendMessageRecordRoundAction' },
    upload_video_note: { _: 'sendMessageUploadRoundAction', progress: Number(extra.progress || 0) },
    choose_sticker: { _: 'sendMessageChooseStickerAction' },
    speaking: { _: 'speakingInGroupCallAction' },
  };
  return map[String(action || 'typing').toLowerCase()] || { _: 'sendMessageTypingAction' };
}

function buildReaction(item) {
  if (!item) return { _: 'reactionEmpty' };
  if (typeof item === 'object' && item._) return item;
  if (typeof item === 'object' && item.paid) return { _: 'reactionPaid' };
  if (typeof item === 'object' && item.custom_emoji_id) {
    return { _: 'reactionCustomEmoji', document_id: BigInt(item.custom_emoji_id) };
  }
  return { _: 'reactionEmoji', emoticon: String(item) };
}

function buildChatAdminRights(rights = {}) {
  if (rights._ === 'chatAdminRights') return rights;
  return {
    _: 'chatAdminRights',
    change_info: Boolean(rights.change_info),
    post_messages: Boolean(rights.post_messages),
    edit_messages: Boolean(rights.edit_messages),
    delete_messages: Boolean(rights.delete_messages),
    ban_users: Boolean(rights.ban_users),
    invite_users: Boolean(rights.invite_users),
    pin_messages: Boolean(rights.pin_messages),
    add_admins: Boolean(rights.add_admins),
    anonymous: Boolean(rights.anonymous),
    manage_call: Boolean(rights.manage_call),
    other: rights.other !== false,
    manage_topics: Boolean(rights.manage_topics),
    post_stories: Boolean(rights.post_stories),
    edit_stories: Boolean(rights.edit_stories),
    delete_stories: Boolean(rights.delete_stories),
    manage_direct_messages: Boolean(rights.manage_direct_messages),
    manage_ranks: Boolean(rights.manage_ranks),
  };
}

function buildChatBannedRights(rights = {}, untilDate = 0) {
  if (rights._ === 'chatBannedRights') return rights;
  return {
    _: 'chatBannedRights',
    view_messages: Boolean(rights.view_messages),
    send_messages: Boolean(rights.send_messages),
    send_media: Boolean(rights.send_media),
    send_stickers: Boolean(rights.send_stickers),
    send_gifs: Boolean(rights.send_gifs),
    send_games: Boolean(rights.send_games),
    send_inline: Boolean(rights.send_inline),
    embed_links: Boolean(rights.embed_links),
    send_polls: Boolean(rights.send_polls),
    change_info: Boolean(rights.change_info),
    invite_users: Boolean(rights.invite_users),
    pin_messages: Boolean(rights.pin_messages),
    manage_topics: Boolean(rights.manage_topics),
    send_photos: Boolean(rights.send_photos),
    send_videos: Boolean(rights.send_videos),
    send_roundvideos: Boolean(rights.send_roundvideos),
    send_audios: Boolean(rights.send_audios),
    send_voices: Boolean(rights.send_voices),
    send_docs: Boolean(rights.send_docs),
    send_plain: Boolean(rights.send_plain),
    edit_rank: Boolean(rights.edit_rank),
    send_reactions: Boolean(rights.send_reactions),
    until_date: Number(rights.until_date ?? untilDate) || 0,
  };
}

function buildTextWithEntities(text, parseMode = 'HTML') {
  if (text && typeof text === 'object' && text._ === 'textWithEntities') return text;
  const parsed = parseFormattedText(text, parseMode);
  return { _: 'textWithEntities', text: parsed.message, entities: parsed.entities };
}

class TelegramBotSdk {
  constructor(client, peerStore = null) {
    this.client = client;
    this.peerStore = peerStore; // { findByBotApiId, findByUsername, findByMtprotoId, upsertEntities }
  }

  /**
   * Direct Layer 225 TL RPC call (accesses ALL 783 API methods & 10 MTProto methods)
   */
  async invoke(method, params = {}, options = {}) {
    return this.client.invoke(method, params, options);
  }

  async invokeWithBusinessConnection(connectionId, method, params = {}, options = {}) {
    return this.client.invoke(method, params, { ...options, businessConnectionId: connectionId });
  }

  async invokeWithoutUpdates(method, params = {}, options = {}) {
    return this.client.invoke(method, params, { ...options, withoutUpdates: true });
  }

  /**
   * Resolves any peer target: raw InputPeer, 'me'/'self', '@username', numeric Bot API Dialog ID, or cached peer
   */
  async resolvePeer(target) {
    if (!target) throw new Error('Target peer/chat_id wajib diisi.');
    if (typeof target === 'object' && target._) {
      if (target._.startsWith('inputPeer')) return target;
      if (target._ === 'peerUser' || target._ === 'peerChat' || target._ === 'peerChannel') {
        const dialogId = toBotApiDialogId(target);
        return this.resolvePeer(dialogId.toString());
      }
      if (target._ === 'user') {
        return { _: 'inputPeerUser', user_id: BigInt(target.id), access_hash: BigInt(target.access_hash || 0) };
      }
      if (target._ === 'chat') {
        return { _: 'inputPeerChat', chat_id: BigInt(target.id) };
      }
      if (target._ === 'channel') {
        return { _: 'inputPeerChannel', channel_id: BigInt(target.id), access_hash: BigInt(target.access_hash || 0) };
      }
    }

    const str = String(target).trim();
    if (str === 'me' || str === 'self') {
      return { _: 'inputPeerSelf' };
    }

    // Username resolution (@username)
    if (str.startsWith('@') || /^[a-zA-Z][a-zA-Z0-9_]{3,}$/.test(str)) {
      const cleanUsername = str.replace(/^@/, '');
      if (this.peerStore) {
        const cached = this.peerStore.findByUsername(cleanUsername);
        if (cached) return buildInputPeerFromPeerRecord(cached);
      }
      const resolved = await this.invoke('contacts.resolveUsername', { username: cleanUsername });
      if (resolved?.peer) {
        const users = resolved.users || [];
        const chats = resolved.chats || [];
        if (resolved.peer._ === 'peerUser') {
          const u = users.find((x) => BigInt(x.id) === BigInt(resolved.peer.user_id));
          return { _: 'inputPeerUser', user_id: BigInt(resolved.peer.user_id), access_hash: BigInt(u?.access_hash || 0) };
        }
        if (resolved.peer._ === 'peerChannel') {
          const c = chats.find((x) => BigInt(x.id) === BigInt(resolved.peer.channel_id));
          return { _: 'inputPeerChannel', channel_id: BigInt(resolved.peer.channel_id), access_hash: BigInt(c?.access_hash || 0) };
        }
        if (resolved.peer._ === 'peerChat') {
          return { _: 'inputPeerChat', chat_id: BigInt(resolved.peer.chat_id) };
        }
      }
      throw new Error(`Username Telegram "${str}" tidak ditemukan.`);
    }

    // Numeric Bot API Dialog ID
    if (/^-?\d+$/.test(str)) {
      const info = fromBotApiDialogId(str);
      if (info.type === 'chat') {
        return { _: 'inputPeerChat', chat_id: info.mtprotoId };
      }
      if (this.peerStore) {
        const cached =
          this.peerStore.findByBotApiId(str) ||
          this.peerStore.findByMtprotoId(info.type, info.mtprotoId.toString());
        if (cached) {
          return buildInputPeerFromPeerRecord(cached);
        }
      }
      if (info.type === 'user') {
        return { _: 'inputPeerUser', user_id: info.mtprotoId, access_hash: 0n };
      }
      if (info.type === 'channel' || info.type === 'monoforum') {
        return { _: 'inputPeerChannel', channel_id: info.mtprotoId, access_hash: 0n };
      }
    }

    throw new Error(`Format peer tidak dapat dikenali: "${str}". Gunakan Bot API chat_id, @username, atau objek InputPeer.`);
  }

  async resolveInputUser(target) {
    if (target && typeof target === 'object' && target._ && target._.startsWith('inputUser')) {
      return target;
    }
    const peer = await this.resolvePeer(target);
    if (peer._ === 'inputPeerSelf') return { _: 'inputUserSelf' };
    if (peer._ === 'inputPeerUser') {
      return { _: 'inputUser', user_id: peer.user_id, access_hash: peer.access_hash };
    }
    if (this.peerStore && /^-?\d+$/.test(String(target))) {
      const rec = this.peerStore.findByBotApiId(String(target));
      const iu = buildInputUserFromPeerRecord(rec);
      if (iu) return iu;
    }
    throw new Error('Target bukan merupakan User Telegram.');
  }

  async resolveInputChannel(target) {
    if (target && typeof target === 'object' && target._ && target._.startsWith('inputChannel')) {
      return target;
    }
    const peer = await this.resolvePeer(target);
    if (peer._ === 'inputPeerChannel') {
      return { _: 'inputChannel', channel_id: peer.channel_id, access_hash: peer.access_hash };
    }
    if (this.peerStore && /^-?\d+$/.test(String(target))) {
      const rec = this.peerStore.findByBotApiId(String(target));
      const ic = buildInputChannelFromPeerRecord(rec);
      if (ic) return ic;
    }
    throw new Error('Target bukan merupakan Supergroup/Channel Telegram.');
  }

  async _buildReplyTo(options = {}) {
    if (options.reply_to && options.reply_to._) return options.reply_to;
    if (options.replyToMsgId || options.reply_to_msg_id || options.message_thread_id || options.top_msg_id) {
      const replyId = Number(options.replyToMsgId || options.reply_to_msg_id || options.message_thread_id || options.top_msg_id);
      const topId = options.message_thread_id || options.top_msg_id ? Number(options.message_thread_id || options.top_msg_id) : undefined;
      const quote = options.quote_text ? parseFormattedText(options.quote_text, options.parseMode || options.parse_mode) : null;
      return {
        _: 'inputReplyToMessage',
        reply_to_msg_id: replyId,
        top_msg_id: topId,
        quote_text: quote ? quote.message : undefined,
        quote_entities: quote && quote.entities.length ? quote.entities : undefined,
      };
    }
    return undefined;
  }

  // =========================================================================
  // 1. MESSAGING, ENTITIES, REACTIONS, PINNING, DRAFTS, AI STREAMING
  // =========================================================================

  async sendMessage(chatId, text, options = {}) {
    const peer = await this.resolvePeer(chatId);
    const parsed = options.entities
      ? { message: String(text ?? ''), entities: options.entities }
      : parseFormattedText(text, options.parseMode || options.parse_mode || 'HTML');

    const reply_to = await this._buildReplyTo(options);
    const reply_markup = normalizeReplyMarkup(options.replyMarkup || options.reply_markup);

    return this.invoke(
      'messages.sendMessage',
      {
        no_webpage: Boolean(options.noWebpage || options.no_webpage || options.disable_web_page_preview),
        silent: Boolean(options.silent || options.disable_notification),
        background: Boolean(options.background),
        clear_draft: Boolean(options.clear_draft),
        noforwards: Boolean(options.noforwards || options.protect_content),
        invert_media: Boolean(options.invert_media),
        allow_paid_floodskip: Boolean(options.allow_paid_floodskip),
        peer,
        reply_to,
        message: parsed.message,
        random_id: options.random_id ? BigInt(options.random_id) : randomInt64(),
        reply_markup,
        entities: parsed.entities.length > 0 ? parsed.entities : undefined,
        schedule_date: options.schedule_date ? Number(options.schedule_date) : undefined,
        effect: options.effect ? BigInt(options.effect) : undefined,
        allow_paid_stars: options.allow_paid_stars ? BigInt(options.allow_paid_stars) : undefined,
      },
      { businessConnectionId: options.businessConnectionId || options.business_connection_id }
    );
  }

  async editMessage(chatId, messageId, text, options = {}) {
    const peer = await this.resolvePeer(chatId);
    const parsed =
      text !== undefined && text !== null
        ? options.entities
          ? { message: String(text), entities: options.entities }
          : parseFormattedText(text, options.parseMode || options.parse_mode || 'HTML')
        : null;
    const reply_markup = normalizeReplyMarkup(options.replyMarkup || options.reply_markup);

    return this.invoke(
      'messages.editMessage',
      {
        no_webpage: Boolean(options.noWebpage || options.no_webpage || options.disable_web_page_preview),
        invert_media: Boolean(options.invert_media),
        peer,
        id: Number(messageId),
        message: parsed ? parsed.message : undefined,
        media: options.media || undefined,
        reply_markup,
        entities: parsed && parsed.entities.length > 0 ? parsed.entities : undefined,
        schedule_date: options.schedule_date ? Number(options.schedule_date) : undefined,
      },
      { businessConnectionId: options.businessConnectionId || options.business_connection_id }
    );
  }

  async deleteMessages(chatId, messageIds, options = {}) {
    const ids = (Array.isArray(messageIds) ? messageIds : [messageIds]).map(Number);
    if (chatId) {
      const peer = await this.resolvePeer(chatId);
      if (peer._ === 'inputPeerChannel') {
        return this.invoke('channels.deleteMessages', {
          channel: { _: 'inputChannel', channel_id: peer.channel_id, access_hash: peer.access_hash },
          id: ids,
        });
      }
    }
    return this.invoke('messages.deleteMessages', {
      revoke: options.revoke !== false,
      id: ids,
    });
  }

  async forwardMessages(fromChatId, toChatId, messageIds, options = {}) {
    const from_peer = await this.resolvePeer(fromChatId);
    const to_peer = await this.resolvePeer(toChatId);
    const ids = (Array.isArray(messageIds) ? messageIds : [messageIds]).map(Number);
    return this.invoke('messages.forwardMessages', {
      silent: Boolean(options.silent),
      drop_author: Boolean(options.drop_author || options.copy),
      drop_media_captions: Boolean(options.drop_media_captions),
      noforwards: Boolean(options.noforwards || options.protect_content),
      from_peer,
      to_peer,
      id: ids,
      random_id: ids.map(() => randomInt64()),
      top_msg_id: options.top_msg_id ? Number(options.top_msg_id) : undefined,
      schedule_date: options.schedule_date ? Number(options.schedule_date) : undefined,
      effect: options.effect ? BigInt(options.effect) : undefined,
    });
  }

  async copyMessage(fromChatId, toChatId, messageId, options = {}) {
    return this.forwardMessages(fromChatId, toChatId, [messageId], { ...options, drop_author: true });
  }

  async setTyping(chatId, action = 'typing', options = {}) {
    const peer = await this.resolvePeer(chatId);
    return this.invoke(
      'messages.setTyping',
      {
        peer,
        top_msg_id: options.top_msg_id ? Number(options.top_msg_id) : undefined,
        action: buildSendMessageAction(action, options),
      },
      { businessConnectionId: options.businessConnectionId || options.business_connection_id }
    );
  }

  /**
   * AI Bot Live Text Draft Streaming (Layer 225: sendMessageTextDraftAction)
   */
  async sendAiTextDraft(chatId, draftRandomId, text, options = {}) {
    const peer = await this.resolvePeer(chatId);
    return this.invoke('messages.setTyping', {
      peer,
      top_msg_id: options.top_msg_id ? Number(options.top_msg_id) : undefined,
      action: {
        _: 'sendMessageTextDraftAction',
        random_id: BigInt(draftRandomId || randomInt64()),
        text: buildTextWithEntities(text, options.parseMode || 'HTML'),
      },
    });
  }

  async sendReaction(chatId, messageId, reactions = [], options = {}) {
    const peer = await this.resolvePeer(chatId);
    const list = (Array.isArray(reactions) ? reactions : [reactions]).map(buildReaction);
    return this.invoke('messages.sendReaction', {
      big: Boolean(options.big),
      add_to_recent: options.add_to_recent !== false,
      peer,
      msg_id: Number(messageId),
      reaction: list,
    });
  }

  async getMessageReactions(chatId, messageIds) {
    const peer = await this.resolvePeer(chatId);
    const ids = (Array.isArray(messageIds) ? messageIds : [messageIds]).map(Number);
    return this.invoke('messages.getMessagesReactions', { peer, id: ids });
  }

  async pinMessage(chatId, messageId, options = {}) {
    const peer = await this.resolvePeer(chatId);
    return this.invoke('messages.updatePinnedMessage', {
      silent: Boolean(options.silent),
      unpin: Boolean(options.unpin),
      pm_oneside: Boolean(options.pm_oneside),
      peer,
      id: Number(messageId),
    });
  }

  async unpinAllMessages(chatId, options = {}) {
    const peer = await this.resolvePeer(chatId);
    return this.invoke('messages.unpinAllMessages', {
      peer,
      top_msg_id: options.top_msg_id ? Number(options.top_msg_id) : undefined,
    });
  }

  async getMessages(chatId, messageIds) {
    const ids = (Array.isArray(messageIds) ? messageIds : [messageIds]).map((id) => ({
      _: 'inputMessageID',
      id: Number(id),
    }));
    if (chatId) {
      const peer = await this.resolvePeer(chatId);
      if (peer._ === 'inputPeerChannel') {
        return this.invoke('channels.getMessages', {
          channel: { _: 'inputChannel', channel_id: peer.channel_id, access_hash: peer.access_hash },
          id: ids,
        });
      }
    }
    return this.invoke('messages.getMessages', { id: ids });
  }

  async getHistory(chatId, options = {}) {
    const peer = await this.resolvePeer(chatId);
    return this.invoke('messages.getHistory', {
      peer,
      offset_id: Number(options.offset_id || 0),
      offset_date: Number(options.offset_date || 0),
      add_offset: Number(options.add_offset || 0),
      limit: Number(options.limit || 20),
      max_id: Number(options.max_id || 0),
      min_id: Number(options.min_id || 0),
      hash: 0n,
    });
  }

  async searchMessages(chatId, q = '', options = {}) {
    const peer = await this.resolvePeer(chatId);
    return this.invoke('messages.search', {
      peer,
      q: String(q || ''),
      filter: options.filter || { _: 'inputMessagesFilterEmpty' },
      min_date: Number(options.min_date || 0),
      max_date: Number(options.max_date || 0),
      offset_id: Number(options.offset_id || 0),
      add_offset: Number(options.add_offset || 0),
      limit: Number(options.limit || 20),
      max_id: Number(options.max_id || 0),
      min_id: Number(options.min_id || 0),
      hash: 0n,
    });
  }

  async translateText(toLang, options = {}) {
    const params = { to_lang: String(toLang) };
    if (options.chatId && options.messageIds) {
      params.peer = await this.resolvePeer(options.chatId);
      params.id = (Array.isArray(options.messageIds) ? options.messageIds : [options.messageIds]).map(Number);
    } else if (options.texts) {
      params.text = (Array.isArray(options.texts) ? options.texts : [options.texts]).map((t) =>
        buildTextWithEntities(t, 'none')
      );
    }
    return this.invoke('messages.translateText', params);
  }

  async getMessageViews(chatId, messageIds, increment = false) {
    const peer = await this.resolvePeer(chatId);
    return this.invoke('messages.getMessagesViews', {
      peer,
      id: (Array.isArray(messageIds) ? messageIds : [messageIds]).map(Number),
      increment: Boolean(increment),
    });
  }

  // =========================================================================
  // 2. ALL MEDIA TYPES (PHOTO, DOCUMENT, VIDEO, AUDIO, VOICE, DICE, POLL,
  //    QUIZ, CHECKLIST/TODO, LOCATION, LIVE LOCATION, VENUE, CONTACT, PAID, ALBUM)
  // =========================================================================

  async sendMedia(chatId, media, options = {}) {
    const peer = await this.resolvePeer(chatId);
    const parsed = options.caption
      ? parseFormattedText(options.caption, options.parseMode || options.parse_mode || 'HTML')
      : { message: '', entities: [] };
    const reply_to = await this._buildReplyTo(options);
    const reply_markup = normalizeReplyMarkup(options.replyMarkup || options.reply_markup);

    return this.invoke(
      'messages.sendMedia',
      {
        silent: Boolean(options.silent),
        noforwards: Boolean(options.noforwards || options.protect_content),
        invert_media: Boolean(options.invert_media),
        allow_paid_floodskip: Boolean(options.allow_paid_floodskip),
        peer,
        reply_to,
        media,
        message: parsed.message,
        random_id: options.random_id ? BigInt(options.random_id) : randomInt64(),
        reply_markup,
        entities: parsed.entities.length > 0 ? parsed.entities : undefined,
        schedule_date: options.schedule_date ? Number(options.schedule_date) : undefined,
        effect: options.effect ? BigInt(options.effect) : undefined,
      },
      { businessConnectionId: options.businessConnectionId || options.business_connection_id }
    );
  }

  async uploadFile(fileInput, options = {}) {
    return uploadFile(this.client, fileInput, options);
  }

  async downloadFile(mediaOrLocation, options = {}) {
    return downloadFile(this.client, mediaOrLocation, options);
  }

  async sendPhoto(chatId, fileOrUrl, options = {}) {
    let media;
    if (typeof fileOrUrl === 'string' && /^https?:\/\//i.test(fileOrUrl)) {
      media = {
        _: 'inputMediaPhotoExternal',
        spoiler: Boolean(options.spoiler),
        url: fileOrUrl,
        ttl_seconds: options.ttl_seconds ? Number(options.ttl_seconds) : undefined,
      };
    } else if (fileOrUrl && typeof fileOrUrl === 'object' && fileOrUrl._) {
      media = fileOrUrl;
    } else {
      const uploaded = await this.uploadFile(fileOrUrl, {
        fileName: options.fileName || 'photo.jpg',
        onProgress: options.onProgress,
      });
      media = {
        _: 'inputMediaUploadedPhoto',
        spoiler: Boolean(options.spoiler),
        file: uploaded,
        ttl_seconds: options.ttl_seconds ? Number(options.ttl_seconds) : undefined,
      };
    }
    return this.sendMedia(chatId, media, options);
  }

  async sendDocument(chatId, fileOrUrl, options = {}) {
    const fileName = options.fileName || (typeof fileOrUrl === 'string' ? path.basename(fileOrUrl) : 'document.bin');
    const mimeType = options.mimeType || guessMimeType(fileName);
    let media;

    if (typeof fileOrUrl === 'string' && /^https?:\/\//i.test(fileOrUrl)) {
      media = {
        _: 'inputMediaDocumentExternal',
        spoiler: Boolean(options.spoiler),
        url: fileOrUrl,
        ttl_seconds: options.ttl_seconds ? Number(options.ttl_seconds) : undefined,
      };
    } else if (fileOrUrl && typeof fileOrUrl === 'object' && fileOrUrl._) {
      media = fileOrUrl;
    } else {
      const uploaded = await this.uploadFile(fileOrUrl, {
        fileName,
        onProgress: options.onProgress,
      });
      const attributes = options.attributes || [{ _: 'documentAttributeFilename', file_name: fileName }];
      media = {
        _: 'inputMediaUploadedDocument',
        nosound_video: Boolean(options.nosound_video),
        force_file: Boolean(options.force_file),
        spoiler: Boolean(options.spoiler),
        file: uploaded,
        mime_type: mimeType,
        attributes,
        ttl_seconds: options.ttl_seconds ? Number(options.ttl_seconds) : undefined,
      };
    }
    return this.sendMedia(chatId, media, options);
  }

  async sendVideo(chatId, fileInput, options = {}) {
    const fileName = options.fileName || 'video.mp4';
    const attributes = [
      { _: 'documentAttributeFilename', file_name: fileName },
      {
        _: 'documentAttributeVideo',
        round_message: Boolean(options.round_message),
        supports_streaming: options.supports_streaming !== false,
        nosound: Boolean(options.nosound),
        duration: Number(options.duration || 0),
        w: Number(options.width || 1280),
        h: Number(options.height || 720),
      },
    ];
    return this.sendDocument(chatId, fileInput, {
      ...options,
      fileName,
      mimeType: options.mimeType || 'video/mp4',
      attributes,
    });
  }

  async sendAudio(chatId, fileInput, options = {}) {
    const fileName = options.fileName || 'audio.mp3';
    const attributes = [
      { _: 'documentAttributeFilename', file_name: fileName },
      {
        _: 'documentAttributeAudio',
        voice: Boolean(options.voice),
        duration: Number(options.duration || 0),
        title: options.title || undefined,
        performer: options.performer || undefined,
      },
    ];
    return this.sendDocument(chatId, fileInput, {
      ...options,
      fileName,
      mimeType: options.mimeType || (options.voice ? 'audio/ogg' : 'audio/mpeg'),
      attributes,
    });
  }

  async sendVoice(chatId, fileInput, options = {}) {
    return this.sendAudio(chatId, fileInput, { ...options, voice: true, fileName: options.fileName || 'voice.ogg' });
  }

  async sendVideoNote(chatId, fileInput, options = {}) {
    return this.sendVideo(chatId, fileInput, { ...options, round_message: true, fileName: options.fileName || 'video_note.mp4' });
  }

  async sendAnimation(chatId, fileInput, options = {}) {
    const fileName = options.fileName || 'animation.mp4';
    const attributes = [
      { _: 'documentAttributeFilename', file_name: fileName },
      { _: 'documentAttributeAnimated' },
      {
        _: 'documentAttributeVideo',
        supports_streaming: true,
        nosound: true,
        duration: Number(options.duration || 0),
        w: Number(options.width || 480),
        h: Number(options.height || 480),
      },
    ];
    return this.sendDocument(chatId, fileInput, { ...options, fileName, mimeType: options.mimeType || 'video/mp4', attributes });
  }

  async sendDice(chatId, emoticon = '🎲', options = {}) {
    return this.sendMedia(chatId, { _: 'inputMediaDice', emoticon: String(emoticon || '🎲') }, options);
  }

  async sendLocation(chatId, lat, long, options = {}) {
    const geo_point = {
      _: 'inputGeoPoint',
      lat: Number(lat),
      long: Number(long),
      accuracy_radius: options.accuracy_radius ? Number(options.accuracy_radius) : undefined,
    };
    const media = options.period
      ? {
          _: 'inputMediaGeoLive',
          stopped: Boolean(options.stopped),
          geo_point,
          heading: options.heading ? Number(options.heading) : undefined,
          period: Number(options.period),
          proximity_notification_radius: options.proximity_notification_radius
            ? Number(options.proximity_notification_radius)
            : undefined,
        }
      : { _: 'inputMediaGeoPoint', geo_point };
    return this.sendMedia(chatId, media, options);
  }

  async sendVenue(chatId, { lat, long, title, address, provider = '', venue_id = '', venue_type = '' }, options = {}) {
    return this.sendMedia(
      chatId,
      {
        _: 'inputMediaVenue',
        geo_point: { _: 'inputGeoPoint', lat: Number(lat), long: Number(long) },
        title: String(title || ''),
        address: String(address || ''),
        provider: String(provider),
        venue_id: String(venue_id),
        venue_type: String(venue_type),
      },
      options
    );
  }

  async sendContact(chatId, { phone_number, first_name, last_name = '', vcard = '' }, options = {}) {
    return this.sendMedia(
      chatId,
      {
        _: 'inputMediaContact',
        phone_number: String(phone_number || ''),
        first_name: String(first_name || ''),
        last_name: String(last_name || ''),
        vcard: String(vcard || ''),
      },
      options
    );
  }

  /**
   * Poll & Quiz (Layer 225 with TextWithEntities + Quiz solution + shuffle/open answers)
   */
  async sendPoll(chatId, { question, answers = [], quiz = false, multiple_choice = false, public_voters = false, correct_answers = null, solution = null, close_period = null, close_date = null, shuffle_answers = false }, options = {}) {
    const pollAnswers = answers.map((ans, idx) => ({
      _: 'pollAnswer',
      text: buildTextWithEntities(typeof ans === 'string' ? ans : ans.text, options.parseMode || 'HTML'),
      option: Buffer.from(String(idx), 'utf8'),
    }));

    const media = {
      _: 'inputMediaPoll',
      poll: {
        _: 'poll',
        id: randomInt64(),
        closed: false,
        public_voters: Boolean(public_voters),
        multiple_choice: Boolean(multiple_choice),
        quiz: Boolean(quiz),
        shuffle_answers: Boolean(shuffle_answers),
        question: buildTextWithEntities(question, options.parseMode || 'HTML'),
        answers: pollAnswers,
        close_period: close_period ? Number(close_period) : undefined,
        close_date: close_date ? Number(close_date) : undefined,
        hash: 0n,
      },
      correct_answers: Array.isArray(correct_answers) ? correct_answers.map(Number) : undefined,
      solution: solution ? String(solution) : undefined,
      solution_entities: solution ? [] : undefined,
    };

    return this.sendMedia(chatId, media, options);
  }

  async getPollResults(chatId, messageId) {
    const peer = await this.resolvePeer(chatId);
    return this.invoke('messages.getPollResults', { peer, msg_id: Number(messageId) });
  }

  async getPollVotes(chatId, messageId, options = {}) {
    const peer = await this.resolvePeer(chatId);
    return this.invoke('messages.getPollVotes', {
      peer,
      id: Number(messageId),
      option: options.option ? Buffer.from(String(options.option)) : undefined,
      offset: options.offset || undefined,
      limit: Number(options.limit || 50),
    });
  }

  /**
   * Collaborative Checklist / Todo List (Layer 225: inputMediaTodo)
   */
  async sendChecklist(chatId, { title, items = [], others_can_append = false, others_can_complete = true }, options = {}) {
    const list = items.map((item, idx) => ({
      _: 'todoItem',
      id: idx + 1,
      title: buildTextWithEntities(typeof item === 'string' ? item : item.title, options.parseMode || 'HTML'),
    }));
    return this.sendMedia(
      chatId,
      {
        _: 'inputMediaTodo',
        todo: {
          _: 'todoList',
          others_can_append: Boolean(others_can_append),
          others_can_complete: Boolean(others_can_complete),
          title: buildTextWithEntities(title, options.parseMode || 'HTML'),
          list,
        },
      },
      options
    );
  }

  async toggleChecklistItem(chatId, messageId, completedIds = [], incompletedIds = []) {
    const peer = await this.resolvePeer(chatId);
    return this.invoke('messages.toggleTodoCompleted', {
      peer,
      msg_id: Number(messageId),
      completed: completedIds.map(Number),
      incompleted: incompletedIds.map(Number),
    });
  }

  async sendMediaGroup(chatId, items = [], options = {}) {
    const peer = await this.resolvePeer(chatId);
    const reply_to = await this._buildReplyTo(options);
    const multi_media = items.map((item) => {
      const parsed = item.caption ? parseFormattedText(item.caption, options.parseMode || 'HTML') : { message: '', entities: [] };
      return {
        _: 'inputSingleMedia',
        media: item.media,
        random_id: randomInt64(),
        message: parsed.message,
        entities: parsed.entities.length ? parsed.entities : undefined,
      };
    });
    return this.invoke('messages.sendMultiMedia', {
      silent: Boolean(options.silent),
      noforwards: Boolean(options.noforwards),
      peer,
      reply_to,
      multi_media,
    });
  }

  // =========================================================================
  // 3. CALLBACKS, INLINE QUERIES, WEB APPS, GAMES, PREPARED INLINE MESSAGES
  // =========================================================================

  async answerCallbackQuery(queryId, options = {}) {
    return this.invoke('messages.setBotCallbackAnswer', {
      alert: Boolean(options.alert || options.show_alert),
      query_id: BigInt(queryId),
      message: options.message ?? options.text ?? undefined,
      url: options.url || undefined,
      cache_time: Number(options.cache_time || 0),
    });
  }

  async answerInlineQuery(queryId, results = [], options = {}) {
    return this.invoke('messages.setInlineBotResults', {
      gallery: Boolean(options.gallery),
      private: Boolean(options.is_personal || options.private),
      query_id: BigInt(queryId),
      results,
      cache_time: Number(options.cache_time ?? 300),
      next_offset: options.next_offset || undefined,
      switch_pm: options.switch_pm || undefined,
      switch_webview: options.switch_webview || undefined,
    });
  }

  async savePreparedInlineMessage(userId, result, peerTypes = []) {
    const user_id = await this.resolveInputUser(userId);
    return this.invoke('messages.savePreparedInlineMessage', {
      user_id,
      result,
      peer_types: peerTypes.length ? peerTypes : undefined,
    });
  }

  async sendGame(chatId, gameShortName, options = {}) {
    return this.sendMedia(
      chatId,
      {
        _: 'inputMediaGame',
        id: {
          _: 'inputGameShortName',
          bot_id: { _: 'inputUserSelf' },
          short_name: String(gameShortName),
        },
      },
      options
    );
  }

  async setGameScore(chatId, messageId, userId, score, options = {}) {
    const peer = await this.resolvePeer(chatId);
    const user_id = await this.resolveInputUser(userId);
    return this.invoke('messages.setGameScore', {
      edit_message: options.edit_message !== false,
      force: Boolean(options.force),
      peer,
      id: Number(messageId),
      user_id,
      score: Number(score),
    });
  }

  async getGameHighScores(chatId, messageId, userId) {
    const peer = await this.resolvePeer(chatId);
    const user_id = await this.resolveInputUser(userId);
    return this.invoke('messages.getGameHighScores', { peer, id: Number(messageId), user_id });
  }

  async answerWebAppQuery(webAppQueryId, result) {
    return this.invoke('messages.sendWebViewResultMessage', {
      bot_query_id: String(webAppQueryId),
      result,
    });
  }

  // =========================================================================
  // 4. BOT COMMANDS, MENU BUTTON, PROFILE INFO, RIGHTS, MANAGED BOTS, VERIFICATION
  // =========================================================================

  async getMe() {
    const users = await this.invoke('users.getUsers', { id: [{ _: 'inputUserSelf' }] });
    return Array.isArray(users) ? users[0] : users;
  }

  async _resolveScope(scope) {
    if (!scope || scope === 'default') return { _: 'botCommandScopeDefault' };
    if (typeof scope === 'object' && scope._) return scope;
    const type = typeof scope === 'string' ? scope : scope.type;
    if (type === 'users' || type === 'all_private_chats') return { _: 'botCommandScopeUsers' };
    if (type === 'chats' || type === 'all_group_chats') return { _: 'botCommandScopeChats' };
    if (type === 'chat_admins' || type === 'all_chat_administrators') return { _: 'botCommandScopeChatAdmins' };
    if (type === 'peer' || type === 'chat') {
      return { _: 'botCommandScopePeer', peer: await this.resolvePeer(scope.peer || scope.chat_id) };
    }
    if (type === 'peer_admins' || type === 'chat_administrators') {
      return { _: 'botCommandScopePeerAdmins', peer: await this.resolvePeer(scope.peer || scope.chat_id) };
    }
    if (type === 'peer_user' || type === 'chat_member') {
      return {
        _: 'botCommandScopePeerUser',
        peer: await this.resolvePeer(scope.peer || scope.chat_id),
        user_id: await this.resolveInputUser(scope.user_id),
      };
    }
    return { _: 'botCommandScopeDefault' };
  }

  async setBotCommands(commands = [], options = {}) {
    const scope = await this._resolveScope(options.scope);
    return this.invoke('bots.setBotCommands', {
      scope,
      lang_code: String(options.lang_code || ''),
      commands: commands.map((c) => ({
        _: 'botCommand',
        command: String(c.command || '').replace(/^\//, ''),
        description: String(c.description || ''),
      })),
    });
  }

  async getBotCommands(options = {}) {
    const scope = await this._resolveScope(options.scope);
    return this.invoke('bots.getBotCommands', {
      scope,
      lang_code: String(options.lang_code || ''),
    });
  }

  async resetBotCommands(options = {}) {
    const scope = await this._resolveScope(options.scope);
    return this.invoke('bots.resetBotCommands', {
      scope,
      lang_code: String(options.lang_code || ''),
    });
  }

  async setBotMenuButton(button, userId = null) {
    const user_id = userId ? await this.resolveInputUser(userId) : { _: 'inputUserEmpty' };
    let menuBtn;
    if (!button || button.type === 'default') menuBtn = { _: 'botMenuButtonDefault' };
    else if (button.type === 'commands') menuBtn = { _: 'botMenuButtonCommands' };
    else if (button._) menuBtn = button;
    else menuBtn = { _: 'botMenuButton', text: String(button.text || 'Open'), url: String(button.url || '') };

    return this.invoke('bots.setBotMenuButton', { user_id, button: menuBtn });
  }

  async getBotMenuButton(userId = null) {
    const user_id = userId ? await this.resolveInputUser(userId) : { _: 'inputUserEmpty' };
    return this.invoke('bots.getBotMenuButton', { user_id });
  }

  async setBotInfo({ name, about, description, lang_code = '', bot = null } = {}) {
    return this.invoke('bots.setBotInfo', {
      bot: bot ? await this.resolveInputUser(bot) : undefined,
      lang_code: String(lang_code),
      name: name !== undefined && name !== '' ? String(name) : undefined,
      about: about !== undefined ? String(about) : undefined,
      description: description !== undefined ? String(description) : undefined,
    });
  }

  async getBotInfo({ lang_code = '', bot = null } = {}) {
    return this.invoke('bots.getBotInfo', {
      bot: bot ? await this.resolveInputUser(bot) : undefined,
      lang_code: String(lang_code),
    });
  }

  async setDefaultAdminRights(rights = {}, { forChannels = false } = {}) {
    const method = forChannels ? 'bots.setBotBroadcastDefaultAdminRights' : 'bots.setBotGroupDefaultAdminRights';
    return this.invoke(method, { admin_rights: buildChatAdminRights(rights) });
  }

  async setCustomVerification(peerId, { enabled = true, custom_description = '', bot = null } = {}) {
    const peer = await this.resolvePeer(peerId);
    return this.invoke('bots.setCustomVerification', {
      enabled: Boolean(enabled),
      bot: bot ? await this.resolveInputUser(bot) : undefined,
      peer,
      custom_description: custom_description || undefined,
    });
  }

  async createManagedBot({ name, username, managerBot }) {
    return this.invoke('bots.createBot', {
      name: String(name),
      username: String(username),
      manager_bot: await this.resolveInputUser(managerBot),
    });
  }

  async exportManagedBotToken(botUserId) {
    return this.invoke('bots.exportBotToken', { bot: await this.resolveInputUser(botUserId) });
  }

  async updateStarRefProgram({ commission_permille, duration_months = null, bot = null }) {
    return this.invoke('bots.updateStarRefProgram', {
      bot: bot ? await this.resolveInputUser(bot) : { _: 'inputUserSelf' },
      commission_permille: Number(commission_permille || 0),
      duration_months: duration_months ? Number(duration_months) : undefined,
    });
  }

  // =========================================================================
  // 5. PAYMENTS, INVOICES, TELEGRAM STARS (XTR), SUBSCRIPTIONS
  // =========================================================================

  async sendInvoice(chatId, { title, description, payload, currency = 'XTR', prices = [], provider = '', provider_data = '{}', start_param = '', test = false, photo = null }, options = {}) {
    const media = {
      _: 'inputMediaInvoice',
      title: String(title || ''),
      description: String(description || ''),
      photo: photo || undefined,
      invoice: {
        _: 'invoice',
        test: Boolean(test),
        currency: String(currency),
        prices: prices.map((p) => ({ _: 'labeledPrice', label: String(p.label), amount: BigInt(p.amount) })),
      },
      payload: Buffer.isBuffer(payload) ? payload : Buffer.from(String(payload || 'payload'), 'utf8'),
      provider: String(provider || ''),
      provider_data: { _: 'dataJSON', data: typeof provider_data === 'string' ? provider_data : JSON.stringify(provider_data) },
      start_param: start_param || undefined,
    };
    return this.sendMedia(chatId, media, options);
  }

  async exportInvoiceLink({ title, description, payload, currency = 'XTR', prices = [], provider = '', provider_data = '{}' }) {
    return this.invoke('payments.exportInvoice', {
      invoice_media: {
        _: 'inputMediaInvoice',
        title: String(title),
        description: String(description),
        invoice: {
          _: 'invoice',
          currency: String(currency),
          prices: prices.map((p) => ({ _: 'labeledPrice', label: String(p.label), amount: BigInt(p.amount) })),
        },
        payload: Buffer.isBuffer(payload) ? payload : Buffer.from(String(payload || 'payload'), 'utf8'),
        provider: String(provider || ''),
        provider_data: { _: 'dataJSON', data: typeof provider_data === 'string' ? provider_data : JSON.stringify(provider_data) },
      },
    });
  }

  async answerShippingQuery(queryId, { ok = true, shipping_options = [], error = null } = {}) {
    return this.invoke('messages.setBotShippingResults', {
      query_id: BigInt(queryId),
      error: ok ? undefined : String(error || 'Shipping unavailable'),
      shipping_options: ok ? shipping_options : undefined,
    });
  }

  async answerPreCheckoutQuery(queryId, { ok = true, error = null } = {}) {
    return this.invoke('messages.setBotPrecheckoutResults', {
      success: Boolean(ok),
      query_id: BigInt(queryId),
      error: ok ? undefined : String(error || 'Checkout declined'),
    });
  }

  async getStarsStatus(peerId = 'me') {
    const peer = await this.resolvePeer(peerId);
    return this.invoke('payments.getStarsStatus', { peer });
  }

  async getStarsTransactions(peerId = 'me', options = {}) {
    const peer = await this.resolvePeer(peerId);
    return this.invoke('payments.getStarsTransactions', {
      inbound: Boolean(options.inbound),
      outbound: Boolean(options.outbound),
      ascending: Boolean(options.ascending),
      peer,
      offset: String(options.offset || ''),
      limit: Number(options.limit || 25),
    });
  }

  async refundStarsCharge(userId, chargeId) {
    const user_id = await this.resolveInputUser(userId);
    return this.invoke('payments.refundStarsCharge', { user_id, charge_id: String(chargeId) });
  }

  async getStarGifts() {
    return this.invoke('payments.getStarGifts', { hash: 0 });
  }

  async botCancelStarsSubscription(userId, chargeId, restore = false) {
    const user_id = await this.resolveInputUser(userId);
    return this.invoke('payments.botCancelStarsSubscription', {
      restore: Boolean(restore),
      user_id,
      charge_id: String(chargeId),
    });
  }

  // =========================================================================
  // 6. GROUPS, SUPERGROUPS, CHANNELS, ADMIN RIGHTS, INVITES, FORUMS & TOPICS
  // =========================================================================

  async getFullChat(chatId) {
    const peer = await this.resolvePeer(chatId);
    if (peer._ === 'inputPeerChannel') {
      return this.invoke('channels.getFullChannel', {
        channel: { _: 'inputChannel', channel_id: peer.channel_id, access_hash: peer.access_hash },
      });
    }
    if (peer._ === 'inputPeerChat') {
      return this.invoke('messages.getFullChat', { chat_id: peer.chat_id });
    }
    return this.invoke('users.getFullUser', {
      id: { _: 'inputUser', user_id: peer.user_id, access_hash: peer.access_hash },
    });
  }

  async getParticipants(channelId, options = {}) {
    const channel = await this.resolveInputChannel(channelId);
    return this.invoke('channels.getParticipants', {
      channel,
      filter: options.filter || { _: 'channelParticipantsRecent' },
      offset: Number(options.offset || 0),
      limit: Number(options.limit || 50),
      hash: 0n,
    });
  }

  async banMember(channelId, participantId, { until_date = 0, rights = null } = {}) {
    const channel = await this.resolveInputChannel(channelId);
    const participant = await this.resolvePeer(participantId);
    const banned_rights = buildChatBannedRights(
      rights || { view_messages: true, send_messages: true, send_media: true },
      until_date
    );
    return this.invoke('channels.editBanned', { channel, participant, banned_rights });
  }

  async unbanMember(channelId, participantId) {
    const channel = await this.resolveInputChannel(channelId);
    const participant = await this.resolvePeer(participantId);
    return this.invoke('channels.editBanned', {
      channel,
      participant,
      banned_rights: buildChatBannedRights({}, 0),
    });
  }

  async promoteAdmin(channelId, userId, rights = {}, rank = '') {
    const channel = await this.resolveInputChannel(channelId);
    const user_id = await this.resolveInputUser(userId);
    return this.invoke('channels.editAdmin', {
      channel,
      user_id,
      admin_rights: buildChatAdminRights(rights),
      rank: String(rank || ''),
    });
  }

  async exportInviteLink(chatId, options = {}) {
    const peer = await this.resolvePeer(chatId);
    return this.invoke('messages.exportChatInvite', {
      legacy_revoke_permanent: Boolean(options.legacy_revoke_permanent),
      request_needed: Boolean(options.request_needed),
      peer,
      expire_date: options.expire_date ? Number(options.expire_date) : undefined,
      usage_limit: options.usage_limit ? Number(options.usage_limit) : undefined,
      title: options.title || undefined,
    });
  }

  async handleJoinRequest(chatId, userId, approved = true) {
    const peer = await this.resolvePeer(chatId);
    const user_id = await this.resolveInputUser(userId);
    return this.invoke('messages.hideChatJoinRequest', {
      approved: Boolean(approved),
      peer,
      user_id,
    });
  }

  async createForumTopic(chatId, { title, icon_color = null, icon_emoji_id = null } = {}) {
    const peer = await this.resolvePeer(chatId);
    return this.invoke('messages.createForumTopic', {
      peer,
      title: String(title || 'New Topic'),
      icon_color: icon_color !== null ? Number(icon_color) : undefined,
      icon_emoji_id: icon_emoji_id ? BigInt(icon_emoji_id) : undefined,
      random_id: randomInt64(),
    });
  }

  async editForumTopic(chatId, topicId, { title = null, icon_emoji_id = null, closed = null, hidden = null } = {}) {
    const peer = await this.resolvePeer(chatId);
    return this.invoke('messages.editForumTopic', {
      peer,
      topic_id: Number(topicId),
      title: title !== null ? String(title) : undefined,
      icon_emoji_id: icon_emoji_id !== null ? BigInt(icon_emoji_id) : undefined,
      closed: closed !== null ? Boolean(closed) : undefined,
      hidden: hidden !== null ? Boolean(hidden) : undefined,
    });
  }

  async getForumTopics(chatId, options = {}) {
    const peer = await this.resolvePeer(chatId);
    return this.invoke('messages.getForumTopics', {
      peer,
      q: options.q || undefined,
      offset_date: Number(options.offset_date || 0),
      offset_id: Number(options.offset_id || 0),
      offset_topic: Number(options.offset_topic || 0),
      limit: Number(options.limit || 25),
    });
  }

  async getAdminLog(channelId, options = {}) {
    const channel = await this.resolveInputChannel(channelId);
    return this.invoke('channels.getAdminLog', {
      channel,
      q: String(options.q || ''),
      max_id: BigInt(options.max_id || 0),
      min_id: BigInt(options.min_id || 0),
      limit: Number(options.limit || 30),
    });
  }

  // =========================================================================
  // 7. STICKERS, BUSINESS BOTS, STORIES & PASSPORT
  // =========================================================================

  async getStickerSet(shortName) {
    return this.invoke('messages.getStickerSet', {
      stickerset: { _: 'inputStickerSetShortName', short_name: String(shortName) },
      hash: 0,
    });
  }

  async getCustomEmojiDocuments(documentIds = []) {
    return this.invoke('messages.getCustomEmojiDocuments', {
      document_id: documentIds.map((id) => BigInt(id)),
    });
  }

  async getBusinessConnection(connectionId) {
    return this.invoke('account.getBotBusinessConnection', { connection_id: String(connectionId) });
  }

  async sendStory(peerId, media, options = {}) {
    const peer = await this.resolvePeer(peerId);
    const parsed = options.caption ? parseFormattedText(options.caption, options.parseMode || 'HTML') : { message: '', entities: [] };
    return this.invoke(
      'stories.sendStory',
      {
        pinned: Boolean(options.pinned),
        noforwards: Boolean(options.noforwards),
        peer,
        media,
        caption: parsed.message || undefined,
        entities: parsed.entities.length ? parsed.entities : undefined,
        privacy_rules: options.privacy_rules || [{ _: 'inputPrivacyValueAllowAll' }],
        random_id: randomInt64(),
        period: options.period ? Number(options.period) : undefined,
      },
      { businessConnectionId: options.businessConnectionId || options.business_connection_id }
    );
  }

  async setPassportDataErrors(userId, errors = []) {
    const id = await this.resolveInputUser(userId);
    return this.invoke('users.setSecureValueErrors', { id, errors });
  }

  // =========================================================================
  // 8. COMPLETE EXTENDED COVERAGE (SCHEDULED, DRAFTS, TRANSCRIBE, PAID MEDIA,
  //    WEBPAGE, STICKERS CRUD, STORIES CRUD, BOOSTS, STATS, FORUM & CHANNEL OPS)
  // =========================================================================

  async getScheduledMessages(chatId) {
    const peer = await this.resolvePeer(chatId);
    return this.invoke('messages.getScheduledHistory', { peer, hash: 0n });
  }

  async sendScheduledMessages(chatId, messageIds) {
    const peer = await this.resolvePeer(chatId);
    return this.invoke('messages.sendScheduledMessages', {
      peer,
      id: (Array.isArray(messageIds) ? messageIds : [messageIds]).map(Number),
    });
  }

  async deleteScheduledMessages(chatId, messageIds) {
    const peer = await this.resolvePeer(chatId);
    return this.invoke('messages.deleteScheduledMessages', {
      peer,
      id: (Array.isArray(messageIds) ? messageIds : [messageIds]).map(Number),
    });
  }

  async transcribeAudio(chatId, messageId) {
    const peer = await this.resolvePeer(chatId);
    return this.invoke('messages.transcribeAudio', { peer, msg_id: Number(messageId) });
  }

  async saveDraft(chatId, text, options = {}) {
    const peer = await this.resolvePeer(chatId);
    const parsed = parseFormattedText(text, options.parseMode || 'HTML');
    return this.invoke('messages.saveDraft', {
      no_webpage: Boolean(options.no_webpage),
      invert_media: Boolean(options.invert_media),
      peer,
      message: parsed.message,
      entities: parsed.entities.length ? parsed.entities : undefined,
      effect: options.effect ? BigInt(options.effect) : undefined,
    });
  }

  async sendSticker(chatId, fileOrDoc, options = {}) {
    if (fileOrDoc && typeof fileOrDoc === 'object' && fileOrDoc._ === 'inputDocument') {
      return this.sendMedia(chatId, { _: 'inputMediaDocument', id: fileOrDoc }, options);
    }
    return this.sendDocument(chatId, fileOrDoc, {
      ...options,
      fileName: options.fileName || 'sticker.webp',
      mimeType: options.mimeType || 'image/webp',
      attributes: [
        { _: 'documentAttributeFilename', file_name: options.fileName || 'sticker.webp' },
        {
          _: 'documentAttributeSticker',
          alt: options.emoji || '🙂',
          stickerset: { _: 'inputStickerSetEmpty' },
        },
      ],
    });
  }

  async sendPaidMedia(chatId, starsAmount, extendedMedia = [], options = {}) {
    return this.sendMedia(
      chatId,
      {
        _: 'inputMediaPaidMedia',
        stars_amount: BigInt(starsAmount),
        extended_media: extendedMedia,
        payload: options.payload || undefined,
      },
      options
    );
  }

  async sendWebPage(chatId, url, text = '', options = {}) {
    return this.sendMedia(
      chatId,
      {
        _: 'inputMediaWebPage',
        force_large_media: Boolean(options.force_large_media),
        force_small_media: Boolean(options.force_small_media),
        optional: Boolean(options.optional),
        url: String(url),
      },
      { ...options, caption: text }
    );
  }

  async stopLiveLocation(chatId, messageId, lat = 0, long = 0, options = {}) {
    return this.editMessage(chatId, messageId, undefined, {
      ...options,
      media: {
        _: 'inputMediaGeoLive',
        stopped: true,
        geo_point: { _: 'inputGeoPoint', lat: Number(lat), long: Number(long) },
      },
    });
  }

  async appendChecklist(chatId, messageId, items = [], options = {}) {
    const peer = await this.resolvePeer(chatId);
    const list = items.map((item, idx) => ({
      _: 'todoItem',
      id: Number(item.id || idx + 100),
      title: buildTextWithEntities(typeof item === 'string' ? item : item.title, options.parseMode || 'HTML'),
    }));
    return this.invoke('messages.appendTodoList', { peer, msg_id: Number(messageId), list });
  }

  async setProfilePhoto(fileInput, options = {}) {
    const uploaded = await this.uploadFile(fileInput, { fileName: options.fileName || 'avatar.jpg' });
    return this.invoke('photos.uploadProfilePhoto', {
      fallback: Boolean(options.fallback),
      bot: options.bot ? await this.resolveInputUser(options.bot) : undefined,
      file: options.isVideo ? undefined : uploaded,
      video: options.isVideo ? uploaded : undefined,
      video_start_ts: options.video_start_ts ? Number(options.video_start_ts) : undefined,
    });
  }

  async deleteProfilePhotos(inputPhotos = []) {
    return this.invoke('photos.deletePhotos', { id: inputPhotos });
  }

  async getPreparedInlineMessage(botUserId, id) {
    return this.invoke('messages.getPreparedInlineMessage', {
      bot: await this.resolveInputUser(botUserId),
      id: String(id),
    });
  }

  async requestWebView(chatId, botUserId, options = {}) {
    const peer = await this.resolvePeer(chatId);
    const bot = await this.resolveInputUser(botUserId);
    return this.invoke('messages.requestWebView', {
      from_bot_menu: Boolean(options.from_bot_menu),
      silent: Boolean(options.silent),
      compact: Boolean(options.compact),
      fullscreen: Boolean(options.fullscreen),
      peer,
      bot,
      url: options.url || undefined,
      start_param: options.start_param || undefined,
      platform: String(options.platform || 'web'),
    });
  }

  async getAttachMenuBots() {
    return this.invoke('messages.getAttachMenuBots', { hash: 0n });
  }

  async getAdminedBots() {
    return this.invoke('bots.getAdminedBots');
  }

  async canSendMessage(botUserId) {
    return this.invoke('bots.canSendMessage', { bot: await this.resolveInputUser(botUserId) });
  }

  async allowSendMessage(botUserId) {
    return this.invoke('bots.allowSendMessage', { bot: await this.resolveInputUser(botUserId) });
  }

  async updateUserEmojiStatus(userId, emojiStatus) {
    return this.invoke('bots.updateUserEmojiStatus', {
      user_id: await this.resolveInputUser(userId),
      emoji_status: emojiStatus || { _: 'emojiStatusEmpty' },
    });
  }

  async getBotRecommendations(botUserId) {
    return this.invoke('bots.getBotRecommendations', { bot: await this.resolveInputUser(botUserId) });
  }

  async getStarsRevenueStats(peerId = 'me', options = {}) {
    const peer = await this.resolvePeer(peerId);
    return this.invoke('payments.getStarsRevenueStats', {
      dark: Boolean(options.dark),
      ton: Boolean(options.ton),
      peer,
    });
  }

  async getStarsSubscriptions(peerId = 'me', options = {}) {
    const peer = await this.resolvePeer(peerId);
    return this.invoke('payments.getStarsSubscriptions', {
      missing_balance: Boolean(options.missing_balance),
      peer,
      offset: String(options.offset || ''),
    });
  }

  async getChat(channelId) {
    const channel = await this.resolveInputChannel(channelId);
    return this.invoke('channels.getChannels', { id: [channel] });
  }

  async getParticipant(channelId, participantId) {
    const channel = await this.resolveInputChannel(channelId);
    const participant = await this.resolvePeer(participantId);
    return this.invoke('channels.getParticipant', { channel, participant });
  }

  async restrictMember(channelId, participantId, rights = {}, untilDate = 0) {
    return this.banMember(channelId, participantId, { rights, until_date: untilDate });
  }

  async setChatDefaultRights(chatId, rights = {}, untilDate = 0) {
    const peer = await this.resolvePeer(chatId);
    return this.invoke('messages.editChatDefaultBannedRights', {
      peer,
      banned_rights: buildChatBannedRights(rights, untilDate),
    });
  }

  async setChatTitle(channelId, title) {
    const channel = await this.resolveInputChannel(channelId);
    return this.invoke('channels.editTitle', { channel, title: String(title) });
  }

  async setChatPhoto(channelId, fileInput) {
    const channel = await this.resolveInputChannel(channelId);
    const uploaded = await this.uploadFile(fileInput, { fileName: 'chat-photo.jpg' });
    return this.invoke('channels.editPhoto', {
      channel,
      photo: { _: 'inputChatUploadedPhoto', file: uploaded },
    });
  }

  async setChatDescription(chatId, about) {
    const peer = await this.resolvePeer(chatId);
    return this.invoke('messages.editChatAbout', { peer, about: String(about || '') });
  }

  async setSlowMode(channelId, seconds = 0) {
    const channel = await this.resolveInputChannel(channelId);
    return this.invoke('channels.toggleSlowMode', { channel, seconds: Number(seconds || 0) });
  }

  async toggleAntiSpam(channelId, enabled = true) {
    const channel = await this.resolveInputChannel(channelId);
    return this.invoke('channels.toggleAntiSpam', { channel, enabled: Boolean(enabled) });
  }

  async leaveChat(channelId) {
    const channel = await this.resolveInputChannel(channelId);
    return this.invoke('channels.leaveChannel', { channel });
  }

  async editInviteLink(chatId, link, options = {}) {
    const peer = await this.resolvePeer(chatId);
    return this.invoke('messages.editExportedChatInvite', {
      revoked: Boolean(options.revoked),
      peer,
      link: String(link),
      expire_date: options.expire_date ? Number(options.expire_date) : undefined,
      usage_limit: options.usage_limit ? Number(options.usage_limit) : undefined,
      request_needed: options.request_needed !== undefined ? Boolean(options.request_needed) : undefined,
      title: options.title || undefined,
    });
  }

  async revokeInviteLink(chatId, link) {
    return this.editInviteLink(chatId, link, { revoked: true });
  }

  async getInviteLinks(chatId, options = {}) {
    const peer = await this.resolvePeer(chatId);
    const admin_id = options.adminId ? await this.resolveInputUser(options.adminId) : { _: 'inputUserSelf' };
    return this.invoke('messages.getExportedChatInvites', {
      revoked: Boolean(options.revoked),
      peer,
      admin_id,
      limit: Number(options.limit || 25),
    });
  }

  async hideAllJoinRequests(chatId, approved = true, link = null) {
    const peer = await this.resolvePeer(chatId);
    return this.invoke('messages.hideAllChatJoinRequests', {
      approved: Boolean(approved),
      peer,
      link: link || undefined,
    });
  }

  async getChannelStats(channelId, dark = false) {
    const channel = await this.resolveInputChannel(channelId);
    return this.invoke('stats.getBroadcastStats', { dark: Boolean(dark), channel });
  }

  async getBoostsStatus(chatId) {
    const peer = await this.resolvePeer(chatId);
    return this.invoke('premium.getBoostsStatus', { peer });
  }

  async getBoostsList(chatId, options = {}) {
    const peer = await this.resolvePeer(chatId);
    return this.invoke('premium.getBoostsList', {
      gifts: Boolean(options.gifts),
      peer,
      offset: String(options.offset || ''),
      limit: Number(options.limit || 25),
    });
  }

  async pinForumTopic(chatId, topicId, pinned = true) {
    const peer = await this.resolvePeer(chatId);
    return this.invoke('messages.updatePinnedForumTopic', {
      peer,
      topic_id: Number(topicId),
      pinned: Boolean(pinned),
    });
  }

  async deleteForumTopicHistory(chatId, topMsgId) {
    const peer = await this.resolvePeer(chatId);
    return this.invoke('messages.deleteTopicHistory', { peer, top_msg_id: Number(topMsgId) });
  }

  async toggleForum(channelId, enabled = true, tabs = false) {
    const channel = await this.resolveInputChannel(channelId);
    return this.invoke('channels.toggleForum', { channel, enabled: Boolean(enabled), tabs: Boolean(tabs) });
  }

  async createStickerSet({ userId, title, shortName, stickers = [], masks = false, emojis = false, thumb = null }) {
    const user_id = await this.resolveInputUser(userId);
    return this.invoke('stickers.createStickerSet', {
      masks: Boolean(masks),
      emojis: Boolean(emojis),
      user_id,
      title: String(title),
      short_name: String(shortName),
      thumb: thumb || undefined,
      stickers,
    });
  }

  async addStickerToSet(shortName, stickerItem) {
    return this.invoke('stickers.addStickerToSet', {
      stickerset: { _: 'inputStickerSetShortName', short_name: String(shortName) },
      sticker: stickerItem,
    });
  }

  async removeStickerFromSet(inputDocument) {
    return this.invoke('stickers.removeStickerFromSet', { sticker: inputDocument });
  }

  async changeStickerPosition(inputDocument, position) {
    return this.invoke('stickers.changeStickerPosition', {
      sticker: inputDocument,
      position: Number(position),
    });
  }

  async setStickerSetThumb(shortName, thumbDocument) {
    return this.invoke('stickers.setStickerSetThumb', {
      stickerset: { _: 'inputStickerSetShortName', short_name: String(shortName) },
      thumb: thumbDocument,
    });
  }

  async deleteStickerSet(shortName) {
    return this.invoke('stickers.deleteStickerSet', {
      stickerset: { _: 'inputStickerSetShortName', short_name: String(shortName) },
    });
  }

  async renameStickerSet(shortName, title) {
    return this.invoke('stickers.renameStickerSet', {
      stickerset: { _: 'inputStickerSetShortName', short_name: String(shortName) },
      title: String(title),
    });
  }

  async editStory(peerId, storyId, options = {}) {
    const peer = await this.resolvePeer(peerId);
    const parsed = options.caption ? parseFormattedText(options.caption, options.parseMode || 'HTML') : null;
    return this.invoke(
      'stories.editStory',
      {
        peer,
        id: Number(storyId),
        media: options.media || undefined,
        caption: parsed ? parsed.message : undefined,
        entities: parsed && parsed.entities.length ? parsed.entities : undefined,
        privacy_rules: options.privacy_rules || undefined,
      },
      { businessConnectionId: options.businessConnectionId || options.business_connection_id }
    );
  }

  async deleteStories(peerId, storyIds) {
    const peer = await this.resolvePeer(peerId);
    return this.invoke(
      'stories.deleteStories',
      { peer, id: (Array.isArray(storyIds) ? storyIds : [storyIds]).map(Number) },
      { businessConnectionId: undefined }
    );
  }

  async getPeerStories(peerId) {
    const peer = await this.resolvePeer(peerId);
    return this.invoke('stories.getPeerStories', { peer });
  }

  async getStoriesById(peerId, storyIds) {
    const peer = await this.resolvePeer(peerId);
    return this.invoke('stories.getStoriesByID', {
      peer,
      id: (Array.isArray(storyIds) ? storyIds : [storyIds]).map(Number),
    });
  }

  async exportStoryLink(peerId, storyId) {
    const peer = await this.resolvePeer(peerId);
    return this.invoke('stories.exportStoryLink', { peer, id: Number(storyId) });
  }
}

module.exports = {
  TelegramBotSdk,
  buildKeyboardButton,
  buildInlineKeyboard,
  buildReplyKeyboard,
  buildRemoveKeyboard,
  buildForceReply,
  normalizeReplyMarkup,
  buildSendMessageAction,
  buildReaction,
  buildChatAdminRights,
  buildChatBannedRights,
  buildTextWithEntities,
  guessMimeType,
  verifyWebAppInitData,
  verifyLoginWidgetAuth,
};
