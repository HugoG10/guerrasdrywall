const crypto = require('crypto');
const fs = require('fs');
const multer = require('multer');
const config = require('../config');
const { HttpError } = require('../lib/httpError');

function uploader(allowed, maxBytes) {
  const upload = multer({
    storage: multer.diskStorage({
      destination(req, file, cb) {
        fs.mkdirSync(config.uploadsDir, { recursive: true });
        cb(null, config.uploadsDir);
      },
      filename(req, file, cb) {
        const ext = allowed[file.mimetype];
        if (!ext) return cb(new Error('This file type is not allowed.'));
        cb(null, `${crypto.randomBytes(16).toString('hex')}${ext}`);
      },
    }),
    limits: { fileSize: maxBytes, files: 1 },
    fileFilter(req, file, cb) {
      if (!allowed[file.mimetype]) return cb(new Error('This file type is not allowed.'));
      return cb(null, true);
    },
  });
  return (field) => (req, res, next) => {
    upload.single(field)(req, res, (error) => {
      if (!error) return next();
      if (error.code === 'LIMIT_FILE_SIZE') return next(new HttpError(400, 'That file is too large.'));
      return next(new HttpError(400, error.message || 'Upload failed.'));
    });
  };
}

module.exports = {
  logoUpload: uploader({ 'image/png': '.png', 'image/jpeg': '.jpg' }, 2 * 1024 * 1024)('logo'),
  attachmentUpload: uploader({
    'image/png': '.png',
    'image/jpeg': '.jpg',
    'image/webp': '.webp',
    'application/pdf': '.pdf',
  }, 8 * 1024 * 1024)('file'),
  csvUpload: uploader({
    'text/csv': '.csv',
    'application/vnd.ms-excel': '.csv',
    'text/plain': '.csv',
    'application/csv': '.csv',
  }, 5 * 1024 * 1024)('file'),
};
