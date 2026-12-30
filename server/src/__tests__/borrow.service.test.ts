import { BookStatus, BorrowRequestStatus } from '@prisma/client';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  approveBorrowRequest,
  markBorrowReturned,
  rejectBorrowRequest,
  requestBorrow,
  requestBorrowReturn,
} from '../services/borrow.service';

const { prismaMock } = vi.hoisted(() => {
  const tx = {
    book: {
      findUnique: vi.fn(),
      updateMany: vi.fn(),
      update: vi.fn(),
    },
    friendship: {
      findFirst: vi.fn(),
    },
    borrowRequest: {
      findUnique: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      findMany: vi.fn(),
    },
  };

  return {
    prismaMock: {
      ...tx,
      $transaction: vi.fn(async (cb: (client: typeof tx) => Promise<unknown>) =>
        cb(tx)
      ),
    },
  };
});

vi.mock('../lib/prisma', () => ({
  prisma: prismaMock,
}));

describe('Borrow service state machine & permissions', () => {
  const ownerId = 'owner-1';
  const borrowerId = 'borrower-1';
  const strangerId = 'stranger-1';
  const bookId = 'book-1';
  const reqId = 'borrow-req-1';

  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('requestBorrow', () => {
    it('succeeds for an AVAILABLE book belonging to an accepted friend', async () => {
      prismaMock.book.findUnique.mockResolvedValue({
        id: bookId,
        ownerId,
        status: BookStatus.AVAILABLE,
      });
      prismaMock.friendship.findFirst.mockResolvedValue({ id: 'fr-1' });
      prismaMock.book.updateMany.mockResolvedValue({ count: 1 });
      prismaMock.borrowRequest.create.mockResolvedValue({
        id: reqId,
        bookId,
        borrowerId,
        ownerId,
        status: BorrowRequestStatus.PENDING,
        book: { id: bookId, title: 'Dune', status: BookStatus.REQUESTED },
      });

      const result = await requestBorrow(borrowerId, bookId);

      expect(prismaMock.book.updateMany).toHaveBeenCalledWith({
        where: { id: bookId, status: BookStatus.AVAILABLE },
        data: { status: BookStatus.REQUESTED },
      });
      expect(prismaMock.borrowRequest.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: {
            bookId,
            borrowerId,
            ownerId,
            status: BorrowRequestStatus.PENDING,
          },
        })
      );
      expect(result.status).toBe(BorrowRequestStatus.PENDING);
      expect(result.book.status).toBe(BookStatus.REQUESTED);
    });

    it('fails with 409 when book is already REQUESTED or BORROWED', async () => {
      prismaMock.book.findUnique.mockResolvedValue({
        id: bookId,
        ownerId,
        status: BookStatus.BORROWED,
      });
      prismaMock.friendship.findFirst.mockResolvedValue({ id: 'fr-1' });
      prismaMock.book.updateMany.mockResolvedValue({ count: 0 });

      await expect(requestBorrow(borrowerId, bookId)).rejects.toMatchObject({
        statusCode: 409,
      });
      expect(prismaMock.borrowRequest.create).not.toHaveBeenCalled();
    });

    it('fails with 403 when requester is not an accepted friend of owner', async () => {
      prismaMock.book.findUnique.mockResolvedValue({
        id: bookId,
        ownerId,
        status: BookStatus.AVAILABLE,
      });
      prismaMock.friendship.findFirst.mockResolvedValue(null);

      await expect(requestBorrow(strangerId, bookId)).rejects.toMatchObject({
        statusCode: 403,
      });
      expect(prismaMock.book.updateMany).not.toHaveBeenCalled();
    });

    it('fails with 400 when owner tries to borrow their own book', async () => {
      prismaMock.book.findUnique.mockResolvedValue({
        id: bookId,
        ownerId,
        status: BookStatus.AVAILABLE,
      });

      await expect(requestBorrow(ownerId, bookId)).rejects.toMatchObject({
        statusCode: 400,
      });
    });
  });

  describe('approveBorrowRequest', () => {
    it('allows only the owner to approve a PENDING request (book -> BORROWED)', async () => {
      prismaMock.borrowRequest.findUnique.mockResolvedValue({
        id: reqId,
        bookId,
        ownerId,
        status: BorrowRequestStatus.PENDING,
      });
      prismaMock.book.update.mockResolvedValue({
        id: bookId,
        status: BookStatus.BORROWED,
      });
      prismaMock.borrowRequest.update.mockResolvedValue({
        id: reqId,
        status: BorrowRequestStatus.APPROVED,
        book: { id: bookId, status: BookStatus.BORROWED },
      });

      const result = await approveBorrowRequest(ownerId, reqId);

      expect(prismaMock.book.update).toHaveBeenCalledWith({
        where: { id: bookId },
        data: { status: BookStatus.BORROWED },
      });
      expect(result.status).toBe(BorrowRequestStatus.APPROVED);
      expect(result.book.status).toBe(BookStatus.BORROWED);
    });

    it('rejects approval by a non-owner with 403', async () => {
      prismaMock.borrowRequest.findUnique.mockResolvedValue({
        id: reqId,
        bookId,
        ownerId,
        status: BorrowRequestStatus.PENDING,
      });

      await expect(approveBorrowRequest(borrowerId, reqId)).rejects.toMatchObject(
        { statusCode: 403 }
      );
      expect(prismaMock.book.update).not.toHaveBeenCalled();
    });
  });

  describe('rejectBorrowRequest', () => {
    it('allows only the owner to reject a PENDING request (book -> AVAILABLE)', async () => {
      prismaMock.borrowRequest.findUnique.mockResolvedValue({
        id: reqId,
        bookId,
        ownerId,
        status: BorrowRequestStatus.PENDING,
      });
      prismaMock.book.update.mockResolvedValue({
        id: bookId,
        status: BookStatus.AVAILABLE,
      });
      prismaMock.borrowRequest.update.mockResolvedValue({
        id: reqId,
        status: BorrowRequestStatus.REJECTED,
        book: { id: bookId, status: BookStatus.AVAILABLE },
      });

      const result = await rejectBorrowRequest(ownerId, reqId);

      expect(prismaMock.book.update).toHaveBeenCalledWith({
        where: { id: bookId },
        data: { status: BookStatus.AVAILABLE },
      });
      expect(result.status).toBe(BorrowRequestStatus.REJECTED);
    });

    it('rejects rejection by a non-owner with 403', async () => {
      prismaMock.borrowRequest.findUnique.mockResolvedValue({
        id: reqId,
        bookId,
        ownerId,
        status: BorrowRequestStatus.PENDING,
      });

      await expect(rejectBorrowRequest(strangerId, reqId)).rejects.toMatchObject(
        { statusCode: 403 }
      );
    });
  });

  describe('requestBorrowReturn & markBorrowReturned', () => {
    it('lets borrower mark APPROVED loan as RETURN_PENDING while keeping book BORROWED', async () => {
      prismaMock.borrowRequest.findUnique.mockResolvedValue({
        id: reqId,
        bookId,
        borrowerId,
        status: BorrowRequestStatus.APPROVED,
      });
      prismaMock.borrowRequest.update.mockResolvedValue({
        id: reqId,
        status: BorrowRequestStatus.RETURN_PENDING,
        book: { id: bookId, status: BookStatus.BORROWED },
      });

      const result = await requestBorrowReturn(borrowerId, reqId);

      expect(prismaMock.book.update).not.toHaveBeenCalled();
      expect(result.status).toBe(BorrowRequestStatus.RETURN_PENDING);
      expect(result.book.status).toBe(BookStatus.BORROWED);
    });

    it('blocks non-borrower from calling requestBorrowReturn with 403', async () => {
      prismaMock.borrowRequest.findUnique.mockResolvedValue({
        id: reqId,
        bookId,
        borrowerId,
        status: BorrowRequestStatus.APPROVED,
      });

      await expect(requestBorrowReturn(ownerId, reqId)).rejects.toMatchObject({
        statusCode: 403,
      });
    });

    it('lets owner confirm return from RETURN_PENDING -> RETURNED & book AVAILABLE', async () => {
      prismaMock.borrowRequest.findUnique.mockResolvedValue({
        id: reqId,
        bookId,
        ownerId,
        status: BorrowRequestStatus.RETURN_PENDING,
      });
      prismaMock.book.update.mockResolvedValue({
        id: bookId,
        status: BookStatus.AVAILABLE,
      });
      prismaMock.borrowRequest.update.mockResolvedValue({
        id: reqId,
        status: BorrowRequestStatus.RETURNED,
        book: { id: bookId, status: BookStatus.AVAILABLE },
      });

      const result = await markBorrowReturned(ownerId, reqId);

      expect(prismaMock.book.update).toHaveBeenCalledWith({
        where: { id: bookId },
        data: { status: BookStatus.AVAILABLE },
      });
      expect(result.status).toBe(BorrowRequestStatus.RETURNED);
      expect(result.book.status).toBe(BookStatus.AVAILABLE);
    });

    it('lets owner directly mark an APPROVED loan as returned -> RETURNED & book AVAILABLE', async () => {
      prismaMock.borrowRequest.findUnique.mockResolvedValue({
        id: reqId,
        bookId,
        ownerId,
        status: BorrowRequestStatus.APPROVED,
      });
      prismaMock.book.update.mockResolvedValue({
        id: bookId,
        status: BookStatus.AVAILABLE,
      });
      prismaMock.borrowRequest.update.mockResolvedValue({
        id: reqId,
        status: BorrowRequestStatus.RETURNED,
        book: { id: bookId, status: BookStatus.AVAILABLE },
      });

      const result = await markBorrowReturned(ownerId, reqId);

      expect(result.status).toBe(BorrowRequestStatus.RETURNED);
      expect(result.book.status).toBe(BookStatus.AVAILABLE);
    });

    it('blocks non-owner from marking a book returned with 403', async () => {
      prismaMock.borrowRequest.findUnique.mockResolvedValue({
        id: reqId,
        bookId,
        ownerId,
        status: BorrowRequestStatus.APPROVED,
      });

      await expect(markBorrowReturned(borrowerId, reqId)).rejects.toMatchObject({
        statusCode: 403,
      });
      expect(prismaMock.book.update).not.toHaveBeenCalled();
    });

    it('blocks marking a PENDING request as returned with 400', async () => {
      prismaMock.borrowRequest.findUnique.mockResolvedValue({
        id: reqId,
        bookId,
        ownerId,
        status: BorrowRequestStatus.PENDING,
      });

      await expect(markBorrowReturned(ownerId, reqId)).rejects.toMatchObject({
        statusCode: 400,
      });
    });
  });

  describe('Full lifecycle transition (AVAILABLE -> REQUESTED -> BORROWED -> AVAILABLE)', () => {
    it('transitions book and borrow request cleanly through every stage', async () => {
      let currentBookStatus: BookStatus = BookStatus.AVAILABLE;
      let currentReqStatus: BorrowRequestStatus = BorrowRequestStatus.PENDING;

      prismaMock.book.findUnique.mockImplementation(async () => ({
        id: bookId,
        ownerId,
        status: currentBookStatus,
      }));
      prismaMock.friendship.findFirst.mockResolvedValue({ id: 'fr-1' });
      prismaMock.book.updateMany.mockImplementation(
        async ({
          where,
          data,
        }: {
          where: { status: BookStatus };
          data: { status: BookStatus };
        }) => {
          if (currentBookStatus !== where.status) return { count: 0 };
          currentBookStatus = data.status;
          return { count: 1 };
        }
      );
      prismaMock.book.update.mockImplementation(
        async ({ data }: { data: { status: BookStatus } }) => {
          currentBookStatus = data.status;
          return { id: bookId, status: currentBookStatus };
        }
      );
      prismaMock.borrowRequest.create.mockImplementation(async () => {
        currentReqStatus = BorrowRequestStatus.PENDING;
        return {
          id: reqId,
          bookId,
          borrowerId,
          ownerId,
          status: currentReqStatus,
          book: { id: bookId, status: currentBookStatus },
        };
      });
      prismaMock.borrowRequest.findUnique.mockImplementation(async () => ({
        id: reqId,
        bookId,
        borrowerId,
        ownerId,
        status: currentReqStatus,
      }));
      prismaMock.borrowRequest.update.mockImplementation(
        async ({ data }: { data: { status: BorrowRequestStatus } }) => {
          currentReqStatus = data.status;
          return {
            id: reqId,
            status: currentReqStatus,
            book: { id: bookId, status: currentBookStatus },
          };
        }
      );

      // 1. AVAILABLE -> REQUESTED
      await requestBorrow(borrowerId, bookId);
      expect(currentBookStatus).toBe(BookStatus.REQUESTED);
      expect(currentReqStatus).toBe(BorrowRequestStatus.PENDING);

      // 2. REQUESTED -> BORROWED
      await approveBorrowRequest(ownerId, reqId);
      expect(currentBookStatus).toBe(BookStatus.BORROWED);
      expect(currentReqStatus).toBe(BorrowRequestStatus.APPROVED);

      // 3. Borrower marks returned -> RETURN_PENDING (book stays BORROWED)
      await requestBorrowReturn(borrowerId, reqId);
      expect(currentBookStatus).toBe(BookStatus.BORROWED);
      expect(currentReqStatus).toBe(BorrowRequestStatus.RETURN_PENDING);

      // 4. Owner confirms return -> RETURNED (book -> AVAILABLE)
      await markBorrowReturned(ownerId, reqId);
      expect(currentBookStatus).toBe(BookStatus.AVAILABLE);
      expect(currentReqStatus).toBe(BorrowRequestStatus.RETURNED);
    });
  });
});
