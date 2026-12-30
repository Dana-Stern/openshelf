import type { NextFunction, Request, Response } from 'express';
import { searchUsers } from '../services/user.service';
import { AppError } from '../utils/errors';

export async function search(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    if (!req.user) {
      throw new AppError(401, 'Authentication required');
    }

    const query = typeof req.query.q === 'string' ? req.query.q : '';
    const users = await searchUsers(req.user.id, query);
    res.status(200).json({ users });
  } catch (err) {
    next(err);
  }
}
