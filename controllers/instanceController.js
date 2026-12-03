const instanceService = require('../services/instanceService');
const pm2Service = require('../services/pm2Service');

async function showInstancesPage(req, res) {
  const [instances, suggestedPort] = await Promise.all([
    instanceService.listInstancesWithStatus(),
    instanceService.suggestAvailablePort(4000),
  ]);

  res.render('pages/instances', {
    title: 'Manajemen Instance',
    pageId: 'instances',
    instances,
    templates: instanceService.STARTER_TEMPLATES,
    suggestedPort,
  });
}

async function showInstanceDetailPage(req, res) {
  const instance = await instanceService.getInstanceByName(req.params.name);
  if (!instance) {
    return res.status(404).render('pages/error', {
      title: 'Instance Tidak Ditemukan',
      pageId: 'instances',
      message: `Instance "${req.params.name}" tidak ditemukan.`,
    });
  }
  const logs = pm2Service.readInstanceLogs(instance.name, 120);
  return res.render('pages/instance-detail', {
    title: `Instance: ${instance.display_name}`,
    pageId: 'instance-detail',
    instance,
    logs,
  });
}

async function listInstancesApi(req, res) {
  const instances = await instanceService.listInstancesWithStatus();
  res.json({ ok: true, instances });
}

async function getInstanceApi(req, res) {
  const instance = await instanceService.getInstanceByName(req.params.name);
  if (!instance) {
    return res.status(404).json({ error: 'Instance tidak ditemukan.' });
  }
  const logs = pm2Service.readInstanceLogs(instance.name, 120);
  return res.json({ ok: true, instance, logs });
}

async function createInstanceApi(req, res) {
  const created = await instanceService.createInstance(req.body);
  res.status(201).json({
    ok: true,
    instance: created,
    message: `Instance "${created.name}" berhasil dibuat.`,
  });
}

async function updateInstanceApi(req, res) {
  const updated = await instanceService.updateInstanceConfig(req.params.name, req.body);
  res.json({
    ok: true,
    instance: updated,
    message: `Konfigurasi "${updated.name}" berhasil disimpan.`,
  });
}

async function startInstanceApi(req, res) {
  const instance = await instanceService.startInstanceByName(req.params.name);
  res.json({ ok: true, instance, message: `Instance "${instance.name}" aktif.` });
}

async function stopInstanceApi(req, res) {
  const instance = await instanceService.stopInstanceByName(req.params.name);
  res.json({ ok: true, instance, message: `Instance "${instance.name}" dihentikan.` });
}

async function restartInstanceApi(req, res) {
  const instance = await instanceService.restartInstanceByName(req.params.name);
  res.json({ ok: true, instance, message: `Instance "${instance.name}" berhasil di-restart.` });
}

async function deleteInstanceApi(req, res) {
  await instanceService.deleteInstanceByName(req.params.name);
  res.json({ ok: true, message: `Instance "${req.params.name}" telah dihapus permanen.` });
}

async function getLogsApi(req, res) {
  const instance = await instanceService.getInstanceByName(req.params.name);
  if (!instance) {
    return res.status(404).json({ error: 'Instance tidak ditemukan.' });
  }
  const lines = Math.min(500, Math.max(10, Number(req.query.lines || 150)));
  const logs = pm2Service.readInstanceLogs(instance.name, lines);
  return res.json({ ok: true, logs });
}

async function clearLogsApi(req, res) {
  const instance = await instanceService.getInstanceByName(req.params.name);
  if (!instance) {
    return res.status(404).json({ error: 'Instance tidak ditemukan.' });
  }
  pm2Service.clearInstanceLogs(instance.name);
  return res.json({ ok: true, message: 'Log instance dibersihkan.' });
}

module.exports = {
  showInstancesPage,
  showInstanceDetailPage,
  listInstancesApi,
  getInstanceApi,
  createInstanceApi,
  updateInstanceApi,
  startInstanceApi,
  stopInstanceApi,
  restartInstanceApi,
  deleteInstanceApi,
  getLogsApi,
  clearLogsApi,
};
