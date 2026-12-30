export type BookStatus =
  | 'AVAILABLE'
  | 'REQUESTED'
  | 'BORROWED'
  | 'RETURN_PENDING';

export interface Book {
  id: string;
  ownerId: string;
  title: string;
  author: string;
  isbn: string | null;
  coverUrl: string | null;
  genre: string | null;
  description: string | null;
  status: BookStatus;
  createdAt: string;
}

export interface BookSearchResult {
  title: string;
  author: string;
  isbn: string | null;
  coverUrl: string | null;
  genre: string | null;
  description: string | null;
}

export interface RecognizedBook extends BookSearchResult {
  enriched: boolean;
  recognized: {
    title: string;
    author: string;
  };
}

export type DetectionConfidence = 'high' | 'medium' | 'low';

export interface ShelfRecognizedBook extends BookSearchResult {
  tempId: string;
  confidence: DetectionConfidence;
  matched: boolean;
}

export interface CreateBookInput {
  title: string;
  author: string;
  isbn?: string | null;
  coverUrl?: string | null;
  genre?: string | null;
  description?: string | null;
}
