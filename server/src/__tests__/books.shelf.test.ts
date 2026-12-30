import { BookStatus } from '@prisma/client';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createBooksBulk,
  recognizeBooksFromShelf,
} from '../services/book.service';

const { prismaMock, geminiMock, googleBooksMock } = vi.hoisted(() => {
  const tx = {
    book: {
      create: vi.fn(),
    },
  };

  return {
    prismaMock: {
      book: {
        create: vi.fn(),
        findMany: vi.fn(),
        findUnique: vi.fn(),
        delete: vi.fn(),
      },
      $transaction: vi.fn(async (cb: (client: typeof tx) => Promise<unknown>) =>
        cb(tx)
      ),
    },
    geminiMock: {
      extractBookFromCoverImage: vi.fn(),
      extractBooksFromShelfImage: vi.fn(),
    },
    googleBooksMock: {
      enrichBookFromGoogleBooks: vi.fn(),
      searchBooks: vi.fn(),
    },
  };
});

vi.mock('../lib/prisma', () => ({
  prisma: prismaMock,
}));

vi.mock('../services/gemini.service', () => geminiMock);
vi.mock('../services/googleBooks.service', () => googleBooksMock);

describe('Bookshelf scanning & bulk save', () => {
  const fakeFile = {
    buffer: Buffer.from('fake-image-bytes'),
    mimetype: 'image/jpeg',
    originalname: 'shelf.jpg',
    size: 16,
  } as Express.Multer.File;

  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('recognizeBooksFromShelf', () => {
    it('returns an empty array gracefully when no books are detected', async () => {
      geminiMock.extractBooksFromShelfImage.mockResolvedValue([]);

      const result = await recognizeBooksFromShelf(fakeFile);

      expect(result).toEqual([]);
      expect(googleBooksMock.enrichBookFromGoogleBooks).not.toHaveBeenCalled();
    });

    it('enriches detected books, preserves duplicate physical copies with unique tempIds, and handles unmatched items gracefully', async () => {
      geminiMock.extractBooksFromShelfImage.mockResolvedValue([
        { title: 'Dune', author: 'Frank Herbert', confidence: 'high' },
        { title: 'Dune', author: 'Frank Herbert', confidence: 'medium' },
        { title: 'המטופלת השקטה', author: '', confidence: 'low' },
      ]);

      googleBooksMock.enrichBookFromGoogleBooks
        .mockResolvedValueOnce({
          title: 'Dune',
          author: 'Frank Herbert',
          isbn: '9780441172719',
          coverUrl: 'https://example.com/dune.jpg',
          genre: 'Science Fiction',
          description: 'Desert planet Arrakis.',
          enriched: true,
        })
        .mockRejectedValueOnce(new Error('Upstream timeout'));

      const result = await recognizeBooksFromShelf(fakeFile);

      // Deduplicated lookup: only 2 enrichment calls for 3 physical copies
      expect(googleBooksMock.enrichBookFromGoogleBooks).toHaveBeenCalledTimes(2);
      expect(result).toHaveLength(3);

      // Both physical copies of Dune preserved with distinct tempIds
      expect(result[0].title).toBe('Dune');
      expect(result[0].matched).toBe(true);
      expect(result[0].confidence).toBe('high');
      expect(result[1].title).toBe('Dune');
      expect(result[1].matched).toBe(true);
      expect(result[1].confidence).toBe('medium');
      expect(result[0].tempId).not.toBe(result[1].tempId);

      // Failed lookup falls back gracefully without failing the batch
      expect(result[2].title).toBe('המטופלת השקטה');
      expect(result[2].author).toBe('');
      expect(result[2].matched).toBe(false);
      expect(result[2].confidence).toBe('low');
      expect(result[2].coverUrl).toBeNull();
    });
  });

  describe('createBooksBulk', () => {
    it('rejects empty array and >100 items with 400', async () => {
      await expect(createBooksBulk('owner-1', [])).rejects.toMatchObject({
        statusCode: 400,
      });

      const tooMany = Array.from({ length: 101 }, (_, i) => ({
        title: `Book ${i}`,
        author: 'Author',
      }));
      await expect(createBooksBulk('owner-1', tooMany)).rejects.toMatchObject({
        statusCode: 400,
      });
    });

    it('rejects any book missing a title with 400', async () => {
      await expect(
        createBooksBulk('owner-1', [
          { title: 'Valid Book', author: 'Someone' },
          { title: '   ', author: 'Someone' },
        ])
      ).rejects.toMatchObject({ statusCode: 400 });
    });

    it('sanitizes fields, upgrades http cover URLs, and saves atomically in a transaction', async () => {
      let counter = 0;
      prismaMock.$transaction.mockImplementation(async (cb) => {
        const tx = {
          book: {
            create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => ({
              id: `book-${++counter}`,
              ...data,
              createdAt: new Date('2026-01-01T00:00:00.000Z'),
            })),
          },
        };
        return cb(tx);
      });

      const created = await createBooksBulk('owner-1', [
        {
          title: '  Dune  ',
          author: '  Frank Herbert  ',
          isbn: ' 9780441172719 ',
          coverUrl: 'http://books.google.com/cover.jpg',
          genre: ' Science Fiction ',
          description: ' Classic sci-fi ',
        },
        {
          title: 'המטופלת השקטה',
          author: '',
        },
      ]);

      expect(prismaMock.$transaction).toHaveBeenCalledTimes(1);
      expect(created).toHaveLength(2);
      expect(created[0]).toMatchObject({
        ownerId: 'owner-1',
        title: 'Dune',
        author: 'Frank Herbert',
        isbn: '9780441172719',
        coverUrl: 'https://books.google.com/cover.jpg',
        genre: 'Science Fiction',
        description: 'Classic sci-fi',
        status: BookStatus.AVAILABLE,
      });
      expect(created[1]).toMatchObject({
        ownerId: 'owner-1',
        title: 'המטופלת השקטה',
        author: 'Unknown Author',
        status: BookStatus.AVAILABLE,
      });
    });
  });
});
