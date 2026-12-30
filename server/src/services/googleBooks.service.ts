import { GoogleGenAI, Type } from '@google/genai';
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
  author_key?: string[];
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

interface OpenLibraryAuthorResponse {
  alternate_names?: string[];
  remote_ids?: {
    wikidata?: string;
  };
}

interface WikidataSearchResponse {
  search?: Array<{
    id?: string;
    description?: string;
  }>;
}

interface WikidataEntitiesResponse {
  entities?: Record<
    string,
    {
      labels?: {
        he?: {
          value?: string;
        };
      };
      sitelinks?: {
        hewiki?: {
          title?: string;
        };
      };
    }
  >;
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
const WIKIDATA_HEADERS = {
  'User-Agent': 'OpenShelf/0.1 (Home Library App)',
};

// In-memory cache: normalized English author name or OL author key -> Hebrew name (or null)
const hebrewAuthorCache = new Map<string, string | null>();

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

async function fetchWikidataHebrewLabels(
  qids: string[]
): Promise<Map<string, string>> {
  const result = new Map<string, string>();
  const uniqueQids = Array.from(new Set(qids.filter(Boolean)));
  if (!uniqueQids.length) return result;

  try {
    const url = `https://www.wikidata.org/w/api.php?action=wbgetentities&ids=${encodeURIComponent(
      uniqueQids.join('|')
    )}&props=labels|sitelinks&languages=he&sitefilter=hewiki&format=json`;
    const response = await fetch(url, {
      headers: WIKIDATA_HEADERS,
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) return result;

    const data = (await response.json()) as WikidataEntitiesResponse;
    for (const qid of uniqueQids) {
      const entity = data.entities?.[qid];
      const rawLabel =
        entity?.labels?.he?.value?.trim() ||
        entity?.sitelinks?.hewiki?.title?.replace(/\s*\([^)]*\)\s*$/, '').trim();
      if (rawLabel && HEBREW_REGEX.test(rawLabel)) {
        result.set(qid, rawLabel);
      }
    }
  } catch {
    // Graceful fallback
  }

  return result;
}

async function transliterateAuthorsToHebrewWithGemini(
  names: string[]
): Promise<Map<string, string>> {
  const resolved = new Map<string, string>();
  if (!names.length || !env.geminiApiKey) return resolved;

  try {
    const ai = new GoogleGenAI({ apiKey: env.geminiApiKey });
    const response = await ai.models.generateContent({
      model: env.geminiModel,
      contents: [
        {
          role: 'user',
          parts: [
            {
              text: `Convert these book author or translator names into their standard Hebrew spelling (as commonly written on Hebrew book covers). Return a JSON array of objects with "original" and "hebrew". Names: ${JSON.stringify(names)}`,
            },
          ],
        },
      ],
      config: {
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              original: { type: Type.STRING },
              hebrew: { type: Type.STRING },
            },
            required: ['original', 'hebrew'],
          },
        },
      },
    });

    const raw = (response.text ?? '')
      .trim()
      .replace(/^```(?:json)?\s*/i, '')
      .replace(/\s*```$/i, '')
      .trim();
    if (!raw) return resolved;

    const parsed = JSON.parse(raw) as Array<{
      original?: string;
      hebrew?: string;
    }>;
    for (const entry of parsed) {
      const orig = entry.original?.trim();
      const heb = entry.hebrew?.trim();
      if (orig && heb && HEBREW_REGEX.test(heb) && !ARABIC_REGEX.test(heb)) {
        resolved.set(orig.toLowerCase(), heb);
      }
    }
  } catch {
    // Graceful fallback to original author names
  }

  return resolved;
}

async function lookupHebrewAuthorSingle(
  authorName: string,
  openLibraryAuthorKey?: string
): Promise<{ name: string | null; hadNetworkError: boolean }> {
  const trimmed = authorName.trim();
  if (!trimmed || trimmed === 'Unknown Author') {
    return { name: null, hadNetworkError: false };
  }
  if (HEBREW_REGEX.test(trimmed)) {
    return { name: trimmed, hadNetworkError: false };
  }

  const nameCacheKey = `name:${trimmed.toLowerCase()}`;
  const olCacheKey = openLibraryAuthorKey ? `ol:${openLibraryAuthorKey}` : null;

  if (olCacheKey && hebrewAuthorCache.has(olCacheKey)) {
    return { name: hebrewAuthorCache.get(olCacheKey) ?? null, hadNetworkError: false };
  }
  if (hebrewAuthorCache.has(nameCacheKey)) {
    return { name: hebrewAuthorCache.get(nameCacheKey) ?? null, hadNetworkError: false };
  }

  let wikidataId: string | null = null;
  let hadNetworkError = false;

  // Step 1: Fast Wikidata search by author name first (~200ms)
  try {
    const searchUrl = `https://www.wikidata.org/w/api.php?action=wbsearchentities&search=${encodeURIComponent(
      trimmed
    )}&language=en&limit=3&format=json`;
    const searchRes = await fetch(searchUrl, {
      headers: WIKIDATA_HEADERS,
      signal: AbortSignal.timeout(5000),
    });
    if (searchRes.ok) {
      const data = (await searchRes.json()) as WikidataSearchResponse;
      const candidates = data.search ?? [];
      const authorCandidate =
        candidates.find((c) =>
          /author|writer|novelist|poet|journalist|historian|playwright|screenwriter|translator/i.test(
            c.description ?? ''
          )
        ) ?? candidates[0];
      if (authorCandidate?.id) {
        wikidataId = authorCandidate.id;
      }
    }
  } catch {
    hadNetworkError = true;
  }

  // Step 2: If Wikidata name search didn't match, try Open Library author record
  if (!wikidataId && openLibraryAuthorKey) {
    try {
      const authorRes = await fetch(
        `https://openlibrary.org/authors/${encodeURIComponent(
          openLibraryAuthorKey
        )}.json`,
        { signal: AbortSignal.timeout(5000) }
      );
      if (authorRes.ok) {
        const authorData = (await authorRes.json()) as OpenLibraryAuthorResponse;
        const hebAlt = authorData.alternate_names?.find(
          (alt) => HEBREW_REGEX.test(alt) && !ARABIC_REGEX.test(alt)
        );
        if (hebAlt?.trim()) {
          if (olCacheKey) hebrewAuthorCache.set(olCacheKey, hebAlt.trim());
          hebrewAuthorCache.set(nameCacheKey, hebAlt.trim());
          return { name: hebAlt.trim(), hadNetworkError: false };
        }
        if (authorData.remote_ids?.wikidata) {
          wikidataId = authorData.remote_ids.wikidata;
        }
      }
    } catch {
      hadNetworkError = true;
    }
  }

  // Step 3: Fetch Hebrew label / hewiki title from Wikidata
  if (wikidataId) {
    const labels = await fetchWikidataHebrewLabels([wikidataId]);
    const heLabel = labels.get(wikidataId) ?? null;
    if (heLabel) {
      if (olCacheKey) hebrewAuthorCache.set(olCacheKey, heLabel);
      hebrewAuthorCache.set(nameCacheKey, heLabel);
      return { name: heLabel, hadNetworkError: false };
    }
  }

  return { name: null, hadNetworkError };
}

async function localizeAuthorsForHebrewBooks(
  items: Array<{ book: BookMetadata; authorKeys?: string[] }>
): Promise<BookMetadata[]> {
  const tasks = new Map<string, { name: string; key?: string }>();

  for (const { book, authorKeys } of items) {
    if (!HEBREW_REGEX.test(book.title)) continue;
    if (HEBREW_REGEX.test(book.author)) continue;

    const names = book.author
      .split(',')
      .map((n) => n.trim())
      .filter(Boolean);

    names.forEach((name, idx) => {
      const key = authorKeys?.[idx];
      const mapKey = `${name.toLowerCase()}|${key ?? ''}`;
      if (!tasks.has(mapKey)) {
        tasks.set(mapKey, { name, key });
      }
    });
  }

  if (tasks.size > 0) {
    const resolvedByKey = new Map<string, string | null>();
    const unresolvedNames = new Set<string>();

    await Promise.all(
      Array.from(tasks.entries()).map(async ([mapKey, { name, key }]) => {
        const { name: hebrewName } = await lookupHebrewAuthorSingle(name, key);
        resolvedByKey.set(mapKey, hebrewName);
        if (!hebrewName && name !== 'Unknown Author' && !HEBREW_REGEX.test(name)) {
          unresolvedNames.add(name);
        }
      })
    );

    // Fallback to Gemini for any names not on Hebrew Wikidata (e.g. translators or newer authors)
    if (unresolvedNames.size > 0) {
      const geminiMap = await transliterateAuthorsToHebrewWithGemini(
        Array.from(unresolvedNames)
      );
      for (const [mapKey, { name, key }] of tasks.entries()) {
        if (!resolvedByKey.get(mapKey)) {
          const heb = geminiMap.get(name.toLowerCase());
          if (heb) {
            resolvedByKey.set(mapKey, heb);
            hebrewAuthorCache.set(`name:${name.toLowerCase()}`, heb);
            if (key) hebrewAuthorCache.set(`ol:${key}`, heb);
          }
        }
      }
    }

    return items.map(({ book, authorKeys }) => {
      if (!HEBREW_REGEX.test(book.title) || HEBREW_REGEX.test(book.author)) {
        return book;
      }

      const names = book.author
        .split(',')
        .map((n) => n.trim())
        .filter(Boolean);

      const localizedNames = names.map((name, idx) => {
        const key = authorKeys?.[idx];
        const mapKey = `${name.toLowerCase()}|${key ?? ''}`;
        return resolvedByKey.get(mapKey) ?? name;
      });

      return {
        ...book,
        author: localizedNames.join(', '),
      };
    });
  }

  return items.map((i) => i.book);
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

const SPECIFIC_GENRE_MATCHERS: Array<{ pattern: RegExp; label: string }> = [
  { pattern: /\bpsychological thriller/i, label: 'Psychological Thriller' },
  { pattern: /\bpsychological fiction\b/i, label: 'Psychological Fiction' },
  { pattern: /\bscience fiction\b|\bsci-fi\b/i, label: 'Science Fiction' },
  { pattern: /\bfantasy\b/i, label: 'Fantasy' },
  { pattern: /\bthrillers?\b|\bsuspense\b/i, label: 'Thriller' },
  { pattern: /\bmystery\b|\bdetective\b/i, label: 'Mystery' },
  { pattern: /\btrue crime\b/i, label: 'True Crime' },
  { pattern: /\bcrime\b/i, label: 'Crime' },
  { pattern: /\bhorror\b/i, label: 'Horror' },
  { pattern: /\bhistorical fiction\b/i, label: 'Historical Fiction' },
  { pattern: /\bromance\b|\blove stories\b/i, label: 'Romance' },
  { pattern: /\bdystopian\b/i, label: 'Dystopian' },
  { pattern: /\bautobiography\b|\bmemoirs?\b/i, label: 'Memoir' },
  { pattern: /\bbiography\b/i, label: 'Biography' },
  { pattern: /\bgraphic novels?\b|\bcomics\b/i, label: 'Comics & Graphic Novels' },
  { pattern: /\byoung adult\b/i, label: 'Young Adult Fiction' },
  { pattern: /\bjuvenile fiction\b|\bchildren'?s fiction\b|\bchildren'?s stories\b/i, label: "Children's Fiction" },
  { pattern: /\bhistory\b/i, label: 'History' },
  { pattern: /\bphilosophy\b/i, label: 'Philosophy' },
  { pattern: /\bpsychology\b/i, label: 'Psychology' },
  { pattern: /\bself-help\b/i, label: 'Self-Help' },
  { pattern: /\bbusiness\b|\beconomics\b/i, label: 'Business & Economics' },
  { pattern: /\bcomputer\b|\btechnology\b/i, label: 'Technology' },
  { pattern: /\bscience\b/i, label: 'Science' },
  { pattern: /\bpoetry\b/i, label: 'Poetry' },
  { pattern: /\bdrama\b/i, label: 'Drama' },
  { pattern: /\bhumor\b|\bsatire\b/i, label: 'Humor' },
  { pattern: /\badventure\b/i, label: 'Adventure' },
  { pattern: /\bcooking\b|\bfood\b/i, label: 'Cooking' },
  { pattern: /\btravel\b/i, label: 'Travel' },
  { pattern: /\bart\b|\barchitecture\b/i, label: 'Art' },
  { pattern: /\bmusic\b/i, label: 'Music' },
  { pattern: /\breligion\b|\bspirituality\b/i, label: 'Religion' },
  { pattern: /\bpolitics\b|\bpolitical science\b/i, label: 'Political Science' },
  { pattern: /\bhealth\b|\bmedicine\b/i, label: 'Health & Fitness' },
  { pattern: /\beducation\b/i, label: 'Education' },
  { pattern: /\bnature\b/i, label: 'Nature' },
  { pattern: /\bsports\b/i, label: 'Sports' },
];

const NOISE_SUBJECT_REGEX =
  /^(?:nyt:|reading level|large type|protected daisy|accessible book|open library|new york times|in library|lending library|specimens|translations)/i;

function pickBestOpenLibraryGenre(subjects?: string[]): string | null {
  if (!subjects?.length) return null;

  const cleaned = subjects
    .map((s) => s.trim())
    .filter((s) => s.length > 0 && !NOISE_SUBJECT_REGEX.test(s));
  if (!cleaned.length) return null;

  // Priority 1: Explicit literary genre match
  for (const { pattern, label } of SPECIFIC_GENRE_MATCHERS) {
    if (cleaned.some((s) => pattern.test(s))) {
      return label;
    }
  }

  // Priority 2: Strong thematic genre signals (e.g. Murder + Psychotherapy -> Psychological Thriller)
  const joined = cleaned.join(' | ');
  if (/\bmurder\b|\bhomicide\b|\bserial killer/i.test(joined)) {
    if (/\bpsychotherap|\bpsychiatr|\bpsycholog/i.test(joined)) {
      return 'Psychological Thriller';
    }
    return 'Thriller';
  }
  if (/\bwizards?\b|\bwitches?\b|\bmagic\b/i.test(joined)) {
    return 'Fantasy';
  }
  if (/\bspace\b|\brobots?\b|\baliens?\b|\btime travel\b|\bimaginary place/i.test(joined)) {
    return 'Science Fiction';
  }

  // Priority 3: Broad literary categories
  if (cleaned.some((s) => /^short stories$/i.test(s))) return 'Short Stories';
  if (cleaned.some((s) => /^classics?$/i.test(s))) return 'Classics';
  if (cleaned.some((s) => /^non-?fiction$/i.test(s))) return 'Nonfiction';
  if (cleaned.some((s) => /^fiction$/i.test(s))) return 'Fiction';

  // Priority 4: First non-parenthetical subject
  const nonEntity = cleaned.find((s) => !/\([^)]*\)/.test(s));
  return nonEntity ?? cleaned[0] ?? null;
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
  const queryParts = [
    `q=${encodeURIComponent(query)}`,
    `maxResults=${encodeURIComponent(String(maxResults))}`,
    'printType=books',
  ];

  if (langRestrict) {
    queryParts.push(`langRestrict=${encodeURIComponent(langRestrict)}`);
  }

  if (env.googleBooksApiKey) {
    queryParts.push(`key=${encodeURIComponent(env.googleBooksApiKey)}`);
  }

  const response = await fetch(
    `https://www.googleapis.com/books/v1/volumes?${queryParts.join('&')}`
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
      'key,title,author_name,author_key,isbn,cover_i,subject,first_sentence,editions,editions.title,editions.language,editions.cover_i,editions.isbn',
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
  const items: Array<{ book: BookMetadata; authorKeys?: string[] }> = [];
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

    items.push({
      book: {
        title,
        author: doc.author_name?.join(', ').trim() || 'Unknown Author',
        isbn,
        coverUrl,
        genre: pickBestOpenLibraryGenre(doc.subject),
        description: pickMatchingSentence(doc.first_sentence, langInfo),
      },
      authorKeys: doc.author_key,
    });
  }

  return localizeAuthorsForHebrewBooks(items);
}

async function enrichFromOpenLibrary(
  extractedTitle: string,
  extractedAuthor: string
): Promise<EnrichedBookMetadata | null> {
  const langInfo = detectQueryLanguage(`${extractedTitle} ${extractedAuthor}`);
  const params = new URLSearchParams({
    limit: '5',
    fields:
      'key,title,author_name,author_key,isbn,cover_i,subject,first_sentence,editions,editions.title,editions.language,editions.cover_i,editions.isbn',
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
  let genre: string | null = pickBestOpenLibraryGenre(best.subject);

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
          genre = pickBestOpenLibraryGenre(work.subjects);
        }
      }
    } catch {
      // Ignore secondary work fetch failure
    }
  }

  const baseBook: BookMetadata = {
    title: matchingEdition?.title?.trim() || best.title?.trim() || extractedTitle,
    author:
      (HEBREW_REGEX.test(extractedAuthor) ? extractedAuthor : null) ||
      best.author_name?.join(', ').trim() ||
      extractedAuthor,
    isbn,
    coverUrl,
    genre,
    description,
  };

  const [localized] = await localizeAuthorsForHebrewBooks([
    { book: baseBook, authorKeys: best.author_key },
  ]);

  return {
    ...localized,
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
    const mapped = volumes
      .map(mapVolumeToBookMetadata)
      .filter((item): item is BookMetadata => Boolean(item))
      .slice(0, limit);

    return localizeAuthorsForHebrewBooks(mapped.map((book) => ({ book })));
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
        const baseBook: BookMetadata = {
          title: match.title?.trim() || extractedTitle,
          author:
            (HEBREW_REGEX.test(extractedAuthor) ? extractedAuthor : null) ||
            match.authors?.join(', ').trim() ||
            extractedAuthor,
          isbn: pickIsbn(match.industryIdentifiers),
          coverUrl: normalizeCoverUrl(
            match.imageLinks?.thumbnail ?? match.imageLinks?.smallThumbnail
          ),
          genre: match.categories?.[0]?.trim() || null,
          description: match.description?.trim() || null,
        };

        const [localized] = await localizeAuthorsForHebrewBooks([
          { book: baseBook },
        ]);

        return {
          ...localized,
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
