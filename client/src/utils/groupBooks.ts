import type { Book } from '../types/book';

export interface BookGroup {
  key: string;
  representative: Book;
  totalCopies: number;
  availableCopies: Book[];
  borrowedCopies: Book[];
  requestedCopies: Book[];
  returnPendingCopies: Book[];
  copies: Book[];
}

export function getBookGroupKey(book: Book): string {
  const normalizedIsbn = book.isbn?.replace(/[-\s]/g, '').trim().toLowerCase();
  if (normalizedIsbn) {
    return `isbn:${normalizedIsbn}`;
  }

  const normalizedTitle = book.title.trim().toLowerCase();
  const normalizedAuthor = book.author.trim().toLowerCase();
  return `title:${normalizedTitle}|${normalizedAuthor}`;
}

function mergeRepresentative(current: Book, candidate: Book): Book {
  return {
    ...current,
    coverUrl: current.coverUrl || candidate.coverUrl,
    description: current.description || candidate.description,
    genre: current.genre || candidate.genre,
    isbn: current.isbn || candidate.isbn,
  };
}

export function groupBooks(books: Book[]): BookGroup[] {
  const map = new Map<string, BookGroup>();

  for (const book of books) {
    const key = getBookGroupKey(book);
    let group = map.get(key);

    if (!group) {
      group = {
        key,
        representative: book,
        totalCopies: 0,
        availableCopies: [],
        borrowedCopies: [],
        requestedCopies: [],
        returnPendingCopies: [],
        copies: [],
      };
      map.set(key, group);
    } else {
      group.representative = mergeRepresentative(group.representative, book);
    }

    group.copies.push(book);
    group.totalCopies += 1;

    switch (book.status) {
      case 'AVAILABLE':
        group.availableCopies.push(book);
        break;
      case 'BORROWED':
        group.borrowedCopies.push(book);
        break;
      case 'REQUESTED':
        group.requestedCopies.push(book);
        break;
      case 'RETURN_PENDING':
        group.returnPendingCopies.push(book);
        break;
    }
  }

  return Array.from(map.values());
}
