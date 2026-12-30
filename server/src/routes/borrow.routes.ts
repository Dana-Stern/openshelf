import { Router } from 'express';
import {
  approveBorrow,
  createBorrowRequest,
  listBorrows,
  rejectBorrow,
  requestReturn,
  returnBorrow,
} from '../controllers/borrow.controller';
import { authMiddleware } from '../middlewares/auth.middleware';

const router = Router();

router.use(authMiddleware);

router.get('/', listBorrows);
router.post('/request', createBorrowRequest);
router.patch('/:id/approve', approveBorrow);
router.patch('/:id/reject', rejectBorrow);
router.patch('/:id/request-return', requestReturn);
router.patch('/:id/return', returnBorrow);

export default router;
