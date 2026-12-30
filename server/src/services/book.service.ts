import { randomUUID } from 'node:crypto';
import { BookStatus, type Book } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { AppError } from '../utils/errors';
import {
  extractBookFromCoverImage,
  extractBooksFromShelfImage,
  type DetectionConfidence,
} from './gemini.service';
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

export interface ShelfRecognizedBook {
  tempId: string;
  title: string;
  author: string;
  isbn: string | null;
  coverUrl: string | null;
  genre: string | null;
  description: string | null;
  confidence: DetectionConfidence;
  matched: boolean;
}

const MAX_BULK_BOOKS = 100;
const ENRICH_BATCH_SIZE = 3;
const ENRICH_ITEM_TIMEOUT_MS = 15000;

function normalizeOptionalString(
  value: unknown,
  maxLength: number,
  fieldName: string
): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string') {
    throw new AppError(400, `${fieldName} must be a string`);
  }
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (trimmed.length > maxLength) {
    throw new AppError(
      400,
      `${fieldName} must be at most ${maxLength} characters`
    );
  }
  return trimmed;
}

function validateCoverUrl(url: string | null): string | null {
  if (!url) return null;
  const normalized = url.replace(/^http:\/\//i, 'https://');
  try {
    const parsed = new URL(normalized);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new AppError(400, 'Cover URL must start with http:// or https://');
    }
    return normalized;
  } catch (err) {
    if (err instanceof AppError) throw err;
    throw new AppError(400, 'Cover URL must be a valid URL');
  }
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`Operation timed out after ${ms}ms`));
    }, ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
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

export async function recognizeBooksFromShelf(
  file: Express.Multer.File
): Promise<ShelfRecognizedBook[]> {
  const detections = await extractBooksFromShelfImage(
    file.buffer,
    file.mimetype
  );

  if (!detections.length) {
    return [];
  }

  // Deduplicate external enrichment lookups for identical copies on the same shelf
  // while still returning a separate entry with its own tempId for each physical copy.
  const uniqueKeys: Array<{ key: string; title: string; author: string }> = [];
  const seenKeys = new Set<string>();
  const keyFor = (title: string, author: string) =>
    `${title.trim().toLowerCase()}|${author.trim().toLowerCase()}`;

  for (const det of detections) {
    const key = keyFor(det.title, det.author);
    if (!seenKeys.has(key)) {
      seenKeys.add(key);
      uniqueKeys.push({ key, title: det.title, author: det.author });
    }
  }

  const enrichedByKey = new Map<string, EnrichedBookMetadata>();

  for (let i = 0; i < uniqueKeys.length; i += ENRICH_BATCH_SIZE) {
    const batch = uniqueKeys.slice(i, i + ENRICH_BATCH_SIZE);
    const settled = await Promise.allSettled(
      batch.map((item) =>
        withTimeout(
          enrichBookFromGoogleBooks(item.title, item.author, { fast: true }),
          ENRICH_ITEM_TIMEOUT_MS
        )
      )
    );

    settled.forEach((outcome, idx) => {
      const item = batch[idx];
      if (outcome.status === 'fulfilled') {
        enrichedByKey.set(item.key, outcome.value);
      } else {
        enrichedByKey.set(item.key, {
          title: item.title,
          author: item.author,
          isbn: null,
          coverUrl: null,
          genre: null,
          description: null,
          enriched: false,
        });
      }
    });
  }

  return detections.map((det) => {
    const key = keyFor(det.title, det.author);
    const enriched = enrichedByKey.get(key);

    if (enriched && enriched.enriched) {
      return {
        tempId: randomUUID(),
        title: enriched.title || det.title,
        author: enriched.author || det.author,
        isbn: enriched.isbn,
        coverUrl: enriched.coverUrl,
        genre: enriched.genre,
        description: enriched.description,
        confidence: det.confidence,
        matched: true,
      };
    }

    return {
      tempId: randomUUID(),
      title: det.title,
      author: det.author,
      isbn: null,
      coverUrl: null,
      genre: null,
      description: null,
      confidence: det.confidence,
      matched: false,
    };
  });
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
    throw new AppError(
      400,
      'Title is required and must be at most 200 characters'
    );
  }

  if (!author || author.length > 200) {
    throw new AppError(
      400,
      'Author is required and must be at most 200 characters'
    );
  }

  const isbn = normalizeOptionalString(input.isbn, 32, 'ISBN');
  const coverUrl = validateCoverUrl(
    normalizeOptionalString(input.coverUrl, 2000, 'Cover URL')
  );
  const genre = normalizeOptionalString(input.genre, 100, 'Genre');
  const description = normalizeOptionalString(
    input.description,
    5000,
    'Description'
  );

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

export async function createBooksBulk(
  ownerId: string,
  rawBooks: unknown
): Promise<Book[]> {
  if (!Array.isArray(rawBooks) || rawBooks.length === 0) {
    throw new AppError(400, 'Please provide a non-empty list of books to save');
  }

  if (rawBooks.length > MAX_BULK_BOOKS) {
    throw new AppError(
      400,
      `You can save at most ${MAX_BULK_BOOKS} books in a single request`
    );
  }

  const sanitized = rawBooks.map((rawItem, index) => {
    if (!rawItem || typeof rawItem !== 'object') {
      throw new AppError(400, `Book at index ${index} must be an object`);
    }

    const input = rawItem as CreateBookInput;
    const title = typeof input.title === 'string' ? input.title.trim() : '';
    if (!title || title.length > 200) {
      throw new AppError(
        400,
        `Book #${index + 1}: Title is required and must be at most 200 characters`
      );
    }

    const rawAuthor =
      typeof input.author === 'string' ? input.author.trim() : '';
    if (rawAuthor.length > 200) {
      throw new AppError(
        400,
        `Book #${index + 1}: Author must be at most 200 characters`
      );
    }
    const author = rawAuthor || 'Unknown Author';

    const isbn = normalizeOptionalString(input.isbn, 32, `Book #${index + 1} ISBN`);
    const coverUrl = validateCoverUrl(
      normalizeOptionalString(input.coverUrl, 2000, `Book #${index + 1} Cover URL`)
    );
    const genre = normalizeOptionalString(
      input.genre,
      100,
      `Book #${index + 1} Genre`
    );
    const description = normalizeOptionalString(
      input.description,
      5000,
      `Book #${index + 1} Description`
    );

    return {
      ownerId,
      title,
      author,
      isbn,
      coverUrl,
      genre,
      description,
      status: BookStatus.AVAILABLE,
    };
  });

  return prisma.$transaction(async (tx) => {
    const created: Book[] = [];
    for (const data of sanitized) {
      const book = await tx.book.create({ data });
      created.push(book);
    }
    return created;
  });
}

export async function getMyBooks(ownerId: string): Promise<Book[]> {
  return prisma.book.findMany({
    where: { ownerId },
    orderBy: { createdAt: 'desc' },
  });
}

export async function deleteBook(
  ownerId: string,
  bookId: string
): Promise<void> {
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
