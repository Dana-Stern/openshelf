import { Router } from 'express';
import {
  create,
  createBulk,
  getMy,
  recognizeBook,
  recognizeShelf,
  remove,
  search,
} from '../controllers/book.controller';
import { authMiddleware } from '../middlewares/auth.middleware';
import {
  uploadCoverImage,
  uploadShelfImage,
} from '../middlewares/upload.middleware';

const router = Router();

router.use(authMiddleware);

router.get('/search', search);
router.post('/recognize', uploadCoverImage, recognizeBook);
router.post('/recognize-shelf', uploadShelfImage, recognizeShelf);
router.post('/bulk', createBulk);
router.post('/', create);
router.get('/my', getMy);
router.delete('/:id', remove);

export default router;
