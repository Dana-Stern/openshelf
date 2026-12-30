import { FriendshipStatus, type Book } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { AppError } from '../utils/errors';

const safeUserSelect = {
  id: true,
  name: true,
  email: true,
  createdAt: true,
} as const;

export interface SafeUser {
  id: string;
  name: string;
  email: string;
  createdAt: Date;
}

export interface FriendWithCount extends SafeUser {
  bookCount: number;
}

export interface FriendListItem {
  friendshipId: string;
  since: Date;
  user: FriendWithCount;
}

export interface FriendRequestItem {
  id: string;
  status: FriendshipStatus;
  createdAt: Date;
  user: SafeUser;
}

export interface FriendsOverview {
  friends: FriendListItem[];
  incomingRequests: FriendRequestItem[];
  outgoingRequests: FriendRequestItem[];
}

export interface FriendLibraryResult {
  friend: SafeUser;
  books: Book[];
}

export async function sendFriendRequest(
  currentUserId: string,
  rawAddresseeId: unknown
) {
  const addresseeId =
    typeof rawAddresseeId === 'string' ? rawAddresseeId.trim() : '';

  if (!addresseeId) {
    throw new AppError(400, 'Target user ID (addresseeId) is required');
  }

  if (addresseeId === currentUserId) {
    throw new AppError(400, 'You cannot send a friend request to yourself');
  }

  const targetUser = await prisma.user.findUnique({
    where: { id: addresseeId },
    select: { id: true },
  });

  if (!targetUser) {
    throw new AppError(404, 'User not found');
  }

  const existing = await prisma.friendship.findFirst({
    where: {
      OR: [
        { requesterId: currentUserId, addresseeId },
        { requesterId: addresseeId, addresseeId: currentUserId },
      ],
    },
  });

  if (existing) {
    if (existing.status === FriendshipStatus.ACCEPTED) {
      throw new AppError(409, 'You are already friends with this user');
    }

    if (existing.status === FriendshipStatus.PENDING) {
      if (existing.requesterId === currentUserId) {
        throw new AppError(409, 'Friend request already sent');
      }
      throw new AppError(
        409,
        'This user has already sent you a friend request. Check your incoming requests to accept it.'
      );
    }

    // Previously REJECTED: replace cleanly with a fresh PENDING request
    return prisma.$transaction(async (tx) => {
      await tx.friendship.delete({ where: { id: existing.id } });
      return tx.friendship.create({
        data: {
          requesterId: currentUserId,
          addresseeId,
          status: FriendshipStatus.PENDING,
        },
        include: {
          requester: { select: safeUserSelect },
          addressee: { select: safeUserSelect },
        },
      });
    });
  }

  return prisma.friendship.create({
    data: {
      requesterId: currentUserId,
      addresseeId,
      status: FriendshipStatus.PENDING,
    },
    include: {
      requester: { select: safeUserSelect },
      addressee: { select: safeUserSelect },
    },
  });
}

function parseRespondStatus(rawAction: unknown): FriendshipStatus {
  const value =
    typeof rawAction === 'string' ? rawAction.trim().toUpperCase() : '';

  if (value === 'ACCEPT' || value === 'ACCEPTED') {
    return FriendshipStatus.ACCEPTED;
  }
  if (value === 'REJECT' || value === 'REJECTED') {
    return FriendshipStatus.REJECTED;
  }

  throw new AppError(
    400,
    'Invalid response action. Expected "ACCEPT" or "REJECT".'
  );
}

export async function respondToFriendRequest(
  currentUserId: string,
  friendshipId: string,
  rawAction: unknown
) {
  const trimmedId = friendshipId.trim();
  if (!trimmedId) {
    throw new AppError(400, 'Friendship ID is required');
  }

  const nextStatus = parseRespondStatus(rawAction);

  const friendship = await prisma.friendship.findUnique({
    where: { id: trimmedId },
  });

  if (!friendship) {
    throw new AppError(404, 'Friend request not found');
  }

  if (friendship.addresseeId !== currentUserId) {
    throw new AppError(
      403,
      'You are not authorized to respond to this friend request'
    );
  }

  if (friendship.status !== FriendshipStatus.PENDING) {
    throw new AppError(
      400,
      'This friend request has already been responded to'
    );
  }

  return prisma.friendship.update({
    where: { id: trimmedId },
    data: { status: nextStatus },
    include: {
      requester: { select: safeUserSelect },
      addressee: { select: safeUserSelect },
    },
  });
}

export async function getFriendsOverview(
  currentUserId: string
): Promise<FriendsOverview> {
  const rows = await prisma.friendship.findMany({
    where: {
      status: { in: [FriendshipStatus.ACCEPTED, FriendshipStatus.PENDING] },
      OR: [
        { requesterId: currentUserId },
        { addresseeId: currentUserId },
      ],
    },
    include: {
      requester: {
        select: {
          ...safeUserSelect,
          _count: { select: { books: true } },
        },
      },
      addressee: {
        select: {
          ...safeUserSelect,
          _count: { select: { books: true } },
        },
      },
    },
    orderBy: { createdAt: 'desc' },
  });

  const friends: FriendListItem[] = [];
  const incomingRequests: FriendRequestItem[] = [];
  const outgoingRequests: FriendRequestItem[] = [];

  for (const row of rows) {
    const isRequester = row.requesterId === currentUserId;
    const other = isRequester ? row.addressee : row.requester;

    if (row.status === FriendshipStatus.ACCEPTED) {
      friends.push({
        friendshipId: row.id,
        since: row.createdAt,
        user: {
          id: other.id,
          name: other.name,
          email: other.email,
          createdAt: other.createdAt,
          bookCount: other._count.books,
        },
      });
    } else if (row.status === FriendshipStatus.PENDING) {
      const requestItem: FriendRequestItem = {
        id: row.id,
        status: row.status,
        createdAt: row.createdAt,
        user: {
          id: other.id,
          name: other.name,
          email: other.email,
          createdAt: other.createdAt,
        },
      };

      if (isRequester) {
        outgoingRequests.push(requestItem);
      } else {
        incomingRequests.push(requestItem);
      }
    }
  }

  return { friends, incomingRequests, outgoingRequests };
}

export async function getFriendBooks(
  currentUserId: string,
  friendId: string
): Promise<FriendLibraryResult> {
  const trimmedFriendId = friendId.trim();
  if (!trimmedFriendId) {
    throw new AppError(400, 'Friend ID is required');
  }

  const friend = await prisma.user.findUnique({
    where: { id: trimmedFriendId },
    select: safeUserSelect,
  });

  if (!friend) {
    throw new AppError(404, 'User not found');
  }

  const acceptedFriendship = await prisma.friendship.findFirst({
    where: {
      status: FriendshipStatus.ACCEPTED,
      OR: [
        { requesterId: currentUserId, addresseeId: trimmedFriendId },
        { requesterId: trimmedFriendId, addresseeId: currentUserId },
      ],
    },
    select: { id: true },
  });

  if (!acceptedFriendship) {
    throw new AppError(
      403,
      'You must be accepted friends with this user to view their library'
    );
  }

  const books = await prisma.book.findMany({
    where: { ownerId: trimmedFriendId },
    orderBy: { createdAt: 'desc' },
  });

  return { friend, books };
}
