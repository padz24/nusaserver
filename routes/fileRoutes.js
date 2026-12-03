const fs = require('fs');
const path = require('path');
const express = require('express');
const multer = require('multer');
const fileController = require('../controllers/fileController');
const { DATA_DIR } = require('../config/env');
const { requireAuth } = require('../middleware/authMiddleware');
const { asyncHandler } = require('../middleware/validateMiddleware');

const uploadTmpDir = path.join(DATA_DIR, 'tmp-uploads');
fs.mkdirSync(uploadTmpDir, { recursive: true });

const upload = multer({
  dest: uploadTmpDir,
  limits: {
    fileSize: 50 * 1024 * 1024, // 50 MB max per file
    files: 20,
  },
});

const router = express.Router();
router.use(requireAuth);

router.get('/files', asyncHandler(fileController.showFilesPage));
router.get('/api/instances/:name/files', asyncHandler(fileController.listFilesApi));
router.get('/api/instances/:name/files/content', asyncHandler(fileController.readFileApi));
router.put('/api/instances/:name/files/content', asyncHandler(fileController.writeFileApi));
router.post('/api/instances/:name/files/mkdir', asyncHandler(fileController.mkdirApi));
router.post('/api/instances/:name/files/rename', asyncHandler(fileController.renameApi));
router.delete('/api/instances/:name/files', asyncHandler(fileController.deleteApi));
router.post(
  '/api/instances/:name/files/upload',
  upload.array('files', 20),
  asyncHandler(fileController.uploadFilesApi)
);
router.get('/api/instances/:name/files/download', asyncHandler(fileController.downloadFileApi));

module.exports = router;
