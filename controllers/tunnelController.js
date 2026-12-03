const tunnelService = require('../services/tunnelService');
const instanceService = require('../services/instanceService');

async function showTunnelsPage(req, res) {
  const [instances] = await Promise.all([instanceService.listInstancesWithStatus()]);
  const tunnels = tunnelService.listTunnels();
  const binaries = tunnelService.checkBinariesAvailability();

  res.render('pages/tunnels', {
    title: 'Public Tunneling',
    pageId: 'tunnels',
    tunnels,
    instances,
    binaries,
    panelPort: Number(process.env.PORT || 3000),
  });
}

function listTunnelsApi(req, res) {
  res.json({
    ok: true,
    tunnels: tunnelService.listTunnels(),
    binaries: tunnelService.checkBinariesAvailability(),
  });
}

function createTunnelApi(req, res) {
  const tunnel = tunnelService.createTunnel(req.body);
  res.status(201).json({ ok: true, tunnel, message: `Tunnel "${tunnel.name}" dibuat.` });
}

function startTunnelApi(req, res) {
  const tunnel = tunnelService.startTunnel(req.params.id);
  res.json({ ok: true, tunnel, message: `Tunnel "${tunnel.name}" dijalankan.` });
}

function stopTunnelApi(req, res) {
  const tunnel = tunnelService.stopTunnel(req.params.id);
  res.json({ ok: true, tunnel, message: `Tunnel "${tunnel.name}" dihentikan.` });
}

function deleteTunnelApi(req, res) {
  tunnelService.deleteTunnel(req.params.id);
  res.json({ ok: true, message: 'Tunnel dihapus.' });
}

async function installCloudflaredApi(req, res) {
  const result = await tunnelService.installCloudflared();
  res.json({ ok: true, ...result });
}

module.exports = {
  showTunnelsPage,
  listTunnelsApi,
  createTunnelApi,
  startTunnelApi,
  stopTunnelApi,
  deleteTunnelApi,
  installCloudflaredApi,
};
