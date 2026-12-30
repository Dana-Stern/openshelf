import multer from 'multer';
import { AppError } from '../utils/errors';

const COVER_MIME_TYPES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'image/gif',
  'image/heic',
  'image/heif',
]);

const SHELF_MIME_TYPES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
]);

const MAX_FILE_SIZE_BYTES = 10 * 1024 * 1024; // 10 MB

const coverUpload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_FILE_SIZE_BYTES,
    files: 1,
  },
  fileFilter: (_req, file, cb) => {
    if (!COVER_MIME_TYPES.has(file.mimetype.toLowerCase())) {
      cb(
        new AppError(
          400,
          'Please upload a valid image file (JPEG, PNG, WebP, GIF, or HEIC).'
        )
      );
      return;
    }
    cb(null, true);
  },
});

const shelfUpload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_FILE_SIZE_BYTES,
    files: 1,
  },
  fileFilter: (_req, file, cb) => {
    if (!SHELF_MIME_TYPES.has(file.mimetype.toLowerCase())) {
      cb(
        new AppError(
          400,
          'Please upload a valid bookshelf image (JPEG, PNG, or WebP, up to 10 MB).'
        )
      );
      return;
    }
    cb(null, true);
  },
});

export const uploadCoverImage = coverUpload.single('image');
export const uploadShelfImage = shelfUpload.single('image');
