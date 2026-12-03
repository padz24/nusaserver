const fs = require('fs');
const path = require('path');

const SCHEMA_DIR = __dirname;
const API_SCHEMA_PATH = path.join(SCHEMA_DIR, 'api-schema.json');
const MTPROTO_SCHEMA_PATH = path.join(SCHEMA_DIR, 'mtproto-schema.json');
const META_PATH = path.join(SCHEMA_DIR, 'schemaMeta.json');

const CORE_BUILTINS = new Set([
  'int',
  'long',
  'double',
  'string',
  'bytes',
  'Bool',
  'true',
  'int128',
  'int256',
  '#',
  'Object',
  '!X',
  'X',
]);

function toUint32(id) {
  return Number(id) >>> 0;
}

function toHexId(id) {
  return `0x${toUint32(id).toString(16).padStart(8, '0')}`;
}

function parseParamDef(param) {
  const rawType = String(param.type || '').trim();
  let flagField = null;
  let flagBit = null;
  let innerType = rawType;

  const qIdx = rawType.indexOf('?');
  if (qIdx !== -1) {
    const cond = rawType.slice(0, qIdx);
    innerType = rawType.slice(qIdx + 1);
    const [fieldName, bitStr] = cond.split('.');
    flagField = fieldName;
    flagBit = Number(bitStr);
  }

  let isVector = false;
  let isBareVector = false;
  let vectorItemType = null;
  let isBareItem = false;

  if (innerType.startsWith('Vector<') && innerType.endsWith('>')) {
    isVector = true;
    isBareVector = false;
    vectorItemType = innerType.slice(7, -1);
  } else if (innerType.startsWith('vector<') && innerType.endsWith('>')) {
    isVector = true;
    isBareVector = true;
    vectorItemType = innerType.slice(7, -1);
  }

  if (vectorItemType && vectorItemType.startsWith('%')) {
    isBareItem = true;
    vectorItemType = vectorItemType.slice(1);
  } else if (innerType.startsWith('%')) {
    isBareItem = true;
    innerType = innerType.slice(1);
  }

  return {
    name: param.name,
    rawType,
    type: innerType,
    flagField,
    flagBit,
    isOptional: flagField !== null,
    isFlagMarker: rawType === '#',
    isTrueFlag: flagField !== null && innerType === 'true',
    isVector,
    isBareVector,
    vectorItemType,
    isBareItem,
  };
}

function normalizeEntry(raw, kind, source) {
  const name = kind === 'method' ? raw.method : raw.predicate;
  const uintId = toUint32(raw.id);
  const namespace = name.includes('.') ? name.split('.')[0] : 'root';
  const params = (raw.params || []).map(parseParamDef);
  const hasFlags = params.some((p) => p.isFlagMarker);
  const signature = `${name}#${uintId.toString(16).padStart(8, '0')}${
    params.length ? ' ' + params.map((p) => `${p.name}:${p.rawType}`).join(' ') : ''
  } = ${raw.type};`;

  return {
    id: uintId,
    signedId: Number(raw.id),
    hexId: toHexId(raw.id),
    name,
    kind,
    source,
    namespace,
    type: raw.type,
    params,
    hasFlags,
    signature,
  };
}

class TLRegistry {
  constructor() {
    this.meta = { layer: 225 };
    this.byId = new Map();
    this.byName = new Map();
    this.methodsByName = new Map();
    this.constructorsByName = new Map();
    this.constructorsByType = new Map();
    this.namespaces = new Map();
    this.allMethods = [];
    this.allConstructors = [];
    this.reload();
  }

  reload() {
    this.byId.clear();
    this.byName.clear();
    this.methodsByName.clear();
    this.constructorsByName.clear();
    this.constructorsByType.clear();
    this.namespaces.clear();
    this.allMethods = [];
    this.allConstructors = [];

    if (fs.existsSync(META_PATH)) {
      try {
        this.meta = JSON.parse(fs.readFileSync(META_PATH, 'utf8'));
      } catch (_) {
        this.meta = { layer: 225 };
      }
    }

    const apiSchema = JSON.parse(fs.readFileSync(API_SCHEMA_PATH, 'utf8'));
    const mtprotoSchema = JSON.parse(fs.readFileSync(MTPROTO_SCHEMA_PATH, 'utf8'));

    const registerItem = (entry) => {
      this.byId.set(entry.id, entry);
      this.byName.set(entry.name, entry);

      if (entry.kind === 'method') {
        this.methodsByName.set(entry.name, entry);
        this.allMethods.push(entry);
      } else {
        this.constructorsByName.set(entry.name, entry);
        this.allConstructors.push(entry);
        const list = this.constructorsByType.get(entry.type) || [];
        list.push(entry);
        this.constructorsByType.set(entry.type, list);
      }

      const nsStats = this.namespaces.get(entry.namespace) || {
        namespace: entry.namespace,
        methods: 0,
        constructors: 0,
      };
      if (entry.kind === 'method') nsStats.methods += 1;
      else nsStats.constructors += 1;
      this.namespaces.set(entry.namespace, nsStats);
    };

    for (const c of apiSchema.constructors || []) {
      registerItem(normalizeEntry(c, 'constructor', 'api'));
    }
    for (const m of apiSchema.methods || []) {
      registerItem(normalizeEntry(m, 'method', 'api'));
    }
    for (const c of mtprotoSchema.constructors || []) {
      if (c.predicate === 'vector' && this.byName.has('vector')) continue;
      const entry = normalizeEntry(c, 'constructor', 'mtproto');
      // Avoid shadowing API chat `message` constructor with MTProto container envelope `message#5bb8e511`
      if (c.predicate === 'message' && this.byName.has('message')) {
        entry.name = 'mtproto.message';
        entry.namespace = 'mtproto';
      }
      registerItem(entry);
    }
    for (const m of mtprotoSchema.methods || []) {
      registerItem(normalizeEntry(m, 'method', 'mtproto'));
    }

    this.allMethods.sort((a, b) => a.name.localeCompare(b.name));
    this.allConstructors.sort((a, b) => a.name.localeCompare(b.name));
  }

  getLayer() {
    return Number(this.meta.layer || 225);
  }

  getStats() {
    const apiMethods = this.allMethods.filter((m) => m.source === 'api').length;
    const apiConstructors = this.allConstructors.filter((c) => c.source === 'api').length;
    const mtprotoMethods = this.allMethods.filter((m) => m.source === 'mtproto').length;
    const mtprotoConstructors = this.allConstructors.filter((c) => c.source === 'mtproto').length;
    return {
      layer: this.getLayer(),
      syncedAt: this.meta.syncedAt || null,
      apiSchemaUrl: this.meta.apiSchemaUrl || 'https://core.telegram.org/schema/json',
      mtprotoSchemaUrl: this.meta.mtprotoSchemaUrl || 'https://core.telegram.org/schema/mtproto-json',
      docsUrl: this.meta.docsUrl || 'https://core.telegram.org/api',
      schemaPageUrl: this.meta.schemaPageUrl || 'https://core.telegram.org/schema',
      counts: {
        apiMethods,
        apiConstructors,
        mtprotoMethods,
        mtprotoConstructors,
        totalMethods: this.allMethods.length,
        totalConstructors: this.allConstructors.length,
        total: this.allMethods.length + this.allConstructors.length,
        namespaces: this.namespaces.size,
      },
      namespaces: [...this.namespaces.values()].sort((a, b) => a.namespace.localeCompare(b.namespace)),
    };
  }

  getById(id) {
    return this.byId.get(toUint32(id)) || null;
  }

  getByName(name) {
    return this.byName.get(String(name || '')) || null;
  }

  getMethod(name) {
    return this.methodsByName.get(String(name || '')) || null;
  }

  getConstructor(name) {
    return this.constructorsByName.get(String(name || '')) || null;
  }

  getConstructorsForType(typeName) {
    return this.constructorsByType.get(String(typeName || '')) || [];
  }

  buildSampleValue(paramType, depth = 0) {
    if (depth > 2) return null;
    if (paramType === 'int') return 0;
    if (paramType === 'long') return '0';
    if (paramType === 'double') return 0.0;
    if (paramType === 'string') return '';
    if (paramType === 'bytes') return { _bytes: 'base64:' };
    if (paramType === 'Bool') return false;
    if (paramType === 'true') return true;
    if (paramType === 'int128') return { _bytes: 'hex:' + '00'.repeat(16) };
    if (paramType === 'int256') return { _bytes: 'hex:' + '00'.repeat(32) };
    if (paramType === '!X' || paramType === 'Object' || paramType === 'X') {
      return { _: 'help.getConfig' };
    }
    if (paramType.startsWith('Vector<') || paramType.startsWith('vector<')) {
      const inner = paramType.slice(7, -1).replace(/^%/, '');
      return depth < 2 ? [this.buildSampleValue(inner, depth + 1)] : [];
    }
    if (paramType === 'InputPeer') {
      return { _: 'inputPeerEmpty' };
    }
    if (paramType === 'InputUser') {
      return { _: 'inputUserSelf' };
    }
    if (paramType === 'InputChannel') {
      return { _: 'inputChannel', channel_id: '0', access_hash: '0' };
    }

    const candidates = this.getConstructorsForType(paramType);
    if (candidates.length > 0) {
      const chosen =
        candidates.find((c) => !c.name.toLowerCase().includes('empty')) || candidates[0];
      const sample = { _: chosen.name };
      for (const p of chosen.params) {
        if (p.isFlagMarker || p.isOptional) continue;
        sample[p.name] = this.buildSampleValue(p.isVector ? p.rawType : p.type, depth + 1);
      }
      return sample;
    }
    return null;
  }

  buildTemplateParams(entryName, includeOptional = false) {
    const entry = this.getByName(entryName);
    if (!entry) return null;
    const out = {};
    for (const p of entry.params) {
      if (p.isFlagMarker) continue;
      if (p.isOptional && !includeOptional) continue;
      if (p.isTrueFlag) {
        out[p.name] = false;
      } else if (p.isVector) {
        out[p.name] = [];
      } else {
        out[p.name] = this.buildSampleValue(p.type, 0);
      }
    }
    return out;
  }

  search({
    q = '',
    kind = 'all',
    namespace = '',
    source = 'all',
    limit = 60,
    offset = 0,
  } = {}) {
    const needle = String(q || '').trim().toLowerCase();
    const ns = String(namespace || '').trim().toLowerCase();
    let pool;
    if (kind === 'method') pool = this.allMethods;
    else if (kind === 'constructor') pool = this.allConstructors;
    else pool = [...this.allMethods, ...this.allConstructors];

    const filtered = pool.filter((item) => {
      if (source !== 'all' && item.source !== source) return false;
      if (ns && item.namespace.toLowerCase() !== ns) return false;
      if (!needle) return true;
      return (
        item.name.toLowerCase().includes(needle) ||
        item.type.toLowerCase().includes(needle) ||
        item.hexId.toLowerCase().includes(needle) ||
        item.signature.toLowerCase().includes(needle)
      );
    });

    const safeOffset = Math.max(0, Number(offset) || 0);
    const safeLimit = Math.max(1, Math.min(200, Number(limit) || 60));
    return {
      total: filtered.length,
      offset: safeOffset,
      limit: safeLimit,
      items: filtered.slice(safeOffset, safeOffset + safeLimit).map((item) => ({
        id: item.id,
        hexId: item.hexId,
        name: item.name,
        kind: item.kind,
        source: item.source,
        namespace: item.namespace,
        type: item.type,
        signature: item.signature,
        paramCount: item.params.filter((p) => !p.isFlagMarker).length,
      })),
    };
  }

  getItemDetails(name) {
    const entry = this.getByName(name);
    if (!entry) return null;
    const returnConstructors =
      entry.kind === 'method' ? this.getConstructorsForType(entry.type).map((c) => c.name) : [];
    return {
      ...entry,
      returnConstructors,
      sampleParams: this.buildTemplateParams(entry.name, false),
      fullSampleParams: this.buildTemplateParams(entry.name, true),
    };
  }

  async syncSchemaFromTelegram(options = {}) {
    const apiUrl = options.apiSchemaUrl || 'https://core.telegram.org/schema/json';
    const mtprotoUrl = options.mtprotoSchemaUrl || 'https://core.telegram.org/schema/mtproto-json';
    const schemaPageUrl = options.schemaPageUrl || 'https://core.telegram.org/schema';
    const fetchFn = options.fetchFn || fetch;

    const [apiRes, mtpRes, pageRes] = await Promise.all([
      fetchFn(apiUrl),
      fetchFn(mtprotoUrl),
      fetchFn(schemaPageUrl).catch(() => null),
    ]);

    if (!apiRes.ok) {
      throw new Error(`Gagal mengunduh Telegram API Schema (${apiRes.status})`);
    }
    if (!mtpRes.ok) {
      throw new Error(`Gagal mengunduh MTProto Schema (${mtpRes.status})`);
    }

    const apiJson = await apiRes.json();
    const mtpJson = await mtpRes.json();

    if (!Array.isArray(apiJson.constructors) || !Array.isArray(apiJson.methods)) {
      throw new Error('Format Telegram API JSON Schema tidak valid.');
    }
    if (!Array.isArray(mtpJson.constructors) || !Array.isArray(mtpJson.methods)) {
      throw new Error('Format Telegram MTProto JSON Schema tidak valid.');
    }

    let detectedLayer = this.getLayer();
    if (pageRes && pageRes.ok) {
      const html = await pageRes.text();
      const match = html.match(/Layer\s+(\d+)/i);
      if (match) {
        detectedLayer = Number(match[1]) || detectedLayer;
      }
    }

    fs.writeFileSync(API_SCHEMA_PATH, JSON.stringify(apiJson), 'utf8');
    fs.writeFileSync(MTPROTO_SCHEMA_PATH, JSON.stringify(mtpJson), 'utf8');
    const nextMeta = {
      layer: detectedLayer,
      apiSchemaUrl: apiUrl,
      mtprotoSchemaUrl: mtprotoUrl,
      docsUrl: 'https://core.telegram.org/api',
      schemaPageUrl,
      syncedAt: new Date().toISOString(),
    };
    fs.writeFileSync(META_PATH, JSON.stringify(nextMeta, null, 2), 'utf8');
    this.reload();
    return this.getStats();
  }
}

const registry = new TLRegistry();

module.exports = {
  CORE_BUILTINS,
  TLRegistry,
  registry,
  toUint32,
  toHexId,
};
