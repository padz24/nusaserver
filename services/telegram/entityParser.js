/**
 * Official Telegram Styled Text & MessageEntity Parser / Renderer (Layer 225)
 * Spec: https://core.telegram.org/api/entities
 * Supports HTML & MarkdownV2 -> MTProto MessageEntity[] with exact UTF-16 code unit offsets.
 */

function decodeHtmlEntities(str) {
  return String(str)
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, num) => String.fromCodePoint(Number(num)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&amp;/g, '&');
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function parseTagAttributes(attrStr) {
  const attrs = {};
  const re = /([a-zA-Z0-9_-]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g;
  let m;
  while ((m = re.exec(attrStr || '')) !== null) {
    const key = m[1].toLowerCase();
    const val = m[2] ?? m[3] ?? m[4] ?? true;
    attrs[key] = typeof val === 'string' ? decodeHtmlEntities(val) : val;
  }
  return attrs;
}

function parseFormattedDateFormatFlags(formatStr) {
  const f = String(formatStr || '');
  return {
    relative: f.includes('r'),
    short_time: f.includes('t'),
    long_time: f.includes('T'),
    short_date: f.includes('d'),
    long_date: f.includes('D'),
    day_of_week: f.includes('w'),
  };
}

/**
 * Parses Telegram HTML into { message, entities } with exact UTF-16 offsets (JS string.length is UTF-16!).
 */
function parseHtmlEntities(htmlInput) {
  const input = String(htmlInput ?? '');
  const tagRegex = /<\/?([a-zA-Z][a-zA-Z0-9-]*)(\s[^<>]*?)?\/?>/g;

  let plain = '';
  const stack = [];
  const entities = [];
  let lastIndex = 0;
  let match;

  while ((match = tagRegex.exec(input)) !== null) {
    if (match.index > lastIndex) {
      plain += decodeHtmlEntities(input.slice(lastIndex, match.index));
    }
    lastIndex = tagRegex.lastIndex;

    const fullTag = match[0];
    const tagName = match[1].toLowerCase();
    const isClosing = fullTag.startsWith('</');
    const isSelfClosing = fullTag.endsWith('/>') || tagName === 'br';

    if (tagName === 'br') {
      plain += '\n';
      continue;
    }

    if (!isClosing) {
      const attrs = parseTagAttributes(match[2] || '');
      let entity = null;

      if (tagName === 'b' || tagName === 'strong') {
        entity = { _: 'messageEntityBold' };
      } else if (tagName === 'i' || tagName === 'em') {
        entity = { _: 'messageEntityItalic' };
      } else if (tagName === 'u' || tagName === 'ins') {
        entity = { _: 'messageEntityUnderline' };
      } else if (tagName === 's' || tagName === 'strike' || tagName === 'del') {
        entity = { _: 'messageEntityStrike' };
      } else if (tagName === 'tg-spoiler' || (tagName === 'span' && attrs.class === 'tg-spoiler')) {
        entity = { _: 'messageEntitySpoiler' };
      } else if (tagName === 'code') {
        // Check if directly inside <pre> with class="language-..."
        const parent = stack[stack.length - 1];
        if (parent && parent.tagName === 'pre' && typeof attrs.class === 'string' && attrs.class.startsWith('language-')) {
          parent.entity.language = attrs.class.slice('language-'.length);
          entity = null; // merged into parent pre
        } else {
          entity = { _: 'messageEntityCode' };
        }
      } else if (tagName === 'pre') {
        entity = {
          _: 'messageEntityPre',
          language: typeof attrs.language === 'string' ? attrs.language : '',
        };
      } else if (tagName === 'a' && typeof attrs.href === 'string') {
        const tgUserMatch = attrs.href.match(/^tg:\/\/user\?id=(\d+)$/);
        if (tgUserMatch) {
          entity = { _: 'messageEntityMentionName', user_id: BigInt(tgUserMatch[1]) };
        } else {
          entity = { _: 'messageEntityTextUrl', url: attrs.href };
        }
      } else if (tagName === 'tg-emoji' && attrs['emoji-id']) {
        entity = { _: 'messageEntityCustomEmoji', document_id: BigInt(attrs['emoji-id']) };
      } else if (tagName === 'blockquote') {
        entity = {
          _: 'messageEntityBlockquote',
          collapsed: Boolean(attrs.expandable !== undefined),
        };
      } else if (tagName === 'tg-time' && attrs.unix) {
        const flags = parseFormattedDateFormatFlags(attrs.format || '');
        entity = {
          _: 'messageEntityFormattedDate',
          ...flags,
          date: Number(attrs.unix) || 0,
        };
      }

      if (!isSelfClosing) {
        stack.push({ tagName, offset: plain.length, entity });
      }
    } else {
      // Pop matching open tag
      for (let i = stack.length - 1; i >= 0; i -= 1) {
        if (stack[i].tagName === tagName) {
          const popped = stack.splice(i, 1)[0];
          const length = plain.length - popped.offset;
          if (popped.entity && length > 0) {
            entities.push({
              ...popped.entity,
              offset: popped.offset,
              length,
            });
          }
          break;
        }
      }
    }
  }

  if (lastIndex < input.length) {
    plain += decodeHtmlEntities(input.slice(lastIndex));
  }

  // Close any unclosed tags gracefully
  while (stack.length > 0) {
    const popped = stack.pop();
    const length = plain.length - popped.offset;
    if (popped.entity && length > 0) {
      entities.push({
        ...popped.entity,
        offset: popped.offset,
        length,
      });
    }
  }

  entities.sort((a, b) => a.offset - b.offset || b.length - a.length);
  return { message: plain, entities };
}

/**
 * Parses Telegram MarkdownV2 into { message, entities } with exact UTF-16 offsets.
 */
function parseMarkdownV2Entities(mdInput) {
  const input = String(mdInput ?? '');
  let plain = '';
  const entities = [];
  let i = 0;

  const findClosing = (delim, startIdx) => {
    let idx = startIdx;
    while (idx < input.length) {
      if (input[idx] === '\\') {
        idx += 2;
        continue;
      }
      if (input.startsWith(delim, idx)) return idx;
      idx += 1;
    }
    return -1;
  };

  while (i < input.length) {
    // Escaped character
    if (input[i] === '\\' && i + 1 < input.length) {
      plain += input[i + 1];
      i += 2;
      continue;
    }

    // Fenced code block ```lang\n...```
    if (input.startsWith('```', i)) {
      const end = input.indexOf('```', i + 3);
      if (end !== -1) {
        let block = input.slice(i + 3, end);
        let language = '';
        const nlIdx = block.indexOf('\n');
        if (nlIdx !== -1) {
          const firstLine = block.slice(0, nlIdx).trim();
          if (/^[a-zA-Z0-9_+-]+$/.test(firstLine)) {
            language = firstLine;
            block = block.slice(nlIdx + 1);
          }
        }
        const offset = plain.length;
        plain += block;
        if (block.length > 0) {
          entities.push({ _: 'messageEntityPre', offset, length: block.length, language });
        }
        i = end + 3;
        continue;
      }
    }

    // Inline code `...`
    if (input[i] === '`') {
      const end = findClosing('`', i + 1);
      if (end !== -1) {
        const content = input.slice(i + 1, end).replace(/\\([`\\])/g, '$1');
        const offset = plain.length;
        plain += content;
        if (content.length > 0) {
          entities.push({ _: 'messageEntityCode', offset, length: content.length });
        }
        i = end + 1;
        continue;
      }
    }

    // Custom emoji ![alt](tg://emoji?id=...)
    if (input[i] === '!' && input[i + 1] === '[') {
      const closeBracket = findClosing(']', i + 2);
      if (closeBracket !== -1 && input[closeBracket + 1] === '(') {
        const closeParen = findClosing(')', closeBracket + 2);
        if (closeParen !== -1) {
          const alt = input.slice(i + 2, closeBracket);
          const url = input.slice(closeBracket + 2, closeParen);
          const emojiMatch = url.match(/^tg:\/\/emoji\?id=(\d+)$/);
          if (emojiMatch) {
            const offset = plain.length;
            plain += alt;
            if (alt.length > 0) {
              entities.push({
                _: 'messageEntityCustomEmoji',
                offset,
                length: alt.length,
                document_id: BigInt(emojiMatch[1]),
              });
            }
            i = closeParen + 1;
            continue;
          }
        }
      }
    }

    // Link / Mention [label](url)
    if (input[i] === '[') {
      const closeBracket = findClosing(']', i + 1);
      if (closeBracket !== -1 && input[closeBracket + 1] === '(') {
        const closeParen = findClosing(')', closeBracket + 2);
        if (closeParen !== -1) {
          const labelRaw = input.slice(i + 1, closeBracket);
          const url = input.slice(closeBracket + 2, closeParen).replace(/\\([)\\])/g, '$1');
          const nested = parseMarkdownV2Entities(labelRaw);
          const offset = plain.length;
          plain += nested.message;
          for (const ne of nested.entities) {
            entities.push({ ...ne, offset: ne.offset + offset });
          }
          if (nested.message.length > 0) {
            const userMatch = url.match(/^tg:\/\/user\?id=(\d+)$/);
            if (userMatch) {
              entities.push({
                _: 'messageEntityMentionName',
                offset,
                length: nested.message.length,
                user_id: BigInt(userMatch[1]),
              });
            } else {
              entities.push({
                _: 'messageEntityTextUrl',
                offset,
                length: nested.message.length,
                url,
              });
            }
          }
          i = closeParen + 1;
          continue;
        }
      }
    }

    // Inline delimiters: __ (underline), || (spoiler), * (bold), _ (italic), ~ (strike)
    const pairs = [
      ['__', 'messageEntityUnderline'],
      ['||', 'messageEntitySpoiler'],
      ['*', 'messageEntityBold'],
      ['_', 'messageEntityItalic'],
      ['~', 'messageEntityStrike'],
    ];

    let matchedDelim = false;
    for (const [delim, entityName] of pairs) {
      if (input.startsWith(delim, i)) {
        const end = findClosing(delim, i + delim.length);
        if (end !== -1 && end > i + delim.length) {
          const inner = input.slice(i + delim.length, end);
          const nested = parseMarkdownV2Entities(inner);
          const offset = plain.length;
          plain += nested.message;
          for (const ne of nested.entities) {
            entities.push({ ...ne, offset: ne.offset + offset });
          }
          if (nested.message.length > 0) {
            entities.push({ _: entityName, offset, length: nested.message.length });
          }
          i = end + delim.length;
          matchedDelim = true;
          break;
        }
      }
    }
    if (matchedDelim) continue;

    // Blockquote lines (> ... or **> ... ||)
    if ((i === 0 || input[i - 1] === '\n') && (input.startsWith('**>', i) || input[i] === '>')) {
      const expandable = input.startsWith('**>', i);
      const quoteStart = plain.length;
      const quoteLines = [];
      let cursor = i;
      while (cursor < input.length) {
        if (expandable && cursor === i && input.startsWith('**>', cursor)) {
          cursor += 3;
        } else if (input[cursor] === '>') {
          cursor += 1;
        } else {
          break;
        }
        const nextNl = input.indexOf('\n', cursor);
        let line = nextNl === -1 ? input.slice(cursor) : input.slice(cursor, nextNl);
        if (expandable && line.endsWith('||')) {
          line = line.slice(0, -2);
        }
        quoteLines.push(line);
        if (nextNl === -1) {
          cursor = input.length;
          break;
        }
        cursor = nextNl + 1;
      }
      const nested = parseMarkdownV2Entities(quoteLines.join('\n'));
      plain += nested.message;
      for (const ne of nested.entities) {
        entities.push({ ...ne, offset: ne.offset + quoteStart });
      }
      if (nested.message.length > 0) {
        entities.push({
          _: 'messageEntityBlockquote',
          collapsed: expandable,
          offset: quoteStart,
          length: nested.message.length,
        });
      }
      if (cursor < input.length) plain += '\n';
      i = cursor;
      continue;
    }

    plain += input[i];
    i += 1;
  }

  entities.sort((a, b) => a.offset - b.offset || b.length - a.length);
  return { message: plain, entities };
}

function parseFormattedText(text, parseMode = 'none') {
  const mode = String(parseMode || 'none').toLowerCase();
  if (mode === 'html') return parseHtmlEntities(text);
  if (mode === 'markdownv2' || mode === 'markdown' || mode === 'md') {
    return parseMarkdownV2Entities(text);
  }
  return { message: String(text ?? ''), entities: [] };
}

function entitiesToHtml(text, entities = []) {
  const str = String(text ?? '');
  if (!Array.isArray(entities) || entities.length === 0) {
    return escapeHtml(str).replace(/\n/g, '<br>');
  }

  const events = [];
  entities.forEach((ent, idx) => {
    const start = Math.max(0, Math.min(str.length, Number(ent.offset) || 0));
    const end = Math.max(start, Math.min(str.length, start + (Number(ent.length) || 0)));
    if (end <= start) return;
    let open = '';
    let close = '';
    switch (ent._) {
      case 'messageEntityBold':
        open = '<b>';
        close = '</b>';
        break;
      case 'messageEntityItalic':
        open = '<i>';
        close = '</i>';
        break;
      case 'messageEntityUnderline':
        open = '<u>';
        close = '</u>';
        break;
      case 'messageEntityStrike':
        open = '<s>';
        close = '</s>';
        break;
      case 'messageEntityCode':
        open = '<code>';
        close = '</code>';
        break;
      case 'messageEntityPre':
        open = `<pre><code class="language-${escapeHtml(ent.language || 'text')}">`;
        close = '</code></pre>';
        break;
      case 'messageEntityTextUrl':
        open = `<a href="${escapeHtml(ent.url || '#')}" target="_blank" rel="noopener noreferrer">`;
        close = '</a>';
        break;
      case 'messageEntitySpoiler':
        open = '<span class="tg-spoiler">';
        close = '</span>';
        break;
      case 'messageEntityBlockquote':
        open = ent.collapsed ? '<blockquote expandable>' : '<blockquote>';
        close = '</blockquote>';
        break;
      case 'messageEntityCustomEmoji':
        open = `<tg-emoji emoji-id="${escapeHtml(String(ent.document_id || ''))}">`;
        close = '</tg-emoji>';
        break;
      default:
        return;
    }
    events.push({ pos: start, type: 'open', order: idx, tag: open });
    events.push({ pos: end, type: 'close', order: -idx, tag: close });
  });

  events.sort((a, b) => a.pos - b.pos || (a.type === 'close' ? -1 : 1) || a.order - b.order);

  let html = '';
  let cursor = 0;
  for (const ev of events) {
    if (ev.pos > cursor) {
      html += escapeHtml(str.slice(cursor, ev.pos));
      cursor = ev.pos;
    }
    html += ev.tag;
  }
  if (cursor < str.length) {
    html += escapeHtml(str.slice(cursor));
  }
  return html.replace(/\n/g, '<br>');
}

module.exports = {
  parseHtmlEntities,
  parseMarkdownV2Entities,
  parseFormattedText,
  entitiesToHtml,
  escapeHtml,
};
