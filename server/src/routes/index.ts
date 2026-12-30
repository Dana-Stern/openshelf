import { Router } from 'express';
import authRoutes from './auth.routes';
import bookRoutes from './book.routes';
import healthRoutes from './health.routes';

const router = Router();

router.use('/health', healthRoutes);
router.use('/auth', authRoutes);
router.use('/books', bookRoutes);

export default router;
