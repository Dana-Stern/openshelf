import {
  BookStatus,
  BorrowRequestStatus,
  FriendshipStatus,
} from '@prisma/client';
import { prisma } from '../lib/prisma';
import { AppError } from '../utils/errors';

const borrowInclude = {
  book: {
    select: {
      id: true,
      ownerId: true,
      title: true,
      author: true,
      isbn: true,
      coverUrl: true,
      genre: true,
      description: true,
      status: true,
      createdAt: true,
    },
  },
  borrower: {
    select: {
      id: true,
      name: true,
      email: true,
    },
  },
  owner: {
    select: {
      id: true,
      name: true,
      email: true,
    },
  },
} as const;

export async function requestBorrow(borrowerId: string, rawBookId: unknown) {
  const bookId = typeof rawBookId === 'string' ? rawBookId.trim() : '';
  if (!bookId) {
    throw new AppError(400, 'bookId is required');
  }

  return prisma.$transaction(async (tx) => {
    const book = await tx.book.findUnique({
      where: { id: bookId },
      select: { id: true, ownerId: true, status: true },
    });

    if (!book) {
      throw new AppError(404, 'Book not found');
    }

    if (book.ownerId === borrowerId) {
      throw new AppError(400, 'You cannot request to borrow your own book');
    }

    const acceptedFriendship = await tx.friendship.findFirst({
      where: {
        status: FriendshipStatus.ACCEPTED,
        OR: [
          { requesterId: borrowerId, addresseeId: book.ownerId },
          { requesterId: book.ownerId, addresseeId: borrowerId },
        ],
      },
      select: { id: true },
    });

    if (!acceptedFriendship) {
      throw new AppError(
        403,
        'You can only request to borrow books from accepted friends'
      );
    }

    // Atomic state transition: AVAILABLE -> REQUESTED
    const updated = await tx.book.updateMany({
      where: {
        id: bookId,
        status: BookStatus.AVAILABLE,
      },
      data: {
        status: BookStatus.REQUESTED,
      },
    });

    if (updated.count === 0) {
      throw new AppError(
        409,
        'This book is not currently available to borrow'
      );
    }

    return tx.borrowRequest.create({
      data: {
        bookId,
        borrowerId,
        ownerId: book.ownerId,
        status: BorrowRequestStatus.PENDING,
      },
      include: borrowInclude,
    });
  });
}

export async function approveBorrowRequest(
  ownerId: string,
  requestId: string
) {
  const trimmedId = requestId.trim();
  if (!trimmedId) {
    throw new AppError(400, 'Borrow request ID is required');
  }

  return prisma.$transaction(async (tx) => {
    const existing = await tx.borrowRequest.findUnique({
      where: { id: trimmedId },
      select: { id: true, bookId: true, ownerId: true, status: true },
    });

    if (!existing) {
      throw new AppError(404, 'Borrow request not found');
    }

    if (existing.ownerId !== ownerId) {
      throw new AppError(
        403,
        'Only the book owner can approve this borrow request'
      );
    }

    if (existing.status !== BorrowRequestStatus.PENDING) {
      throw new AppError(400, 'Only pending borrow requests can be approved');
    }

    await tx.book.update({
      where: { id: existing.bookId },
      data: { status: BookStatus.BORROWED },
    });

    return tx.borrowRequest.update({
      where: { id: trimmedId },
      data: { status: BorrowRequestStatus.APPROVED },
      include: borrowInclude,
    });
  });
}

export async function rejectBorrowRequest(ownerId: string, requestId: string) {
  const trimmedId = requestId.trim();
  if (!trimmedId) {
    throw new AppError(400, 'Borrow request ID is required');
  }

  return prisma.$transaction(async (tx) => {
    const existing = await tx.borrowRequest.findUnique({
      where: { id: trimmedId },
      select: { id: true, bookId: true, ownerId: true, status: true },
    });

    if (!existing) {
      throw new AppError(404, 'Borrow request not found');
    }

    if (existing.ownerId !== ownerId) {
      throw new AppError(
        403,
        'Only the book owner can reject this borrow request'
      );
    }

    if (existing.status !== BorrowRequestStatus.PENDING) {
      throw new AppError(400, 'Only pending borrow requests can be rejected');
    }

    await tx.book.update({
      where: { id: existing.bookId },
      data: { status: BookStatus.AVAILABLE },
    });

    return tx.borrowRequest.update({
      where: { id: trimmedId },
      data: { status: BorrowRequestStatus.REJECTED },
      include: borrowInclude,
    });
  });
}

export async function requestBorrowReturn(
  borrowerId: string,
  requestId: string
) {
  const trimmedId = requestId.trim();
  if (!trimmedId) {
    throw new AppError(400, 'Borrow request ID is required');
  }

  return prisma.$transaction(async (tx) => {
    const existing = await tx.borrowRequest.findUnique({
      where: { id: trimmedId },
      select: { id: true, bookId: true, borrowerId: true, status: true },
    });

    if (!existing) {
      throw new AppError(404, 'Borrow request not found');
    }

    if (existing.borrowerId !== borrowerId) {
      throw new AppError(
        403,
        'Only the borrower can mark this book as returned'
      );
    }

    if (existing.status !== BorrowRequestStatus.APPROVED) {
      throw new AppError(
        400,
        'Only approved (currently borrowed) books can be marked as returned'
      );
    }

    // Keep Book status as BORROWED until the owner confirms receipt
    return tx.borrowRequest.update({
      where: { id: trimmedId },
      data: { status: BorrowRequestStatus.RETURN_PENDING },
      include: borrowInclude,
    });
  });
}

export async function markBorrowReturned(ownerId: string, requestId: string) {
  const trimmedId = requestId.trim();
  if (!trimmedId) {
    throw new AppError(400, 'Borrow request ID is required');
  }

  return prisma.$transaction(async (tx) => {
    const existing = await tx.borrowRequest.findUnique({
      where: { id: trimmedId },
      select: { id: true, bookId: true, ownerId: true, status: true },
    });

    if (!existing) {
      throw new AppError(404, 'Borrow request not found');
    }

    if (existing.ownerId !== ownerId) {
      throw new AppError(
        403,
        'Only the book owner can mark this book as returned'
      );
    }

    if (
      existing.status !== BorrowRequestStatus.RETURN_PENDING &&
      existing.status !== BorrowRequestStatus.APPROVED
    ) {
      throw new AppError(
        400,
        'Only approved or return-pending borrow requests can be marked as returned'
      );
    }

    await tx.book.update({
      where: { id: existing.bookId },
      data: { status: BookStatus.AVAILABLE },
    });

    return tx.borrowRequest.update({
      where: { id: trimmedId },
      data: { status: BorrowRequestStatus.RETURNED },
      include: borrowInclude,
    });
  });
}

export async function getUserBorrows(userId: string) {
  const [incoming, outgoing] = await Promise.all([
    prisma.borrowRequest.findMany({
      where: { ownerId: userId },
      include: borrowInclude,
      orderBy: [{ updatedAt: 'desc' }, { requestedAt: 'desc' }],
    }),
    prisma.borrowRequest.findMany({
      where: { borrowerId: userId },
      include: borrowInclude,
      orderBy: [{ updatedAt: 'desc' }, { requestedAt: 'desc' }],
    }),
  ]);

  return { incoming, outgoing };
}
