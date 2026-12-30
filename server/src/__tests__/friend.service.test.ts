import { FriendshipStatus } from '@prisma/client';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  getFriendBooks,
  respondToFriendRequest,
  sendFriendRequest,
} from '../services/friend.service';

const { prismaMock } = vi.hoisted(() => {
  const tx = {
    friendship: {
      findFirst: vi.fn(),
      findUnique: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
    },
  };

  return {
    prismaMock: {
      user: {
        findUnique: vi.fn(),
      },
      book: {
        findMany: vi.fn(),
      },
      friendship: tx.friendship,
      $transaction: vi.fn(async (cb: (client: typeof tx) => Promise<unknown>) =>
        cb(tx)
      ),
    },
  };
});

vi.mock('../lib/prisma', () => ({
  prisma: prismaMock,
}));

describe('Friend service', () => {
  const aliceId = 'alice-1';
  const bobId = 'bob-1';
  const charlieId = 'charlie-1';

  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('sendFriendRequest', () => {
    it('prevents self-requests with 400', async () => {
      await expect(sendFriendRequest(aliceId, aliceId)).rejects.toMatchObject({
        statusCode: 400,
      });
      expect(prismaMock.user.findUnique).not.toHaveBeenCalled();
    });

    it('prevents duplicate outgoing pending requests with 409', async () => {
      prismaMock.user.findUnique.mockResolvedValue({ id: bobId });
      prismaMock.friendship.findFirst.mockResolvedValue({
        id: 'fr-1',
        requesterId: aliceId,
        addresseeId: bobId,
        status: FriendshipStatus.PENDING,
      });

      await expect(sendFriendRequest(aliceId, bobId)).rejects.toMatchObject({
        statusCode: 409,
      });
      expect(prismaMock.friendship.create).not.toHaveBeenCalled();
    });

    it('prevents duplicate reverse pending requests with 409', async () => {
      prismaMock.user.findUnique.mockResolvedValue({ id: bobId });
      prismaMock.friendship.findFirst.mockResolvedValue({
        id: 'fr-1',
        requesterId: bobId,
        addresseeId: aliceId,
        status: FriendshipStatus.PENDING,
      });

      await expect(sendFriendRequest(aliceId, bobId)).rejects.toMatchObject({
        statusCode: 409,
      });
    });

    it('prevents duplicate requests when already accepted friends with 409', async () => {
      prismaMock.user.findUnique.mockResolvedValue({ id: bobId });
      prismaMock.friendship.findFirst.mockResolvedValue({
        id: 'fr-1',
        requesterId: aliceId,
        addresseeId: bobId,
        status: FriendshipStatus.ACCEPTED,
      });

      await expect(sendFriendRequest(aliceId, bobId)).rejects.toMatchObject({
        statusCode: 409,
      });
    });

    it('creates a PENDING friend request when no prior friendship exists', async () => {
      prismaMock.user.findUnique.mockResolvedValue({ id: bobId });
      prismaMock.friendship.findFirst.mockResolvedValue(null);
      prismaMock.friendship.create.mockResolvedValue({
        id: 'fr-new',
        requesterId: aliceId,
        addresseeId: bobId,
        status: FriendshipStatus.PENDING,
      });

      const result = await sendFriendRequest(aliceId, bobId);

      expect(result.status).toBe(FriendshipStatus.PENDING);
      expect(prismaMock.friendship.create).toHaveBeenCalledTimes(1);
    });
  });

  describe('respondToFriendRequest', () => {
    it('blocks non-addressee from accepting or rejecting with 403', async () => {
      prismaMock.friendship.findUnique.mockResolvedValue({
        id: 'fr-1',
        requesterId: aliceId,
        addresseeId: bobId,
        status: FriendshipStatus.PENDING,
      });

      await expect(
        respondToFriendRequest(aliceId, 'fr-1', 'ACCEPT')
      ).rejects.toMatchObject({ statusCode: 403 });

      await expect(
        respondToFriendRequest(charlieId, 'fr-1', 'REJECT')
      ).rejects.toMatchObject({ statusCode: 403 });
    });

    it('allows addressee to accept a PENDING request', async () => {
      prismaMock.friendship.findUnique.mockResolvedValue({
        id: 'fr-1',
        requesterId: aliceId,
        addresseeId: bobId,
        status: FriendshipStatus.PENDING,
      });
      prismaMock.friendship.update.mockResolvedValue({
        id: 'fr-1',
        status: FriendshipStatus.ACCEPTED,
      });

      const result = await respondToFriendRequest(bobId, 'fr-1', 'ACCEPT');
      expect(result.status).toBe(FriendshipStatus.ACCEPTED);
    });
  });

  describe('getFriendBooks', () => {
    it('blocks library access for non-friends with 403', async () => {
      prismaMock.user.findUnique.mockResolvedValue({
        id: bobId,
        name: 'Bob',
        email: 'bob@example.com',
        createdAt: new Date(),
      });
      prismaMock.friendship.findFirst.mockResolvedValue(null);

      await expect(getFriendBooks(charlieId, bobId)).rejects.toMatchObject({
        statusCode: 403,
      });
      expect(prismaMock.book.findMany).not.toHaveBeenCalled();
    });

    it('returns friend profile and books when users are accepted friends', async () => {
      const bobProfile = {
        id: bobId,
        name: 'Bob',
        email: 'bob@example.com',
        createdAt: new Date('2026-01-01T00:00:00.000Z'),
      };
      const bobBooks = [
        { id: 'book-1', ownerId: bobId, title: 'Dune', author: 'Frank Herbert' },
      ];
      prismaMock.user.findUnique.mockResolvedValue(bobProfile);
      prismaMock.friendship.findFirst.mockResolvedValue({ id: 'fr-accepted' });
      prismaMock.book.findMany.mockResolvedValue(bobBooks);

      const result = await getFriendBooks(aliceId, bobId);

      expect(result.friend).toEqual(bobProfile);
      expect(result.books).toEqual(bobBooks);
    });
  });
});
