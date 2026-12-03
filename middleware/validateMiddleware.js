function sanitizeInstanceName(rawName) {
  const cleaned = String(rawName || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-_]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
  if (!cleaned || cleaned.length < 2 || cleaned.length > 40) {
    throw new Error('Nama instance harus 2-40 karakter (huruf kecil, angka, tanda hubung).');
  }
  return cleaned;
}

function validatePort(portInput) {
  if (portInput === undefined || portInput === null || portInput === '') {
    return null;
  }
  const num = Number(portInput);
  if (!Number.isInteger(num) || num < 1024 || num > 65535) {
    throw new Error('Port harus berupa angka antara 1024 sampai 65535 (non-root userspace).');
  }
  return num;
}

function asyncHandler(fn) {
  return (req, res, next) => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
}

module.exports = {
  sanitizeInstanceName,
  validatePort,
  asyncHandler,
};
