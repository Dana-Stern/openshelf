import { BookStatus, type Book } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { AppError } from '../utils/errors';
import { extractBookFromCoverImage } from './gemini.service';
import {
  enrichBookFromGoogleBooks,
  searchBooks,
  type BookMetadata,
  type EnrichedBookMetadata,
} from './googleBooks.service';

export interface CreateBookInput {
  title?: unknown;
  author?: unknown;
  isbn?: unknown;
  coverUrl?: unknown;
  genre?: unknown;
  description?: unknown;
}

export interface RecognizedBookResult extends EnrichedBookMetadata {
  recognized: {
    title: string;
    author: string;
  };
}

function normalizeOptionalString(value: unknown, maxLength: number, fieldName: string): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string') {
    throw new AppError(400, `${fieldName} must be a string`);
  }
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (trimmed.length > maxLength) {
    throw new AppError(400, `${fieldName} must be at most ${maxLength} characters`);
  }
  return trimmed;
}

function validateCoverUrl(url: string | null): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new AppError(400, 'Cover URL must start with http:// or https://');
    }
    return url;
  } catch (err) {
    if (err instanceof AppError) throw err;
    throw new AppError(400, 'Cover URL must be a valid URL');
  }
}

export async function recognizeBookFromCover(
  file: Express.Multer.File
): Promise<RecognizedBookResult> {
  const recognized = await extractBookFromCoverImage(file.buffer, file.mimetype);
  const enriched = await enrichBookFromGoogleBooks(
    recognized.title,
    recognized.author
  );

  return {
    ...enriched,
    recognized,
  };
}

export async function searchCatalogBooks(query: string): Promise<BookMetadata[]> {
  return searchBooks(query, 8);
}

export async function createBook(
  ownerId: string,
  input: CreateBookInput
): Promise<Book> {
  const title = typeof input.title === 'string' ? input.title.trim() : '';
  const author = typeof input.author === 'string' ? input.author.trim() : '';

  if (!title || title.length > 200) {
    throw new AppError(400, 'Title is required and must be at most 200 characters');
  }

  if (!author || author.length > 200) {
    throw new AppError(400, 'Author is required and must be at most 200 characters');
  }

  const isbn = normalizeOptionalString(input.isbn, 32, 'ISBN');
  const coverUrl = validateCoverUrl(
    normalizeOptionalString(input.coverUrl, 2000, 'Cover URL')
  );
  const genre = normalizeOptionalString(input.genre, 100, 'Genre');
  const description = normalizeOptionalString(input.description, 5000, 'Description');

  return prisma.book.create({
    data: {
      ownerId,
      title,
      author,
      isbn,
      coverUrl,
      genre,
      description,
      status: BookStatus.AVAILABLE,
    },
  });
}

export async function getMyBooks(ownerId: string): Promise<Book[]> {
  return prisma.book.findMany({
    where: { ownerId },
    orderBy: { createdAt: 'desc' },
  });
}

export async function deleteBook(ownerId: string, bookId: string): Promise<void> {
  const trimmedId = bookId.trim();
  if (!trimmedId) {
    throw new AppError(400, 'Book ID is required');
  }

  const book = await prisma.book.findUnique({
    where: { id: trimmedId },
    select: { id: true, ownerId: true },
  });

  if (!book) {
    throw new AppError(404, 'Book not found');
  }

  if (book.ownerId !== ownerId) {
    throw new AppError(403, 'You do not have permission to delete this book');
  }

  await prisma.book.delete({
    where: { id: trimmedId },
  });
}
