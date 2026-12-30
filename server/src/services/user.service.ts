import type { FriendshipStatus } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { AppError } from '../utils/errors';

export interface SafeUserSummary {
  id: string;
  name: string;
  email: string;
  createdAt: Date;
}

export interface UserSearchResultItem extends SafeUserSummary {
  friendship: {
    id: string;
    status: FriendshipStatus;
    direction: 'INCOMING' | 'OUTGOING';
  } | null;
}

export async function searchUsers(
  currentUserId: string,
  rawQuery: string
): Promise<UserSearchResultItem[]> {
  const query = rawQuery.trim();
  if (!query) {
    return [];
  }

  if (query.length > 100) {
    throw new AppError(400, 'Search query must be at most 100 characters');
  }

  const users = await prisma.user.findMany({
    where: {
      id: { not: currentUserId },
      OR: [
        { name: { contains: query, mode: 'insensitive' } },
        { email: { contains: query, mode: 'insensitive' } },
      ],
    },
    select: {
      id: true,
      name: true,
      email: true,
      createdAt: true,
    },
    orderBy: { name: 'asc' },
    take: 20,
  });

  if (!users.length) {
    return [];
  }

  const matchedIds = users.map((u) => u.id);

  const friendships = await prisma.friendship.findMany({
    where: {
      OR: [
        { requesterId: currentUserId, addresseeId: { in: matchedIds } },
        { addresseeId: currentUserId, requesterId: { in: matchedIds } },
      ],
    },
    select: {
      id: true,
      requesterId: true,
      addresseeId: true,
      status: true,
    },
  });

  const friendshipByOtherUserId = new Map<
    string,
    { id: string; status: FriendshipStatus; direction: 'INCOMING' | 'OUTGOING' }
  >();

  for (const f of friendships) {
    const isOutgoing = f.requesterId === currentUserId;
    const otherUserId = isOutgoing ? f.addresseeId : f.requesterId;
    friendshipByOtherUserId.set(otherUserId, {
      id: f.id,
      status: f.status,
      direction: isOutgoing ? 'OUTGOING' : 'INCOMING',
    });
  }

  return users.map((user) => ({
    ...user,
    friendship: friendshipByOtherUserId.get(user.id) ?? null,
  }));
}
