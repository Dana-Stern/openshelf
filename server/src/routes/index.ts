import { Router } from 'express';
import authRoutes from './auth.routes';
import bookRoutes from './book.routes';
import borrowRoutes from './borrow.routes';
import friendRoutes from './friend.routes';
import healthRoutes from './health.routes';
import userRoutes from './user.routes';

const router = Router();

router.use('/health', healthRoutes);
router.use('/auth', authRoutes);
router.use('/books', bookRoutes);
router.use('/users', userRoutes);
router.use('/friends', friendRoutes);
router.use('/borrows', borrowRoutes);

export default router;
