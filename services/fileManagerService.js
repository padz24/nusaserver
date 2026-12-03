const fs = require('fs');
const path = require('path');
const { INSTANCES_DIR } = require('../config/env');
const { isPathInside } = require('../config/platform');
const { sanitizeInstanceName } = require('../middleware/validateMiddleware');

const MAX_EDITABLE_BYTES = 2 * 1024 * 1024; // 2 MB

const TEXT_EXTENSIONS = new Set([
  '.js', '.mjs', '.cjs', '.ts', '.jsx', '.tsx', '.json', '.ejs', '.html', '.htm',
  '.css', '.scss', '.md', '.txt', '.log', '.env', '.yml', '.yaml', '.toml', '.ini',
  '.conf', '.sh', '.bash', '.ps1', '.psm1', '.psd1', '.bat', '.cmd', '.py', '.sql',
  '.xml', '.svg', '.csv', '.gitignore',
]);

function isLikelyTextFile(filePath, bufferSample = null) {
  const base = path.basename(filePath).toLowerCase();
  if (base === '.env' || base === 'dockerfile' || base === 'makefile' || base.startsWith('.env.')) {
    return true;
  }
  const ext = path.extname(base);
  if (TEXT_EXTENSIONS.has(ext)) return true;
  if (bufferSample) {
    for (let i = 0; i < Math.min(bufferSample.length, 512); i += 1) {
      if (bufferSample[i] === 0) return false;
    }
    return true;
  }
  return false;
}

function resolveSandboxedPath(instanceName, relativePath = '') {
  const safeName = sanitizeInstanceName(instanceName);
  const rootDir = path.resolve(INSTANCES_DIR, safeName);
  if (!fs.existsSync(rootDir)) {
    throw new Error(`Direktori instance "${safeName}" tidak ditemukan.`);
  }
  const realRoot = fs.realpathSync(rootDir);
  const rawRel = String(relativePath || '');
  if (rawRel.includes('\0')) {
    throw new Error('Akses ditolak: path mengandung karakter tidak valid.');
  }
  const cleanedRel = rawRel.replace(/^[/\\]+/, '');
  const candidate = path.resolve(realRoot, cleanedRel);

  if (!isPathInside(realRoot, candidate)) {
    throw new Error('Akses ditolak: path di luar direktori instance.');
  }

  // Also check realpath on deepest existing ancestor to prevent symlink escape
  let probe = candidate;
  while (!fs.existsSync(probe)) {
    const parent = path.dirname(probe);
    if (parent === probe) break;
    probe = parent;
  }
  if (fs.existsSync(probe)) {
    const realProbe = fs.realpathSync(probe);
    if (!isPathInside(realRoot, realProbe)) {
      throw new Error('Akses ditolak: symlink keluar dari direktori instance.');
    }
  }

  return {
    rootDir: realRoot,
    targetPath: candidate,
    relativePath: path.relative(realRoot, candidate).replace(/\\/g, '/'),
  };
}

function listDirectory(instanceName, relativePath = '', options = {}) {
  const { showSystem = false } = options;
  const { rootDir, targetPath, relativePath: normalizedRel } = resolveSandboxedPath(
    instanceName,
    relativePath
  );

  if (!fs.existsSync(targetPath)) {
    throw new Error('Direktori tidak ditemukan.');
  }
  const stat = fs.statSync(targetPath);
  if (!stat.isDirectory()) {
    throw new Error('Path yang diminta bukan direktori.');
  }

  const dirents = fs.readdirSync(targetPath, { withFileTypes: true });
  const entries = [];

  for (const dirent of dirents) {
    if (!showSystem && dirent.name === '.nusaserver') continue;
    const fullPath = path.join(targetPath, dirent.name);
    let itemStat;
    try {
      itemStat = fs.statSync(fullPath);
    } catch (_) {
      continue;
    }

    const isDirectory = dirent.isDirectory();
    const rel = path.relative(rootDir, fullPath).replace(/\\/g, '/');
    entries.push({
      name: dirent.name,
      path: rel,
      isDirectory,
      size: isDirectory ? 0 : itemStat.size,
      modifiedAt: itemStat.mtime.toISOString(),
      isEditable: !isDirectory && itemStat.size <= MAX_EDITABLE_BYTES && isLikelyTextFile(fullPath),
    });
  }

  entries.sort((a, b) => {
    if (a.isDirectory !== b.isDirectory) return a.isDirectory ? -1 : 1;
    return a.name.localeCompare(b.name);
  });

  return {
    currentPath: normalizedRel,
    entries,
  };
}

function readInstanceFile(instanceName, relativePath) {
  const { targetPath, relativePath: normalizedRel } = resolveSandboxedPath(instanceName, relativePath);
  if (!fs.existsSync(targetPath)) {
    throw new Error('File tidak ditemukan.');
  }
  const stat = fs.statSync(targetPath);
  if (stat.isDirectory()) {
    throw new Error('Path adalah direktori, bukan file.');
  }
  if (stat.size > MAX_EDITABLE_BYTES) {
    throw new Error('Ukuran file melebihi batas editor web (2 MB). Gunakan terminal atau unduh file.');
  }

  const buffer = fs.readFileSync(targetPath);
  if (!isLikelyTextFile(targetPath, buffer)) {
    throw new Error('File biner tidak dapat diedit di editor teks browser.');
  }

  return {
    path: normalizedRel,
    name: path.basename(targetPath),
    size: stat.size,
    modifiedAt: stat.mtime.toISOString(),
    content: buffer.toString('utf8'),
  };
}

function writeInstanceFile(instanceName, relativePath, content) {
  if (!relativePath) throw new Error('Nama file tidak boleh kosong.');
  const { targetPath, relativePath: normalizedRel } = resolveSandboxedPath(instanceName, relativePath);
  if (normalizedRel === '' || normalizedRel.startsWith('.nusaserver')) {
    throw new Error('Tidak dapat memodifikasi direktori internal sistem.');
  }

  fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  fs.writeFileSync(targetPath, String(content ?? ''), 'utf8');
  const stat = fs.statSync(targetPath);
  return {
    path: normalizedRel,
    name: path.basename(targetPath),
    size: stat.size,
    modifiedAt: stat.mtime.toISOString(),
  };
}

function createDirectory(instanceName, relativePath) {
  if (!relativePath) throw new Error('Nama folder tidak boleh kosong.');
  const { targetPath, relativePath: normalizedRel } = resolveSandboxedPath(instanceName, relativePath);
  if (normalizedRel === '' || normalizedRel.startsWith('.nusaserver')) {
    throw new Error('Nama folder tidak valid.');
  }
  if (fs.existsSync(targetPath)) {
    throw new Error('Folder atau file dengan nama tersebut sudah ada.');
  }
  fs.mkdirSync(targetPath, { recursive: true });
  return { path: normalizedRel, name: path.basename(targetPath) };
}

function renameEntry(instanceName, relativePath, newName) {
  const safeNewName = path.basename(String(newName || '').trim());
  if (!safeNewName || safeNewName === '.' || safeNewName === '..') {
    throw new Error('Nama baru tidak valid.');
  }
  const { rootDir, targetPath, relativePath: oldRel } = resolveSandboxedPath(instanceName, relativePath);
  if (!oldRel || oldRel.startsWith('.nusaserver')) {
    throw new Error('Item ini tidak dapat diubah namanya.');
  }
  if (!fs.existsSync(targetPath)) {
    throw new Error('Item sumber tidak ditemukan.');
  }
  const nextPath = path.join(path.dirname(targetPath), safeNewName);
  const nextRel = path.relative(rootDir, nextPath).replace(/\\/g, '/');
  if (fs.existsSync(nextPath)) {
    throw new Error(`"${safeNewName}" sudah ada di direktori ini.`);
  }
  fs.renameSync(targetPath, nextPath);
  return { oldPath: oldRel, newPath: nextRel };
}

function deleteEntry(instanceName, relativePath) {
  const { targetPath, relativePath: normalizedRel } = resolveSandboxedPath(instanceName, relativePath);
  if (!normalizedRel || normalizedRel === '.' || normalizedRel.startsWith('.nusaserver')) {
    throw new Error('Direktori akar atau folder sistem tidak boleh dihapus.');
  }
  if (!fs.existsSync(targetPath)) {
    throw new Error('Item tidak ditemukan.');
  }
  fs.rmSync(targetPath, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  return { deletedPath: normalizedRel };
}

function saveUploadedFile(instanceName, targetDirRel, originalName, tempFilePath) {
  const safeFileName = path.basename(String(originalName || 'uploaded.bin').replace(/[\r\n]/g, '_'));
  const combinedRel = targetDirRel ? `${targetDirRel.replace(/[/\\]+$/, '')}/${safeFileName}` : safeFileName;
  const { targetPath, relativePath } = resolveSandboxedPath(instanceName, combinedRel);

  fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  fs.copyFileSync(tempFilePath, targetPath);
  fs.rmSync(tempFilePath, { force: true, maxRetries: 3, retryDelay: 50 });
  const stat = fs.statSync(targetPath);
  return { path: relativePath, name: safeFileName, size: stat.size };
}

module.exports = {
  resolveSandboxedPath,
  listDirectory,
  readInstanceFile,
  writeInstanceFile,
  createDirectory,
  renameEntry,
  deleteEntry,
  saveUploadedFile,
};
