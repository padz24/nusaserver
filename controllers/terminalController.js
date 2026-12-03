const instanceService = require('../services/instanceService');
const terminalService = require('../services/terminalService');

async function showTerminalPage(req, res) {
  const instances = await instanceService.listInstancesWithStatus();
  const targetInstance = String(req.query.instance || '');
  const initialCwd = terminalService.resolveTerminalCwd(targetInstance);

  res.render('pages/terminal', {
    title: 'Web Terminal Debian',
    pageId: 'terminal',
    instances,
    targetInstance,
    initialCwd,
  });
}

module.exports = {
  showTerminalPage,
};
