const DEFAULT_PROD_DCS = {
  1: { id: 1, name: 'DC1 (Miami, US)', host: '149.154.175.53', port: 443, httpUrl: 'https://pluto.web.telegram.org/apiw1', ipv6: '2001:b28:f23d:f001::a' },
  2: { id: 2, name: 'DC2 (Amsterdam, NL)', host: '149.154.167.51', port: 443, httpUrl: 'https://venus.web.telegram.org/apiw1', ipv6: '2001:67c:4e8:f002::a' },
  3: { id: 3, name: 'DC3 (Miami, US)', host: '149.154.175.100', port: 443, httpUrl: 'https://aurora.web.telegram.org/apiw1', ipv6: '2001:b28:f23d:f003::a' },
  4: { id: 4, name: 'DC4 (Amsterdam, NL)', host: '149.154.167.91', port: 443, httpUrl: 'https://vesta.web.telegram.org/apiw1', ipv6: '2001:67c:4e8:f004::a' },
  5: { id: 5, name: 'DC5 (Singapore, SG)', host: '91.108.56.130', port: 443, httpUrl: 'https://flora.web.telegram.org/apiw1', ipv6: '2001:b28:f23f:f005::a' },
};

const DEFAULT_TEST_DCS = {
  1: { id: 1, name: 'Test DC1', host: '149.154.175.10', port: 443, httpUrl: 'https://pluto.web.telegram.org/apiw1_test' },
  2: { id: 2, name: 'Test DC2', host: '149.154.167.40', port: 443, httpUrl: 'https://venus.web.telegram.org/apiw1_test' },
  3: { id: 3, name: 'Test DC3', host: '149.154.175.117', port: 443, httpUrl: 'https://aurora.web.telegram.org/apiw1_test' },
};

class DcRegistry {
  constructor() {
    this.prod = new Map(Object.entries(DEFAULT_PROD_DCS).map(([k, v]) => [Number(k), { ...v }]));
    this.test = new Map(Object.entries(DEFAULT_TEST_DCS).map(([k, v]) => [Number(k), { ...v }]));
  }

  getDc(dcId, testMode = false, customEndpoint = null) {
    if (customEndpoint && customEndpoint.host) {
      return {
        id: Number(dcId) || 2,
        name: `Custom DC${dcId || 2}`,
        host: customEndpoint.host,
        port: Number(customEndpoint.port) || 443,
        httpUrl: customEndpoint.httpUrl || null,
      };
    }
    const map = testMode ? this.test : this.prod;
    const id = Number(dcId) || 2;
    return map.get(id) || map.get(2) || { ...DEFAULT_PROD_DCS[2] };
  }

  listDcs(testMode = false) {
    const map = testMode ? this.test : this.prod;
    return [...map.values()].sort((a, b) => a.id - b.id);
  }

  updateFromConfig(configObj, testMode = false) {
    if (!configObj || !Array.isArray(configObj.dc_options)) return;
    const map = testMode ? this.test : this.prod;
    for (const opt of configObj.dc_options) {
      if (!opt || opt.ipv6 || opt.cdn || opt.media_only || opt.tcpo_only) continue;
      const id = Number(opt.id);
      if (!id || !opt.ip_address) continue;
      const existing = map.get(id) || { id, name: `DC${id}` };
      map.set(id, {
        ...existing,
        host: opt.ip_address,
        port: Number(opt.port) || 443,
      });
    }
  }
}

const dcRegistry = new DcRegistry();

module.exports = {
  DEFAULT_PROD_DCS,
  DEFAULT_TEST_DCS,
  DcRegistry,
  dcRegistry,
};
