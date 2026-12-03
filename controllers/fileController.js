const path = require('path');
const fileManagerService = require('../services/fileManagerService');
const instanceService = require('../services/instanceService');

async function showFilesPage(req, res) {
  const instances = await instanceService.listInstancesWithStatus();
  const requestedName = req.query.instance || (instances[0]?.name || '');
  const initialPath = String(req.query.path || '');

  let selectedInstance = null;
  let listing = { currentPath: '', entries: [] };

  if (requestedName) {
    selectedInstance = instances.find((i) => i.name === requestedName) || instances[0] || null;
  }

  if (selectedInstance) {
    try {
      listing = fileManagerService.listDirectory(selectedInstance.name, initialPath);
    } catch (_) {
      listing = fileManagerService.listDirectory(selectedInstance.name, '');
    }
  }

  res.render('pages/files', {
    title: 'Web File Manager',
    pageId: 'files',
    instances,
    selectedInstance,
    listing,
  });
}

function listFilesApi(req, res) {
  const relPath = String(req.query.path || '');
  const showSystem = req.query.showSystem === '1' || req.query.showSystem === 'true';
  const result = fileManagerService.listDirectory(req.params.name, relPath, { showSystem });
  res.json({ ok: true, ...result });
}

function readFileApi(req, res) {
  const relPath = String(req.query.path || '');
  const file = fileManagerService.readInstanceFile(req.params.name, relPath);
  res.json({ ok: true, file });
}

function writeFileApi(req, res) {
  const { path: relPath, content } = req.body;
  const saved = fileManagerService.writeInstanceFile(req.params.name, relPath, content);
  res.json({ ok: true, file: saved, message: `File "${saved.name}" tersimpan.` });
}

function mkdirApi(req, res) {
  const { path: relPath } = req.body;
  const created = fileManagerService.createDirectory(req.params.name, relPath);
  res.json({ ok: true, directory: created, message: `Folder "${created.name}" dibuat.` });
}

function renameApi(req, res) {
  const { path: relPath, newName } = req.body;
  const renamed = fileManagerService.renameEntry(req.params.name, relPath, newName);
  res.json({ ok: true, ...renamed, message: 'Berhasil mengubah nama.' });
}

function deleteApi(req, res) {
  const relPath = String(req.query.path || req.body?.path || '');
  const result = fileManagerService.deleteEntry(req.params.name, relPath);
  res.json({ ok: true, ...result, message: 'Item berhasil dihapus.' });
}

function uploadFilesApi(req, res) {
  const targetDir = String(req.body.path || '');
  const files = req.files || [];
  if (files.length === 0) {
    return res.status(400).json({ error: 'Tidak ada file yang diunggah.' });
  }
  const saved = files.map((file) =>
    fileManagerService.saveUploadedFile(req.params.name, targetDir, file.originalname, file.path)
  );
  return res.json({
    ok: true,
    files: saved,
    message: `${saved.length} file berhasil diunggah.`,
  });
}

function downloadFileApi(req, res) {
  const relPath = String(req.query.path || '');
  const { targetPath } = fileManagerService.resolveSandboxedPath(req.params.name, relPath);
  res.download(targetPath, path.basename(targetPath));
}

module.exports = {
  showFilesPage,
  listFilesApi,
  readFileApi,
  writeFileApi,
  mkdirApi,
  renameApi,
  deleteApi,
  uploadFilesApi,
  downloadFileApi,
};
