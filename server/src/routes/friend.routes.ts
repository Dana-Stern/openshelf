import { Router } from 'express';
import {
  listFriendBooks,
  listFriends,
  requestFriend,
  respondFriend,
} from '../controllers/friend.controller';
import { authMiddleware } from '../middlewares/auth.middleware';

const router = Router();

router.use(authMiddleware);

router.get('/', listFriends);
router.post('/request', requestFriend);
router.patch('/:id/respond', respondFriend);
router.get('/:friendId/books', listFriendBooks);

export default router;
