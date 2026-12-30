import type { NextFunction, Request, Response } from 'express';
import {
  createBook,
  createBooksBulk,
  deleteBook,
  getMyBooks,
  recognizeBookFromCover,
  recognizeBooksFromShelf,
  searchCatalogBooks,
} from '../services/book.service';
import { AppError } from '../utils/errors';

export async function recognizeBook(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    if (!req.file) {
      throw new AppError(400, 'Please upload a book cover image');
    }

    const book = await recognizeBookFromCover(req.file);
    res.status(200).json({ book });
  } catch (err) {
    next(err);
  }
}

export async function recognizeShelf(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    if (!req.file) {
      throw new AppError(400, 'Please upload a bookshelf image');
    }

    const books = await recognizeBooksFromShelf(req.file);
    res.status(200).json({ books });
  } catch (err) {
    next(err);
  }
}

export async function search(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const query = typeof req.query.q === 'string' ? req.query.q : '';
    const books = await searchCatalogBooks(query);
    res.status(200).json({ books });
  } catch (err) {
    next(err);
  }
}

export async function create(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    if (!req.user) {
      throw new AppError(401, 'Authentication required');
    }

    const book = await createBook(req.user.id, req.body ?? {});
    res.status(201).json({ book });
  } catch (err) {
    next(err);
  }
}

export async function createBulk(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    if (!req.user) {
      throw new AppError(401, 'Authentication required');
    }

    const body = (req.body ?? {}) as { books?: unknown };
    const books = await createBooksBulk(req.user.id, body.books);
    res.status(201).json({ books });
  } catch (err) {
    next(err);
  }
}

export async function getMy(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    if (!req.user) {
      throw new AppError(401, 'Authentication required');
    }

    const books = await getMyBooks(req.user.id);
    res.status(200).json({ books });
  } catch (err) {
    next(err);
  }
}

export async function remove(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    if (!req.user) {
      throw new AppError(401, 'Authentication required');
    }

    const bookId = typeof req.params.id === 'string' ? req.params.id : '';
    await deleteBook(req.user.id, bookId);
    res.status(204).send();
  } catch (err) {
    next(err);
  }
}
