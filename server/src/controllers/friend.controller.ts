import type { NextFunction, Request, Response } from 'express';
import {
  getFriendBooks,
  getFriendsOverview,
  respondToFriendRequest,
  sendFriendRequest,
} from '../services/friend.service';
import { AppError } from '../utils/errors';

export async function requestFriend(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    if (!req.user) {
      throw new AppError(401, 'Authentication required');
    }

    const body = (req.body ?? {}) as { addresseeId?: unknown; userId?: unknown };
    const friendship = await sendFriendRequest(
      req.user.id,
      body.addresseeId ?? body.userId
    );
    res.status(201).json({ friendship });
  } catch (err) {
    next(err);
  }
}

export async function respondFriend(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    if (!req.user) {
      throw new AppError(401, 'Authentication required');
    }

    const friendshipId = typeof req.params.id === 'string' ? req.params.id : '';
    const body = (req.body ?? {}) as { action?: unknown; status?: unknown };
    const friendship = await respondToFriendRequest(
      req.user.id,
      friendshipId,
      body.action ?? body.status
    );
    res.status(200).json({ friendship });
  } catch (err) {
    next(err);
  }
}

export async function listFriends(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    if (!req.user) {
      throw new AppError(401, 'Authentication required');
    }

    const overview = await getFriendsOverview(req.user.id);
    res.status(200).json(overview);
  } catch (err) {
    next(err);
  }
}

export async function listFriendBooks(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    if (!req.user) {
      throw new AppError(401, 'Authentication required');
    }

    const friendId =
      typeof req.params.friendId === 'string' ? req.params.friendId : '';
    const result = await getFriendBooks(req.user.id, friendId);
    res.status(200).json(result);
  } catch (err) {
    next(err);
  }
}
