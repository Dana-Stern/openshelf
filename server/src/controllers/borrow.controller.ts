import type { NextFunction, Request, Response } from 'express';
import {
  approveBorrowRequest,
  getUserBorrows,
  markBorrowReturned,
  rejectBorrowRequest,
  requestBorrow,
  requestBorrowReturn,
} from '../services/borrow.service';
import { AppError } from '../utils/errors';

export async function createBorrowRequest(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    if (!req.user) {
      throw new AppError(401, 'Authentication required');
    }

    const body = (req.body ?? {}) as { bookId?: unknown };
    const borrowRequest = await requestBorrow(req.user.id, body.bookId);
    res.status(201).json({ borrowRequest });
  } catch (err) {
    next(err);
  }
}

export async function approveBorrow(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    if (!req.user) {
      throw new AppError(401, 'Authentication required');
    }

    const id = typeof req.params.id === 'string' ? req.params.id : '';
    const borrowRequest = await approveBorrowRequest(req.user.id, id);
    res.status(200).json({ borrowRequest });
  } catch (err) {
    next(err);
  }
}

export async function rejectBorrow(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    if (!req.user) {
      throw new AppError(401, 'Authentication required');
    }

    const id = typeof req.params.id === 'string' ? req.params.id : '';
    const borrowRequest = await rejectBorrowRequest(req.user.id, id);
    res.status(200).json({ borrowRequest });
  } catch (err) {
    next(err);
  }
}

export async function requestReturn(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    if (!req.user) {
      throw new AppError(401, 'Authentication required');
    }

    const id = typeof req.params.id === 'string' ? req.params.id : '';
    const borrowRequest = await requestBorrowReturn(req.user.id, id);
    res.status(200).json({ borrowRequest, book: borrowRequest.book });
  } catch (err) {
    next(err);
  }
}

export async function returnBorrow(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    if (!req.user) {
      throw new AppError(401, 'Authentication required');
    }

    const id = typeof req.params.id === 'string' ? req.params.id : '';
    const borrowRequest = await markBorrowReturned(req.user.id, id);
    res.status(200).json({ borrowRequest, book: borrowRequest.book });
  } catch (err) {
    next(err);
  }
}

export async function listBorrows(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    if (!req.user) {
      throw new AppError(401, 'Authentication required');
    }

    const result = await getUserBorrows(req.user.id);
    res.status(200).json(result);
  } catch (err) {
    next(err);
  }
}
