import { Router } from 'express';
import {
  create,
  getMy,
  recognizeBook,
  remove,
  search,
} from '../controllers/book.controller';
import { authMiddleware } from '../middlewares/auth.middleware';
import { uploadCoverImage } from '../middlewares/upload.middleware';

const router = Router();

router.use(authMiddleware);

router.get('/search', search);
router.post('/recognize', uploadCoverImage, recognizeBook);
router.post('/', create);
router.get('/my', getMy);
router.delete('/:id', remove);

export default router;
