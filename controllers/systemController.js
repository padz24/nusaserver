const systemMonitorService = require('../services/systemMonitorService');
const androidService = require('../services/androidService');
const { getRecentActivity } = require('../config/database');

async function showSystemPage(req, res) {
  const [metrics, androidStatus] = await Promise.all([
    systemMonitorService.collectMetricsSnapshot(),
    Promise.resolve(androidService.getAndroidEnvironmentStatus()),
  ]);

  res.render('pages/system', {
    title: androidStatus.isWindows ? 'Sistem, Keamanan & Windows' : 'Sistem, Keamanan & Android',
    pageId: 'system',
    metrics,
    androidStatus,
    recentActivity: getRecentActivity(20),
  });
}

function getAndroidStatusApi(req, res) {
  res.json({ ok: true, android: androidService.getAndroidEnvironmentStatus() });
}

async function toggleWakeLockApi(req, res) {
  const enable = req.body.enable !== false && req.body.enable !== 'false';
  const result = await androidService.toggleWakeLock(enable);
  res.json({ ok: true, ...result, android: androidService.getAndroidEnvironmentStatus() });
}

function confirmBatteryApi(req, res) {
  const confirmed = Boolean(req.body.confirmed);
  const android = androidService.setBatteryConfirmed(confirmed);
  res.json({ ok: true, android });
}

module.exports = {
  showSystemPage,
  getAndroidStatusApi,
  toggleWakeLockApi,
  confirmBatteryApi,
};
