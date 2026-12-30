import type { Book } from './book';

export type BorrowRequestStatus =
  | 'PENDING'
  | 'APPROVED'
  | 'REJECTED'
  | 'RETURN_PENDING'
  | 'RETURNED';

export interface BorrowParticipant {
  id: string;
  name: string;
  email: string;
}

export interface BorrowRequestItem {
  id: string;
  bookId: string;
  borrowerId: string;
  ownerId: string;
  status: BorrowRequestStatus;
  requestedAt: string;
  updatedAt: string;
  book: Book;
  borrower: BorrowParticipant;
  owner: BorrowParticipant;
}

export interface BorrowsOverview {
  incoming: BorrowRequestItem[];
  outgoing: BorrowRequestItem[];
}
