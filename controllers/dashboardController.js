const systemMonitorService = require('../services/systemMonitorService');
const instanceService = require('../services/instanceService');
const androidService = require('../services/androidService');
const tunnelService = require('../services/tunnelService');
const telegramService = require('../services/telegram/telegramService');
const { getRecentActivity } = require('../config/database');

async function showDashboard(req, res) {
  const [metrics, instances] = await Promise.all([
    systemMonitorService.collectMetricsSnapshot(),
    instanceService.listInstancesWithStatus(),
  ]);

  const tunnels = tunnelService.listTunnels();
  const telegramBots = telegramService.listBots();
  const androidStatus = androidService.getAndroidEnvironmentStatus();
  const recentActivity = getRecentActivity(8);
  const history = systemMonitorService.getMetricsHistory();

  res.render('pages/dashboard', {
    title: 'Dashboard',
    pageId: 'dashboard',
    metrics,
    history,
    instances,
    tunnels,
    telegramBots,
    androidStatus,
    recentActivity,
  });
}

async function getMetricsApi(req, res) {
  const snapshot = await systemMonitorService.collectMetricsSnapshot();
  res.json({
    ok: true,
    snapshot,
    history: systemMonitorService.getMetricsHistory(),
  });
}

module.exports = {
  showDashboard,
  getMetricsApi,
};
