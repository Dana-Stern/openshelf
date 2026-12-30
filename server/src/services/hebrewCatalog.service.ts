import { env } from '../config/env';
import type { BookMetadata, EnrichedBookMetadata, MatchScore } from './googleBooks.service';
import {
  fetchSimaniaBookDetails,
  searchLocCatalog,
  searchSimaniaCatalogWithIds,
  type SimaniaBookCandidate,
} from './simaniaCatalog.service';

const WIKIMEDIA_HEADERS = {
  'User-Agent': 'OpenShelf/1.0 (https://github.com/openshelf; Home Library App)',
  Accept: 'application/json',
};

const HEBREW_REGEX = /[\u0590-\u05FF]/;

// Wikidata P31 (instance of) values representing books / literary works
const BOOK_INSTANCE_IDS = new Set([
  'Q7725634', // literary work
  'Q571', // book
  'Q47461344', // written work
  'Q8261', // novel
  'Q3331189', // version, edition, or translation
  'Q49084', // short story
  'Q17518461', // poetry collection
  'Q1279564', // short story collection
  'Q4184', // autobiography
  'Q36279', // biography
  'Q19798645', // non-fiction book
  'Q20540385', // children's book
  'Q25379', // play
  'Q192782', // novella
  'Q725377', // comic book
  'Q8274', // manga
  'Q21198342', // manga series
  'Q8253', // fiction
]);

// Wikidata P31 values that are definitely NOT standalone books
const NON_BOOK_INSTANCE_IDS = new Set([
  'Q5', // human
  'Q11424', // film
  'Q5398426', // television series
  'Q7889', // video game
  'Q482994', // album
  'Q215380', // musical group
  'Q515', // city
  'Q2085381', // publisher
  'Q277759', // book series / publishing imprint (unless clearly a book series with author)
]);

interface WikiPage {
  pageid?: number;
  index?: number;
  title?: string;
  extract?: string;
  thumbnail?: {
    source?: string;
  };
  pageprops?: {
    wikibase_item?: string;
  };
  categories?: Array<{
    title?: string;
  }>;
}

interface WikiSearchResponse {
  query?: {
    pages?: Record<string, WikiPage>;
  };
}

interface WikidataClaim {
  rank?: 'preferred' | 'normal' | 'deprecated';
  mainsnak?: {
    datavalue?: {
      value?: string | { id?: string };
    };
  };
}

interface WikidataEntity {
  labels?: {
    he?: { value?: string };
    en?: { value?: string };
  };
  claims?: {
    P31?: WikidataClaim[];
    P50?: WikidataClaim[];
    P136?: WikidataClaim[];
    P212?: WikidataClaim[];
    P957?: WikidataClaim[];
  };
}

interface WikidataEntitiesPayload {
  entities?: Record<string, WikidataEntity>;
}

let wikimediaRateLimitedUntil = 0;

function extractClaimEntityIds(claims?: WikidataClaim[]): string[] {
  if (!claims?.length) return [];
  const active = claims.filter((c) => c.rank !== 'deprecated');
  const preferred = active.filter((c) => c.rank === 'preferred');
  const chosen = preferred.length > 0 ? preferred : active;
  return chosen
    .map((c) => {
      const val = c.mainsnak?.datavalue?.value;
      return typeof val === 'object' && val?.id ? val.id : null;
    })
    .filter((id): id is string => Boolean(id));
}

function extractClaimString(claims?: WikidataClaim[]): string | null {
  if (!claims?.length) return null;
  const active = claims.filter((c) => c.rank !== 'deprecated');
  const preferred = active.filter((c) => c.rank === 'preferred');
  const chosen = preferred.length > 0 ? preferred : active;
  for (const c of chosen) {
    const val = c.mainsnak?.datavalue?.value;
    if (typeof val === 'string' && val.trim()) {
      return val.trim();
    }
  }
  return null;
}

function cleanWikiBookTitle(rawTitle: string): string {
  return rawTitle
    .replace(
      /\s*\((?:ספר|רומן|נובלה|סדרת ספרים|ספר ילדים|ספר עיון|מחזה|שיר|אוטוביוגרפיה|ביוגרפיה)\)\s*$/u,
      ''
    )
    .trim();
}

function isUsableCoverUrl(url?: string): string | null {
  if (!url) return null;
  const normalized = url.replace(/^http:\/\//i, 'https://');
  // Skip generic Wikipedia icons / SVG placeholders
  if (/\.svg(?:\.png)?(?:$|\?)/i.test(normalized)) return null;
  if (/Disambig|Question_book|Flag_of_|Commons-logo|Wiki_letter/i.test(normalized)) {
    return null;
  }
  return normalized;
}

const HEBREW_WIKI_GENRE_RULES: Array<{ pattern: RegExp; label: string }> = [
  { pattern: /psychological thriller|מתח פסיכולוגי/i, label: 'Psychological Thriller' },
  { pattern: /thriller|suspense|ספרי מתח|מותחנ/i, label: 'Thriller' },
  { pattern: /science fiction|sci-fi|מדע בדיוני/i, label: 'Science Fiction' },
  { pattern: /fantasy|פנטזיה/i, label: 'Fantasy' },
  { pattern: /detective|mystery|crime|בלש|פשיעה/i, label: 'Mystery' },
  { pattern: /horror|אימה/i, label: 'Horror' },
  { pattern: /dystopia|דיסטופיה/i, label: 'Dystopian' },
  { pattern: /war novel|historical fiction|רומנים היסטוריים|רומן היסטורי|ספרי שואה|ספרי השואה/i, label: 'Historical Fiction' },
  { pattern: /romance|love|רומנטי/i, label: 'Romance' },
  { pattern: /autobiograph|memoir|אוטוביוגרפ/i, label: 'Memoir' },
  { pattern: /biograph|ביוגרפ/i, label: 'Biography' },
  { pattern: /children'?s|ספרי ילדים/i, label: "Children's Fiction" },
  { pattern: /young adult|ספרי נוער/i, label: 'Young Adult Fiction' },
  { pattern: /poetry|שירה|ספרי שירה/i, label: 'Poetry' },
  { pattern: /short stor|קובצי סיפורים|סיפורים קצרים/i, label: 'Short Stories' },
  { pattern: /popularisation of science|popular science|science|ספרי מדע/i, label: 'Science' },
  { pattern: /history|ספרי היסטוריה/i, label: 'History' },
  { pattern: /philosophy|ספרי פילוסופיה/i, label: 'Philosophy' },
  { pattern: /psychology|ספרי פסיכולוגיה/i, label: 'Psychology' },
  { pattern: /humor|satire|comedy|הומור|סאטירה/i, label: 'Humor' },
  { pattern: /drama|tragedy|דרמה/i, label: 'Drama' },
  { pattern: /adventure|הרפתקאות/i, label: 'Adventure' },
  { pattern: /graphic novel|comic|קומיקס/i, label: 'Comics & Graphic Novels' },
  { pattern: /non-?fiction|essay|ספרי עיון/i, label: 'Nonfiction' },
  { pattern: /novel|fiction|רומנים|ספרות יפה|ספרות ישראלית|ספרות עברית/i, label: 'Fiction' },
];

export function pickHebrewWikiGenre(
  wikidataGenresEn: string[],
  hebrewCategories: string[]
): string | null {
  const combined = [...wikidataGenresEn, ...hebrewCategories];
  for (const { pattern, label } of HEBREW_WIKI_GENRE_RULES) {
    if (combined.some((item) => pattern.test(item))) {
      return label;
    }
  }
  return null;
}

async function safeFetchJson<T>(url: string, timeoutMs: number): Promise<T | null> {
  if (Date.now() < wikimediaRateLimitedUntil) {
    return null;
  }

  try {
    const res = await fetch(url, {
      headers: WIKIMEDIA_HEADERS,
      signal: AbortSignal.timeout(timeoutMs),
    });

    if (res.status === 429) {
      wikimediaRateLimitedUntil = Date.now() + 60_000;
      return null;
    }

    if (!res.ok) return null;

    const contentType = res.headers.get('content-type') ?? '';
    if (!contentType.includes('application/json')) {
      // Wikimedia sometimes returns plain-text rate limit warnings with 200/429
      wikimediaRateLimitedUntil = Date.now() + 30_000;
      return null;
    }

    return (await res.json()) as T;
  } catch {
    return null;
  }
}

async function fetchHeWikiPages(
  searchQuery: string,
  limit: number
): Promise<WikiPage[]> {
  const params = new URLSearchParams({
    action: 'query',
    generator: 'search',
    gsrsearch: searchQuery,
    gsrlimit: String(Math.min(Math.max(limit * 2, 10), 20)),
    prop: 'pageimages|extracts|pageprops|categories',
    exintro: '1',
    explaintext: '1',
    exsentences: '3',
    exlimit: 'max',
    pilimit: 'max',
    pithumbsize: '400',
    cllimit: '25',
    format: 'json',
  });

  const searchData = await safeFetchJson<WikiSearchResponse>(
    `https://he.wikipedia.org/w/api.php?${params.toString()}`,
    8000
  );
  if (!searchData?.query?.pages) return [];

  return Object.values(searchData.query.pages).sort(
    (a, b) => (a.index ?? 999) - (b.index ?? 999)
  );
}

async function extractBooksFromWikiPages(
  pages: WikiPage[],
  limit: number
): Promise<BookMetadata[]> {
  if (!pages.length) return [];

  const qids = Array.from(
    new Set(
      pages
        .map((p) => p.pageprops?.wikibase_item)
        .filter((id): id is string => Boolean(id))
    )
  );

  let wdEntities: Record<string, WikidataEntity> = {};
  if (qids.length > 0) {
    const wdData = await safeFetchJson<WikidataEntitiesPayload>(
      `https://www.wikidata.org/w/api.php?action=wbgetentities&ids=${encodeURIComponent(
        qids.join('|')
      )}&props=claims|labels&languages=he|en&format=json`,
      6000
    );
    wdEntities = wdData?.entities ?? {};
  }

  const refQids = new Set<string>();
  const bookCandidates: Array<{
    page: WikiPage;
    entity?: WikidataEntity;
    authorIds: string[];
    genreIds: string[];
    categories: string[];
  }> = [];

  for (const page of pages) {
    const rawTitle = page.title?.trim() ?? '';
    if (!rawTitle) continue;
    if (
      /\((?:סרט|סדרת טלוויזיה|שיר|אלבום|משחק|הצגה|הוצאת ספרים|סופר)\)/u.test(
        rawTitle
      )
    ) {
      continue;
    }

    const qid = page.pageprops?.wikibase_item;
    const entity = qid ? wdEntities[qid] : undefined;
    const p31 = extractClaimEntityIds(entity?.claims?.P31);
    const authorIds = extractClaimEntityIds(entity?.claims?.P50);
    const genreIds = extractClaimEntityIds(entity?.claims?.P136);
    const categories = (page.categories ?? [])
      .map((c) => c.title ?? '')
      .filter(Boolean);

    const isExplicitNonBook = p31.some((id) => NON_BOOK_INSTANCE_IDS.has(id));
    if (isExplicitNonBook && authorIds.length === 0) continue;
    if (p31.some((id) => id === 'Q5' || id === 'Q11424' || id === 'Q5398426')) {
      continue;
    }

    const isBookInstance = p31.some((id) => BOOK_INSTANCE_IDS.has(id));
    const hasBookCategory = categories.some((c) =>
      /^קטגוריה:(?:ספרי |ספרים |רומנים|אוטוביוגרפיות|ביוגרפיות|קובצי סיפורים|ספרות )/u.test(
        c
      )
    );
    const extractLooksLikeBook =
      /(?:הוא ספר|הוא רומן|הוא קובץ סיפורים|היא סדרת ספרים|הוא ספר עיון|הוא ספר ילדים|הוא ספר נוער|ספרו של|ספרה של|ספרו ה)/u.test(
        page.extract ?? ''
      );

    // Require clear book signal AND avoid authorless publishing imprints (like "ספריה לעם")
    const isBook =
      (isBookInstance && (authorIds.length > 0 || extractLooksLikeBook)) ||
      (hasBookCategory && (authorIds.length > 0 || extractLooksLikeBook));

    if (!isBook) continue;

    authorIds.forEach((id) => refQids.add(id));
    genreIds.forEach((id) => refQids.add(id));
    bookCandidates.push({ page, entity, authorIds, genreIds, categories });
  }

  if (!bookCandidates.length) return [];

  let refLabels: Record<string, WikidataEntity> = {};
  if (refQids.size > 0) {
    const refData = await safeFetchJson<WikidataEntitiesPayload>(
      `https://www.wikidata.org/w/api.php?action=wbgetentities&ids=${encodeURIComponent(
        Array.from(refQids).join('|')
      )}&props=labels&languages=he|en&format=json`,
      6000
    );
    refLabels = refData?.entities ?? {};
  }

  return bookCandidates
    .slice(0, limit)
    .map(({ page, entity, authorIds, genreIds, categories }) => {
      const authors = authorIds
        .map(
          (id) =>
            refLabels[id]?.labels?.he?.value?.trim() ||
            refLabels[id]?.labels?.en?.value?.trim()
        )
        .filter((name): name is string => Boolean(name));

      const genreLabelsEn = genreIds
        .map((id) => refLabels[id]?.labels?.en?.value?.trim())
        .filter((g): g is string => Boolean(g));

      const isbn =
        extractClaimString(entity?.claims?.P212)?.replace(/[-\s]/g, '') ??
        extractClaimString(entity?.claims?.P957)?.replace(/[-\s]/g, '') ??
        null;

      const description = page.extract?.trim() || null;

      return {
        title: cleanWikiBookTitle(page.title ?? ''),
        author: authors.join(', ') || 'Unknown Author',
        isbn,
        coverUrl: isUsableCoverUrl(page.thumbnail?.source),
        genre: pickHebrewWikiGenre(genreLabelsEn, categories),
        description,
      };
    });
}

async function fetchHeWikiAuthorCategoryPages(
  authorName: string,
  limit: number
): Promise<WikiPage[]> {
  const cleanAuthor = authorName.trim();
  if (!cleanAuthor || !HEBREW_REGEX.test(cleanAuthor)) return [];

  const params = new URLSearchParams({
    action: 'query',
    generator: 'categorymembers',
    gcmtitle: `קטגוריה:ספרי ${cleanAuthor}`,
    gcmnamespace: '0',
    gcmlimit: String(Math.min(Math.max(limit, 20), 40)),
    prop: 'pageimages|extracts|pageprops|categories',
    exintro: '1',
    explaintext: '1',
    exsentences: '3',
    exlimit: 'max',
    pilimit: 'max',
    pithumbsize: '400',
    cllimit: '25',
    format: 'json',
  });

  const data = await safeFetchJson<WikiSearchResponse>(
    `https://he.wikipedia.org/w/api.php?${params.toString()}`,
    8000
  );
  if (!data?.query?.pages) return [];

  return Object.values(data.query.pages);
}

export async function searchHebrewWikipediaByAuthor(
  rawAuthor: string,
  limit = 25
): Promise<BookMetadata[]> {
  const author = rawAuthor.trim();
  if (!author || !HEBREW_REGEX.test(author)) return [];
  if (Date.now() < wikimediaRateLimitedUntil) return [];

  // 1. Check dedicated Hebrew Wikipedia author bibliography category ("קטגוריה:ספרי <author>")
  const categoryPages = await fetchHeWikiAuthorCategoryPages(author, limit);
  if (categoryPages.length > 0) {
    const categoryBooks = await extractBooksFromWikiPages(categoryPages, limit);
    if (categoryBooks.length > 0) {
      return categoryBooks;
    }
  }

  // 2. Fallback to text search for author + "ספר"
  return searchHebrewWikipediaCatalog(`${author} ספר`, Math.min(limit, 12));
}

export async function searchHebrewWikipediaCatalog(
  rawQuery: string,
  limit = 6
): Promise<BookMetadata[]> {
  const query = rawQuery.trim();
  if (!query || !HEBREW_REGEX.test(query)) return [];
  if (Date.now() < wikimediaRateLimitedUntil) return [];

  // 1. Direct query finds exact book titles cleanly; in parallel check if query is an author with a bibliography category
  const wordCount = query.split(/\s+/).length;
  const [directPages, authorCategoryPages] = await Promise.all([
    fetchHeWikiPages(query, limit),
    wordCount >= 2 && wordCount <= 3
      ? fetchHeWikiAuthorCategoryPages(query, limit)
      : Promise.resolve([]),
  ]);

  const combinedPages = [...authorCategoryPages, ...directPages];
  const dedupedPages = Array.from(
    new Map(
      combinedPages
        .filter((p) => p.pageid !== undefined)
        .map((p) => [p.pageid, p])
    ).values()
  );

  const directBooks = await extractBooksFromWikiPages(dedupedPages, limit);
  if (directBooks.length > 0) {
    return directBooks;
  }

  // 2. If generic terms matched non-book articles, retry narrowed with "ספר"
  const narrowedPages = await fetchHeWikiPages(`${query} ספר`, limit);
  return extractBooksFromWikiPages(narrowedPages, limit);
}

// Optional National Library of Israel (NLI) Search API integration (enabled when NLI_API_KEY is set)
interface NliRecord {
  title?: string | string[];
  creator?: string | string[];
  author?: string | string[];
  isbn?: string | string[];
  subject?: string | string[];
  description?: string | string[];
  'http://purl.org/dc/elements/1.1/title'?: Array<{ '@value'?: string }>;
  'http://purl.org/dc/elements/1.1/creator'?: Array<{ '@value'?: string }>;
  'http://purl.org/dc/elements/1.1/subject'?: Array<{ '@value'?: string }>;
  'http://purl.org/dc/elements/1.1/description'?: Array<{ '@value'?: string }>;
  'http://purl.org/dc/elements/1.1/identifier'?: Array<{ '@value'?: string }>;
}

function extractNliField(
  record: NliRecord,
  plainKey: 'title' | 'creator' | 'author' | 'isbn' | 'subject' | 'description',
  dcKey?: keyof NliRecord
): string[] {
  const results: string[] = [];
  const plain = record[plainKey];
  if (typeof plain === 'string' && plain.trim()) {
    results.push(plain.trim());
  } else if (Array.isArray(plain)) {
    for (const v of plain) {
      if (typeof v === 'string' && v.trim()) results.push(v.trim());
    }
  }
  if (dcKey && Array.isArray(record[dcKey])) {
    for (const item of record[dcKey] as Array<{ '@value'?: string }>) {
      if (item?.['@value']?.trim()) results.push(item['@value'].trim());
    }
  }
  return results;
}

export async function searchNliCatalog(
  rawQuery: string,
  limit = 6
): Promise<BookMetadata[]> {
  const apiKey = env.nliApiKey?.trim();
  const query = rawQuery.trim();
  if (!apiKey || !query) return [];

  try {
    const params = new URLSearchParams({
      api_key: apiKey,
      query: `any,contains,${query}`,
      material_type: 'books',
      output_format: 'json',
      items_per_page: String(limit),
    });

    const res = await fetch(
      `https://api.nli.org.il/openlibrary/search?${params.toString()}`,
      {
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(8000),
      }
    );
    if (!res.ok) return [];

    const payload = (await res.json()) as NliRecord[] | { records?: NliRecord[] };
    const records = Array.isArray(payload) ? payload : payload.records ?? [];
    const books: BookMetadata[] = [];

    for (const rec of records) {
      const titles = extractNliField(
        rec,
        'title',
        'http://purl.org/dc/elements/1.1/title'
      );
      const rawTitle = titles[0]?.replace(/\s*\/\s*.*$/, '').trim();
      if (!rawTitle) continue;

      const creators = [
        ...extractNliField(rec, 'creator', 'http://purl.org/dc/elements/1.1/creator'),
        ...extractNliField(rec, 'author'),
      ];
      const author =
        creators[0]?.replace(/\s*\d{4}-\d{0,4}.*$/, '').trim() ||
        'Unknown Author';

      const idValues = [
        ...extractNliField(rec, 'isbn'),
        ...extractNliField(
          rec,
          'isbn',
          'http://purl.org/dc/elements/1.1/identifier'
        ),
      ];
      const isbnMatch = idValues
        .map((v) => v.replace(/[-\s]/g, '').match(/\b(97[89]\d{10}|\d{9}[\dX])\b/)?.[1])
        .find(Boolean);
      const isbn = isbnMatch ?? null;

      const subjects = extractNliField(
        rec,
        'subject',
        'http://purl.org/dc/elements/1.1/subject'
      );
      const descriptions = extractNliField(
        rec,
        'description',
        'http://purl.org/dc/elements/1.1/description'
      );

      books.push({
        title: rawTitle,
        author,
        isbn,
        coverUrl: isbn
          ? `https://covers.openlibrary.org/b/isbn/${isbn}-L.jpg?default=false`
          : null,
        genre: pickHebrewWikiGenre(subjects, subjects),
        description: descriptions[0] ?? null,
      });
    }

    return books.slice(0, limit);
  } catch {
    return [];
  }
}

export async function enrichFromHebrewCatalogs(params: {
  extractedTitle: string;
  extractedAuthor: string;
  scoreBookCandidate: (args: {
    candidateTitles: string[];
    candidateAuthor: string;
    extractedTitle: string;
    extractedAuthor: string;
    alternateAuthor?: string | null;
    hasCover?: boolean;
    hasIsbn?: boolean;
  }) => MatchScore;
  isAcceptableMatch: (
    score: MatchScore,
    hasTitle: boolean,
    hasAuthor: boolean
  ) => boolean;
}): Promise<EnrichedBookMetadata | null> {
  const {
    extractedTitle,
    extractedAuthor,
    scoreBookCandidate,
    isAcceptableMatch,
  } = params;

  if (!HEBREW_REGEX.test(extractedTitle) && !HEBREW_REGEX.test(extractedAuthor)) {
    return null;
  }

  const candidatePool: SimaniaBookCandidate[] = [];
  const seen = new Set<string>();
  const addCandidates = (
    items: BookMetadata[],
    simaniaItems?: SimaniaBookCandidate[]
  ) => {
    for (const item of items) {
      const key = `${item.title.toLowerCase()}|${item.author.toLowerCase()}`;
      if (!seen.has(key)) {
        seen.add(key);
        candidatePool.push({ book: item, simaniaId: null });
      }
    }
    for (const cand of simaniaItems ?? []) {
      const key = `${cand.book.title.toLowerCase()}|${cand.book.author.toLowerCase()}`;
      if (!seen.has(key)) {
        seen.add(key);
        candidatePool.push(cand);
      }
    }
  };

  const evaluatePool = () => {
    let bestCandidate: SimaniaBookCandidate | null = null;
    let bestScore: MatchScore = { total: -1, titleScore: 0, authorScore: 0 };

    for (const cand of candidatePool) {
      const item = cand.book;
      const score = scoreBookCandidate({
        candidateTitles: [item.title],
        candidateAuthor: item.author === 'Unknown Author' ? '' : item.author,
        extractedTitle,
        extractedAuthor,
        hasCover: Boolean(item.coverUrl),
        hasIsbn: Boolean(item.isbn),
      });

      if (score.total > bestScore.total) {
        bestScore = score;
        bestCandidate = cand;
      }
    }

    return { bestCandidate, bestScore };
  };

  // Phase 1: Search by title only across Simania + Hebrew Wikipedia + Library of Congress (+ NLI if configured)
  if (extractedTitle) {
    const [simaniaByTitle, wikiByTitle, locByTitle, nliByTitle] =
      await Promise.allSettled([
        searchSimaniaCatalogWithIds(extractedTitle, 6),
        searchHebrewWikipediaCatalog(extractedTitle, 6),
        searchLocCatalog(extractedTitle, 6),
        searchNliCatalog(extractedTitle, 6),
      ]);
    if (simaniaByTitle.status === 'fulfilled') {
      addCandidates([], simaniaByTitle.value);
    }
    if (wikiByTitle.status === 'fulfilled') addCandidates(wikiByTitle.value);
    if (locByTitle.status === 'fulfilled') addCandidates(locByTitle.value);
    if (nliByTitle.status === 'fulfilled') addCandidates(nliByTitle.value);
  }

  let { bestCandidate, bestScore } = evaluatePool();
  const isStrongTitleMatch =
    bestCandidate !== null &&
    bestScore.titleScore >= 0.72 &&
    (!extractedAuthor || bestScore.authorScore >= 0.45);

  // Phase 2: If title had an OCR typo, search by author across Simania + Hebrew Wikipedia + LOC + NLI
  if (!isStrongTitleMatch && extractedAuthor) {
    const [simaniaByAuthor, wikiByAuthor, locByAuthor, nliByAuthor] =
      await Promise.allSettled([
        searchSimaniaCatalogWithIds(extractedAuthor, 12, extractedAuthor),
        searchHebrewWikipediaByAuthor(extractedAuthor, 30),
        searchLocCatalog(extractedAuthor, 8),
        searchNliCatalog(extractedAuthor, 10),
      ]);
    if (simaniaByAuthor.status === 'fulfilled') {
      addCandidates([], simaniaByAuthor.value);
    }
    if (wikiByAuthor.status === 'fulfilled') addCandidates(wikiByAuthor.value);
    if (locByAuthor.status === 'fulfilled') addCandidates(locByAuthor.value);
    if (nliByAuthor.status === 'fulfilled') addCandidates(nliByAuthor.value);
    ({ bestCandidate, bestScore } = evaluatePool());
  }

  // Phase 3: Combined title + author query
  if (
    (!bestCandidate ||
      !isAcceptableMatch(
        bestScore,
        Boolean(extractedTitle),
        Boolean(extractedAuthor)
      )) &&
    extractedTitle &&
    extractedAuthor
  ) {
    const combined = `${extractedTitle} ${extractedAuthor}`;
    const [simaniaCombined, wikiCombined, locCombined, nliCombined] =
      await Promise.allSettled([
        searchSimaniaCatalogWithIds(combined, 6),
        searchHebrewWikipediaCatalog(combined, 6),
        searchLocCatalog(combined, 6),
        searchNliCatalog(combined, 6),
      ]);
    if (simaniaCombined.status === 'fulfilled') {
      addCandidates([], simaniaCombined.value);
    }
    if (wikiCombined.status === 'fulfilled') addCandidates(wikiCombined.value);
    if (locCombined.status === 'fulfilled') addCandidates(locCombined.value);
    if (nliCombined.status === 'fulfilled') addCandidates(nliCombined.value);
    ({ bestCandidate, bestScore } = evaluatePool());
  }

  if (
    !bestCandidate ||
    !isAcceptableMatch(
      bestScore,
      Boolean(extractedTitle),
      Boolean(extractedAuthor)
    )
  ) {
    return null;
  }

  let bestBook = bestCandidate.book;

  // If the best match came from Simania and is missing description/cover/genre, fetch full Simania details
  if (
    bestCandidate.simaniaId &&
    (!bestBook.description || !bestBook.coverUrl || !bestBook.genre)
  ) {
    const detailed = await fetchSimaniaBookDetails(bestCandidate.simaniaId);
    if (detailed) {
      bestBook = {
        title: bestBook.title || detailed.title,
        author:
          bestBook.author !== 'Unknown Author'
            ? bestBook.author
            : detailed.author,
        isbn: bestBook.isbn || detailed.isbn,
        coverUrl: bestBook.coverUrl || detailed.coverUrl,
        genre: bestBook.genre || detailed.genre,
        description: bestBook.description || detailed.description,
      };
    }
  }

  return {
    ...bestBook,
    author:
      bestBook.author === 'Unknown Author' && extractedAuthor
        ? extractedAuthor
        : bestBook.author,
    enriched: true,
  };
}
