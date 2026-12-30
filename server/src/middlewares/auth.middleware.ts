import type { NextFunction, Request, Response } from 'express';
import { getUserById, verifyToken } from '../services/auth.service';
import { AppError } from '../utils/errors';

export async function authMiddleware(
  req: Request,
  _res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      throw new AppError(401, 'Authentication required');
    }

    const token = authHeader.slice('Bearer '.length).trim();
    if (!token) {
      throw new AppError(401, 'Authentication required');
    }

    const payload = verifyToken(token);
    const user = await getUserById(payload.sub);

    if (!user) {
      throw new AppError(401, 'User account no longer exists');
    }

    req.user = user;
    next();
  } catch (err) {
    next(err);
  }
}
