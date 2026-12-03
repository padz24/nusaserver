const { ROOT_DIR } = require('../config/env');
const { IS_WINDOWS, getHostPlatformInfo, resolveBashBinary } = require('../config/platform');
const instanceService = require('../services/instanceService');
const terminalService = require('../services/terminalService');

async function showTerminalPage(req, res) {
  const instances = await instanceService.listInstancesWithStatus();
  const targetInstance = String(req.query.instance || '');
  const initialCwd = terminalService.resolveTerminalCwd(targetInstance);
  const hostInfo = getHostPlatformInfo();

  res.render('pages/terminal', {
    title: hostInfo.terminalTitle,
    pageId: 'terminal',
    instances,
    targetInstance,
    initialCwd,
    rootDir: ROOT_DIR,
    isWindows: IS_WINDOWS,
    hasGitBash: Boolean(IS_WINDOWS && resolveBashBinary()),
  });
}

module.exports = {
  showTerminalPage,
};
