import { env } from '../config/env';
import { AppError } from '../utils/errors';

interface GoogleBooksIndustryIdentifier {
  type?: string;
  identifier?: string;
}

interface GoogleBooksVolumeInfo {
  title?: string;
  subtitle?: string;
  authors?: string[];
  description?: string;
  categories?: string[];
  industryIdentifiers?: GoogleBooksIndustryIdentifier[];
  imageLinks?: {
    thumbnail?: string;
    smallThumbnail?: string;
  };
}

interface GoogleBooksResponse {
  totalItems?: number;
  items?: Array<{
    volumeInfo?: GoogleBooksVolumeInfo;
  }>;
}

interface OpenLibraryEditionDoc {
  title?: string;
  language?: string[];
  isbn?: string[];
  cover_i?: number;
}

interface OpenLibraryDoc {
  key?: string;
  title?: string;
  author_name?: string[];
  isbn?: string[];
  cover_i?: number;
  subject?: string[];
  first_sentence?: string[];
  editions?: {
    docs?: OpenLibraryEditionDoc[];
  };
}

interface OpenLibrarySearchResponse {
  docs?: OpenLibraryDoc[];
}

interface OpenLibraryWorkResponse {
  description?: string | { value?: string };
  subjects?: string[];
}

type QueryScript = 'hebrew' | 'arabic' | 'cyrillic';

interface QueryLanguageInfo {
  script: QueryScript;
  googleLang: string;
  openLibraryLang: string;
  editionLang: string;
}

export interface BookMetadata {
  title: string;
  author: string;
  isbn: string | null;
  coverUrl: string | null;
  genre: string | null;
  description: string | null;
}

export interface EnrichedBookMetadata extends BookMetadata {
  enriched: boolean;
}

const HEBREW_REGEX = /[\u0590-\u05FF]/;
const ARABIC_REGEX = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF]/;
const CYRILLIC_REGEX = /[\u0400-\u04FF]/;
const ASCII_LATIN_SENTENCE_REGEX = /^[A-Za-z0-9\s.,;:'"?!()\-[\]–—…&/]+$/;

function detectQueryLanguage(query: string): QueryLanguageInfo | null {
  if (HEBREW_REGEX.test(query)) {
    return {
      script: 'hebrew',
      googleLang: 'iw',
      openLibraryLang: 'he',
      editionLang: 'heb',
    };
  }
  if (ARABIC_REGEX.test(query)) {
    return {
      script: 'arabic',
      googleLang: 'ar',
      openLibraryLang: 'ar',
      editionLang: 'ara',
    };
  }
  if (CYRILLIC_REGEX.test(query)) {
    return {
      script: 'cyrillic',
      googleLang: 'ru',
      openLibraryLang: 'ru',
      editionLang: 'rus',
    };
  }
  return null;
}

function pickMatchingSentence(
  sentences: string[] | undefined,
  langInfo: QueryLanguageInfo | null
): string | null {
  if (!sentences?.length) return null;

  if (langInfo?.script === 'hebrew') {
    const match = sentences.find(
      (s) => HEBREW_REGEX.test(s) && !ARABIC_REGEX.test(s)
    );
    return match?.trim() || null;
  }

  if (langInfo?.script === 'arabic') {
    const match = sentences.find((s) => ARABIC_REGEX.test(s));
    return match?.trim() || null;
  }

  if (langInfo?.script === 'cyrillic') {
    const match = sentences.find((s) => CYRILLIC_REGEX.test(s));
    return match?.trim() || null;
  }

  // Default (English / Latin / ISBN): avoid picking random non-Latin/foreign editions
  const englishMatch = sentences.find((s) =>
    ASCII_LATIN_SENTENCE_REGEX.test(s.trim())
  );
  return englishMatch?.trim() || null;
}

function isDescriptionCompatible(
  text: string,
  langInfo: QueryLanguageInfo | null
): boolean {
  if (!langInfo) return true;
  if (langInfo.script === 'hebrew' && ARABIC_REGEX.test(text)) {
    return false;
  }
  return true;
}

function normalizeCoverUrl(url?: string): string | null {
  if (!url) return null;
  return url.replace(/^http:\/\//i, 'https://');
}

function pickIsbn(identifiers?: GoogleBooksIndustryIdentifier[]): string | null {
  if (!identifiers?.length) return null;
  const isbn13 = identifiers.find((id) => id.type === 'ISBN_13')?.identifier;
  if (isbn13) return isbn13;
  const isbn10 = identifiers.find((id) => id.type === 'ISBN_10')?.identifier;
  return isbn10 ?? null;
}

function pickOpenLibraryIsbn(isbns?: string[]): string | null {
  if (!isbns?.length) return null;
  const isbn13 = isbns.find((id) => id.length === 13);
  return isbn13 ?? isbns[0] ?? null;
}

function mapVolumeToBookMetadata(volume: GoogleBooksVolumeInfo): BookMetadata | null {
  const title = volume.title?.trim();
  if (!title) return null;

  return {
    title,
    author: volume.authors?.join(', ').trim() || 'Unknown Author',
    isbn: pickIsbn(volume.industryIdentifiers),
    coverUrl: normalizeCoverUrl(
      volume.imageLinks?.thumbnail ?? volume.imageLinks?.smallThumbnail
    ),
    genre: volume.categories?.[0]?.trim() || null,
    description: volume.description?.trim() || null,
  };
}

async function queryGoogleBooks(
  query: string,
  maxResults = 5,
  langRestrict?: string
): Promise<GoogleBooksVolumeInfo[]> {
  const params = new URLSearchParams({
    q: query,
    maxResults: String(maxResults),
    printType: 'books',
  });

  if (langRestrict) {
    params.set('langRestrict', langRestrict);
  }

  if (env.googleBooksApiKey) {
    params.set('key', env.googleBooksApiKey);
  }

  const response = await fetch(
    `https://www.googleapis.com/books/v1/volumes?${params.toString()}`
  );

  if (!response.ok) {
    throw new Error(`Google Books API returned HTTP ${response.status}`);
  }

  const data = (await response.json()) as GoogleBooksResponse;
  return (data.items ?? [])
    .map((item) => item.volumeInfo)
    .filter((info): info is GoogleBooksVolumeInfo => Boolean(info));
}

function pickBestVolume(volumes: GoogleBooksVolumeInfo[]): GoogleBooksVolumeInfo | null {
  if (!volumes.length) return null;

  let best = volumes[0];
  let bestScore = -1;

  for (const volume of volumes) {
    let score = 0;
    if (volume.imageLinks?.thumbnail || volume.imageLinks?.smallThumbnail) score += 3;
    if (pickIsbn(volume.industryIdentifiers)) score += 2;
    if (volume.description) score += 2;
    if (volume.categories?.length) score += 1;
    if (volume.authors?.length) score += 1;

    if (score > bestScore) {
      best = volume;
      bestScore = score;
    }
  }

  return best;
}

async function searchOpenLibrary(
  query: string,
  limit = 8,
  langInfo: QueryLanguageInfo | null = null
): Promise<BookMetadata[]> {
  const params = new URLSearchParams({
    q: query,
    limit: String(limit),
    fields:
      'key,title,author_name,isbn,cover_i,subject,first_sentence,editions,editions.title,editions.language,editions.cover_i,editions.isbn',
  });

  if (langInfo) {
    params.set('lang', langInfo.openLibraryLang);
  }

  const response = await fetch(
    `https://openlibrary.org/search.json?${params.toString()}`
  );

  if (!response.ok) {
    throw new Error(`Open Library API returned HTTP ${response.status}`);
  }

  const data = (await response.json()) as OpenLibrarySearchResponse;
  const results: BookMetadata[] = [];
  const usedEditionTitles = new Set<string>();

  for (const doc of data.docs ?? []) {
    const baseTitle = doc.title?.trim();
    if (!baseTitle) continue;

    const matchingEdition = langInfo
      ? doc.editions?.docs?.find((ed) =>
          ed.language?.includes(langInfo.editionLang)
        )
      : undefined;

    let title = baseTitle;
    if (matchingEdition?.title?.trim()) {
      const editionTitle = matchingEdition.title.trim();
      const editionMatchesScript =
        (langInfo?.script === 'hebrew' && HEBREW_REGEX.test(editionTitle)) ||
        (langInfo?.script === 'arabic' && ARABIC_REGEX.test(editionTitle)) ||
        (langInfo?.script === 'cyrillic' && CYRILLIC_REGEX.test(editionTitle));

      if (editionMatchesScript && !usedEditionTitles.has(editionTitle)) {
        title = editionTitle;
        usedEditionTitles.add(editionTitle);
      }
    }

    const coverId = matchingEdition?.cover_i ?? doc.cover_i;
    const isbn =
      pickOpenLibraryIsbn(matchingEdition?.isbn) ??
      pickOpenLibraryIsbn(doc.isbn);
    const coverUrl = coverId
      ? `https://covers.openlibrary.org/b/id/${coverId}-L.jpg`
      : null;

    results.push({
      title,
      author: doc.author_name?.join(', ').trim() || 'Unknown Author',
      isbn,
      coverUrl,
      genre: doc.subject?.[0]?.trim() || null,
      description: pickMatchingSentence(doc.first_sentence, langInfo),
    });
  }

  return results;
}

async function enrichFromOpenLibrary(
  extractedTitle: string,
  extractedAuthor: string
): Promise<EnrichedBookMetadata | null> {
  const langInfo = detectQueryLanguage(`${extractedTitle} ${extractedAuthor}`);
  const params = new URLSearchParams({
    limit: '5',
    fields:
      'key,title,author_name,isbn,cover_i,subject,first_sentence,editions,editions.title,editions.language,editions.cover_i,editions.isbn',
  });

  if (extractedTitle) params.set('title', extractedTitle);
  if (extractedAuthor) params.set('author', extractedAuthor);
  if (langInfo) params.set('lang', langInfo.openLibraryLang);

  const response = await fetch(
    `https://openlibrary.org/search.json?${params.toString()}`
  );
  if (!response.ok) return null;

  const data = (await response.json()) as OpenLibrarySearchResponse;
  const docs = data.docs ?? [];
  if (!docs.length) return null;

  const best =
    docs.find((doc) => doc.cover_i && doc.isbn?.length) ??
    docs.find((doc) => doc.cover_i) ??
    docs[0];

  const matchingEdition = langInfo
    ? best.editions?.docs?.find((ed) =>
        ed.language?.includes(langInfo.editionLang)
      )
    : undefined;

  const coverId = matchingEdition?.cover_i ?? best.cover_i;
  const isbn =
    pickOpenLibraryIsbn(matchingEdition?.isbn) ??
    pickOpenLibraryIsbn(best.isbn);
  const coverUrl = coverId
    ? `https://covers.openlibrary.org/b/id/${coverId}-L.jpg`
    : null;

  let description: string | null = pickMatchingSentence(
    best.first_sentence,
    langInfo
  );
  let genre: string | null = best.subject?.[0]?.trim() || null;

  if (best.key) {
    try {
      const workRes = await fetch(`https://openlibrary.org${best.key}.json`);
      if (workRes.ok) {
        const work = (await workRes.json()) as OpenLibraryWorkResponse;
        let workDescription: string | null = null;
        if (typeof work.description === 'string' && work.description.trim()) {
          workDescription = work.description.trim();
        } else if (
          work.description &&
          typeof work.description === 'object' &&
          work.description.value?.trim()
        ) {
          workDescription = work.description.value.trim();
        }
        if (workDescription && isDescriptionCompatible(workDescription, langInfo)) {
          description = workDescription;
        }
        if (!genre && work.subjects?.length) {
          genre = work.subjects[0].trim();
        }
      }
    } catch {
      // Ignore secondary work fetch failure
    }
  }

  return {
    title: matchingEdition?.title?.trim() || best.title?.trim() || extractedTitle,
    author: best.author_name?.join(', ').trim() || extractedAuthor,
    isbn,
    coverUrl,
    genre,
    description,
    enriched: true,
  };
}

export async function searchBooks(
  rawQuery: string,
  limit = 8
): Promise<BookMetadata[]> {
  const query = rawQuery.trim();
  if (!query) {
    return [];
  }

  if (query.length > 200) {
    throw new AppError(400, 'Search query must be at most 200 characters');
  }

  const normalizedIsbn = query.replace(/[-\s]/g, '');
  const isIsbn = /^(?:\d{10}|\d{13})$/.test(normalizedIsbn);
  const googleQuery = isIsbn ? `isbn:${normalizedIsbn}` : query;
  const langInfo = isIsbn ? null : detectQueryLanguage(query);

  try {
    let volumes = await queryGoogleBooks(
      googleQuery,
      limit,
      langInfo?.googleLang
    );
    if (!volumes.length && langInfo) {
      volumes = await queryGoogleBooks(googleQuery, limit);
    }
    return volumes
      .map(mapVolumeToBookMetadata)
      .filter((item): item is BookMetadata => Boolean(item))
      .slice(0, limit);
  } catch (err) {
    console.warn('Google Books search failed; trying Open Library fallback:', err);
  }

  try {
    return await searchOpenLibrary(
      isIsbn ? normalizedIsbn : query,
      limit,
      langInfo
    );
  } catch (err) {
    console.error('Open Library search fallback also failed:', err);
    throw new AppError(
      502,
      'Book search service is temporarily unavailable. Please try again in a moment.'
    );
  }
}

export async function enrichBookFromGoogleBooks(
  extractedTitle: string,
  extractedAuthor: string
): Promise<EnrichedBookMetadata> {
  const fallback: EnrichedBookMetadata = {
    title: extractedTitle,
    author: extractedAuthor,
    isbn: null,
    coverUrl: null,
    genre: null,
    description: null,
    enriched: false,
  };

  const langInfo = detectQueryLanguage(`${extractedTitle} ${extractedAuthor}`);
  const queries: string[] = [];
  if (extractedTitle && extractedAuthor) {
    queries.push(`intitle:${extractedTitle} inauthor:${extractedAuthor}`);
    queries.push(`${extractedTitle} ${extractedAuthor}`);
  } else if (extractedTitle) {
    queries.push(`intitle:${extractedTitle}`);
    queries.push(extractedTitle);
  } else if (extractedAuthor) {
    queries.push(`inauthor:${extractedAuthor}`);
  }

  try {
    for (const query of queries) {
      const volumes = await queryGoogleBooks(query, 5, langInfo?.googleLang);
      const match = pickBestVolume(volumes);
      if (match) {
        return {
          title: match.title?.trim() || extractedTitle,
          author: match.authors?.join(', ').trim() || extractedAuthor,
          isbn: pickIsbn(match.industryIdentifiers),
          coverUrl: normalizeCoverUrl(
            match.imageLinks?.thumbnail ?? match.imageLinks?.smallThumbnail
          ),
          genre: match.categories?.[0]?.trim() || null,
          description: match.description?.trim() || null,
          enriched: true,
        };
      }
    }
  } catch (err) {
    console.warn('Google Books enrichment failed; trying Open Library fallback:', err);
  }

  try {
    const openLibraryMatch = await enrichFromOpenLibrary(
      extractedTitle,
      extractedAuthor
    );
    if (openLibraryMatch) {
      return openLibraryMatch;
    }
  } catch (err) {
    console.warn('Open Library fallback failed; returning Vision result:', err);
  }

  return fallback;
}
