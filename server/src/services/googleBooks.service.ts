import { GoogleGenAI, Type } from '@google/genai';
import { env } from '../config/env';
import { AppError } from '../utils/errors';
import {
  enrichFromHebrewCatalogs,
  searchHebrewWikipediaCatalog,
  searchNliCatalog,
} from './hebrewCatalog.service';
import {
  searchLocCatalog,
  searchSimaniaCatalog,
} from './simaniaCatalog.service';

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

// In-memory caches:
// - hebrewAuthorCache: English author / OL key -> Hebrew name
// - englishAuthorCache: Hebrew author -> English canonical name (for cross-script Open Library author search)
const hebrewAuthorCache = new Map<string, string | null>();
const englishAuthorCache = new Map<string, string | null>();
let googleBooksRateLimitedUntil = 0;

const HEBREW_NIQQUD_REGEX = /[\u0591-\u05C7]/g;

export function normalizeForComparison(text: string): string {
  return text
    .replace(HEBREW_NIQQUD_REGEX, '')
    .toLowerCase()
    .replace(/["'׳״`’‘.,:;!?()[\]{}\-–—/\\|]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function levenshteinDistance(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;

  let prev = new Array<number>(b.length + 1);
  let curr = new Array<number>(b.length + 1);
  for (let j = 0; j <= b.length; j++) prev[j] = j;

  for (let i = 1; i <= a.length; i++) {
    curr[0] = i;
    const ca = a.charCodeAt(i - 1);
    for (let j = 1; j <= b.length; j++) {
      const cost = ca === b.charCodeAt(j - 1) ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
    }
    [prev, curr] = [curr, prev];
  }

  return prev[b.length];
}

export function textSimilarity(rawA: string, rawB: string): number {
  const a = normalizeForComparison(rawA);
  const b = normalizeForComparison(rawB);
  if (!a || !b) return 0;
  if (a === b) return 1;

  // Normalized Levenshtein similarity (catches OCR typos like "המטופת" vs "המטופלת")
  const maxLen = Math.max(a.length, b.length);
  const editSim = 1 - levenshteinDistance(a, b) / maxLen;

  // Token-level fuzzy match (catches partial names like "Rowling" vs "J. K. Rowling" or subtitles)
  const tokensA = a.split(' ').filter((t) => t.length >= 2);
  const tokensB = b.split(' ').filter((t) => t.length >= 2);
  let tokenSim = 0;

  if (tokensA.length > 0 && tokensB.length > 0) {
    const [smaller, larger] =
      tokensA.length <= tokensB.length
        ? [tokensA, tokensB]
        : [tokensB, tokensA];

    let matchedScore = 0;
    for (const sTok of smaller) {
      let bestTok = 0;
      for (const lTok of larger) {
        if (sTok === lTok) {
          bestTok = 1;
          break;
        }
        if (lTok.startsWith(sTok) || sTok.startsWith(lTok)) {
          bestTok = Math.max(bestTok, 0.85);
        } else {
          const dist = levenshteinDistance(sTok, lTok);
          const sim = 1 - dist / Math.max(sTok.length, lTok.length);
          if (sim >= 0.72) {
            bestTok = Math.max(bestTok, sim);
          }
        }
      }
      matchedScore += bestTok;
    }

    // Weight by how much of the smaller string matched, slightly discounted when lengths differ widely
    const containment = matchedScore / smaller.length;
    const lengthRatio = smaller.length / larger.length;
    tokenSim = containment * (0.75 + 0.25 * lengthRatio);
  }

  return Math.max(editSim, tokenSim);
}

async function resolveEnglishAuthorName(hebrewAuthor: string): Promise<string | null> {
  const trimmed = hebrewAuthor.trim();
  if (!trimmed || !HEBREW_REGEX.test(trimmed)) return null;

  const cacheKey = trimmed.toLowerCase();
  if (englishAuthorCache.has(cacheKey)) {
    return englishAuthorCache.get(cacheKey) ?? null;
  }

  try {
    const searchUrl = `https://www.wikidata.org/w/api.php?action=wbsearchentities&search=${encodeURIComponent(
      trimmed
    )}&language=he&uselang=en&limit=3&format=json`;
    const searchRes = await fetch(searchUrl, {
      headers: WIKIDATA_HEADERS,
      signal: AbortSignal.timeout(4000),
    });
    if (!searchRes.ok) return null;

    const data = (await searchRes.json()) as {
      search?: Array<{ id?: string; label?: string; description?: string }>;
    };
    const candidates = data.search ?? [];
    const best =
      candidates.find((c) =>
        /author|writer|novelist|poet|journalist|historian|playwright|screenwriter/i.test(
          c.description ?? ''
        )
      ) ?? candidates[0];

    if (best?.label?.trim() && !HEBREW_REGEX.test(best.label)) {
      const enLabel = best.label.trim();
      englishAuthorCache.set(cacheKey, enLabel);
      return enLabel;
    }

    if (best?.id) {
      const entityUrl = `https://www.wikidata.org/w/api.php?action=wbgetentities&ids=${encodeURIComponent(
        best.id
      )}&props=labels&languages=en&format=json`;
      const entityRes = await fetch(entityUrl, {
        headers: WIKIDATA_HEADERS,
        signal: AbortSignal.timeout(4000),
      });
      if (entityRes.ok) {
        const entityData = (await entityRes.json()) as {
          entities?: Record<string, { labels?: { en?: { value?: string } } }>;
        };
        const enLabel = entityData.entities?.[best.id]?.labels?.en?.value?.trim();
        if (enLabel) {
          englishAuthorCache.set(cacheKey, enLabel);
          return enLabel;
        }
      }
    }
  } catch {
    // Graceful fallback without caching transient timeout
  }

  return null;
}

export interface MatchScore {
  total: number;
  titleScore: number;
  authorScore: number;
}

export function scoreBookCandidate(params: {
  candidateTitles: string[];
  candidateAuthor: string;
  extractedTitle: string;
  extractedAuthor: string;
  alternateAuthor?: string | null;
  hasCover?: boolean;
  hasIsbn?: boolean;
}): MatchScore {
  const {
    candidateTitles,
    candidateAuthor,
    extractedTitle,
    extractedAuthor,
    alternateAuthor,
    hasCover,
    hasIsbn,
  } = params;

  const titleScore = extractedTitle
    ? Math.max(
        0,
        ...candidateTitles
          .filter(Boolean)
          .map((ct) => textSimilarity(ct, extractedTitle))
      )
    : 0;

  let authorScore = 0;
  if (extractedAuthor && candidateAuthor) {
    authorScore = textSimilarity(candidateAuthor, extractedAuthor);
    if (alternateAuthor) {
      authorScore = Math.max(
        authorScore,
        textSimilarity(candidateAuthor, alternateAuthor)
      );
    }
  }

  let total = 0;
  if (extractedTitle && extractedAuthor) {
    total = titleScore * 0.65 + authorScore * 0.35;
  } else if (extractedTitle) {
    total = titleScore;
  } else if (extractedAuthor) {
    total = authorScore;
  }

  // Tiny tie-breaker for richer metadata (never overrides a better text match)
  if (hasCover) total += 0.03;
  if (hasIsbn) total += 0.02;

  return { total, titleScore, authorScore };
}

export function isAcceptableMatch(
  score: MatchScore,
  hasTitle: boolean,
  hasAuthor: boolean
): boolean {
  if (hasTitle && hasAuthor) {
    // Strong title match alone, OR strong author match + recognizable title (handles OCR typos in title)
    if (score.titleScore >= 0.72) return true;
    if (score.titleScore >= 0.45 && score.authorScore >= 0.45) return true;
    if (score.authorScore >= 0.7 && score.titleScore >= 0.35) return true;
    return false;
  }
  if (hasTitle) return score.titleScore >= 0.55;
  if (hasAuthor) return score.authorScore >= 0.6;
  return false;
}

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
  if (!env.googleBooksApiKey && Date.now() < googleBooksRateLimitedUntil) {
    throw new Error('Google Books API temporarily skipped after HTTP 429');
  }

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
    `https://www.googleapis.com/books/v1/volumes?${queryParts.join('&')}`,
    { signal: AbortSignal.timeout(5000) }
  );

  if (!response.ok) {
    if (response.status === 429) {
      googleBooksRateLimitedUntil = Date.now() + 60_000;
    }
    throw new Error(`Google Books API returned HTTP ${response.status}`);
  }

  const data = (await response.json()) as GoogleBooksResponse;
  return (data.items ?? [])
    .map((item) => item.volumeInfo)
    .filter((info): info is GoogleBooksVolumeInfo => Boolean(info));
}

async function searchOpenLibrary(
  query: string,
  limit = 8,
  langInfo: QueryLanguageInfo | null = null
): Promise<BookMetadata[]> {
  const baseFields =
    'key,title,author_name,author_key,isbn,cover_i,subject,first_sentence';
  const editionFields =
    ',editions,editions.title,editions.language,editions.cover_i,editions.isbn';

  const fetchDocs = async (includeEditions: boolean): Promise<OpenLibraryDoc[]> => {
    const params = new URLSearchParams({
      q: query,
      limit: String(limit),
      fields: includeEditions ? baseFields + editionFields : baseFields,
    });

    if (langInfo) {
      params.set('lang', langInfo.openLibraryLang);
    }

    const response = await fetch(
      `https://openlibrary.org/search.json?${params.toString()}`,
      { signal: AbortSignal.timeout(15000) }
    );

    if (!response.ok) {
      throw new Error(`Open Library API returned HTTP ${response.status}`);
    }

    const data = (await response.json()) as OpenLibrarySearchResponse;
    return data.docs ?? [];
  };

  let docs: OpenLibraryDoc[];
  if (langInfo) {
    try {
      docs = await fetchDocs(true);
    } catch {
      // Retry quickly without heavy nested editions if timed out
      docs = await fetchDocs(false);
    }
  } else {
    docs = await fetchDocs(false);
  }

  const items: Array<{ book: BookMetadata; authorKeys?: string[] }> = [];
  const usedEditionTitles = new Set<string>();

  for (const doc of docs) {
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

export interface EnrichOptions {
  fast?: boolean;
}

async function enrichFromOpenLibrary(
  extractedTitle: string,
  extractedAuthor: string,
  options: EnrichOptions = {}
): Promise<EnrichedBookMetadata | null> {
  const langInfo = detectQueryLanguage(`${extractedTitle} ${extractedAuthor}`);
  const hasHebrewTitle = HEBREW_REGEX.test(extractedTitle);
  const hasHebrewAuthor = HEBREW_REGEX.test(extractedAuthor);

  const baseFields =
    'key,title,author_name,author_key,isbn,cover_i,subject,first_sentence';
  const editionFields =
    ',editions,editions.title,editions.language,editions.cover_i,editions.isbn';

  const englishAuthor = hasHebrewAuthor
    ? await resolveEnglishAuthorName(extractedAuthor)
    : null;

  const fetchOpenLibraryDocs = async (
    queryParams: Record<string, string>,
    includeEditions: boolean
  ): Promise<OpenLibraryDoc[]> => {
    const runFetch = async (withEditions: boolean): Promise<OpenLibraryDoc[]> => {
      const params = new URLSearchParams({
        ...queryParams,
        fields: withEditions ? baseFields + editionFields : baseFields,
      });
      if (langInfo) params.set('lang', langInfo.openLibraryLang);

      const response = await fetch(
        `https://openlibrary.org/search.json?${params.toString()}`,
        { signal: AbortSignal.timeout(12000) }
      );
      if (!response.ok) return [];
      const data = (await response.json()) as OpenLibrarySearchResponse;
      return data.docs ?? [];
    };

    try {
      return await runFetch(includeEditions);
    } catch {
      if (includeEditions) {
        try {
          return await runFetch(false);
        } catch {
          return [];
        }
      }
      return [];
    }
  };

  const evaluateDocs = (docs: OpenLibraryDoc[]) => {
    let bestDoc: OpenLibraryDoc | null = null;
    let bestScore: MatchScore = { total: -1, titleScore: 0, authorScore: 0 };

    for (const doc of docs) {
      const candidateTitles = [
        doc.title ?? '',
        ...(doc.editions?.docs?.map((ed) => ed.title ?? '') ?? []),
      ].filter(Boolean);
      const candidateAuthor = doc.author_name?.join(', ') ?? '';

      const score = scoreBookCandidate({
        candidateTitles,
        candidateAuthor,
        extractedTitle,
        extractedAuthor,
        alternateAuthor: englishAuthor,
        hasCover: Boolean(
          doc.cover_i || doc.editions?.docs?.some((ed) => Boolean(ed.cover_i))
        ),
        hasIsbn: Boolean(
          doc.isbn?.length ||
            doc.editions?.docs?.some((ed) => Boolean(ed.isbn?.length))
        ),
      });

      if (score.total > bestScore.total) {
        bestScore = score;
        bestDoc = doc;
      }
    }

    return { bestDoc, bestScore };
  };

  const candidatePool: OpenLibraryDoc[] = [];
  const seenKeys = new Set<string>();
  const addToPool = (docs: OpenLibraryDoc[]) => {
    for (const doc of docs) {
      const k = doc.key ?? `${doc.title}|${doc.author_name?.join(',')}`;
      if (!seenKeys.has(k)) {
        seenKeys.add(k);
        candidatePool.push(doc);
      }
    }
  };

  // Phase 1: Search by TITLE only, then compare against extracted author
  if (extractedTitle) {
    const titleDocs = await fetchOpenLibraryDocs(
      { q: extractedTitle, limit: '8' },
      Boolean(langInfo)
    );
    addToPool(titleDocs);
  }

  let { bestDoc, bestScore } = evaluateDocs(candidatePool);
  const isStrongTitleMatch =
    bestDoc !== null &&
    bestScore.titleScore >= 0.72 &&
    (!extractedAuthor || bestScore.authorScore >= 0.45);

  // Phase 2: If title search missed or scored weakly (e.g. OCR typo in title),
  // search by AUTHOR only and fuzzy-compare each of that author's books against the extracted title
  if (!isStrongTitleMatch && extractedAuthor) {
    const authorQuery = englishAuthor || extractedAuthor;
    let authorDocs: OpenLibraryDoc[] = [];

    if (langInfo) {
      // Filter Open Library by the book's language so translated editions (e.g. Hebrew)
      // aren't crowded out by English/German/Spanish works by the same author.
      authorDocs = await fetchOpenLibraryDocs(
        {
          q: `author:"${authorQuery.replace(/"/g, '')}" language:${langInfo.editionLang}`,
          limit: '20',
        },
        true
      );
    }

    if (authorDocs.length === 0) {
      authorDocs = await fetchOpenLibraryDocs(
        { author: authorQuery, limit: '15' },
        Boolean(langInfo)
      );
    }

    addToPool(authorDocs);

    // Re-evaluate combined pool after adding the author's catalog
    ({ bestDoc, bestScore } = evaluateDocs(candidatePool));
  }

  // Phase 3: Combined fallback if still no strong match and both fields exist
  if (
    (!bestDoc ||
      !isAcceptableMatch(
        bestScore,
        Boolean(extractedTitle),
        Boolean(extractedAuthor)
      )) &&
    extractedTitle &&
    extractedAuthor
  ) {
    const combinedQuery = englishAuthor
      ? `${extractedTitle} ${englishAuthor}`
      : `${extractedTitle} ${extractedAuthor}`;
    const combinedDocs = await fetchOpenLibraryDocs(
      { q: combinedQuery, limit: '8' },
      Boolean(langInfo)
    );
    addToPool(combinedDocs);
    ({ bestDoc, bestScore } = evaluateDocs(candidatePool));
  }

  if (
    !bestDoc ||
    !isAcceptableMatch(
      bestScore,
      Boolean(extractedTitle),
      Boolean(extractedAuthor)
    )
  ) {
    return null;
  }

  const best = bestDoc;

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

  if (best.key && !options.fast) {
    try {
      const workRes = await fetch(`https://openlibrary.org${best.key}.json`, {
        signal: AbortSignal.timeout(4000),
      });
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

  // Prefer a clean Hebrew catalog title (fixes OCR typos like "המטופת" -> "המטופלת"),
  // otherwise keep Gemini's Hebrew title rather than replacing with an English work title.
  const catalogHebrewTitle =
    (matchingEdition?.title && HEBREW_REGEX.test(matchingEdition.title)
      ? matchingEdition.title.trim()
      : null) ||
    (best.title && HEBREW_REGEX.test(best.title) ? best.title.trim() : null);

  const resolvedTitle = hasHebrewTitle
    ? catalogHebrewTitle || extractedTitle
    : matchingEdition?.title?.trim() || best.title?.trim() || extractedTitle;

  const catalogAuthor = best.author_name?.join(', ').trim() || '';
  const baseBook: BookMetadata = {
    title: resolvedTitle,
    author: catalogAuthor || extractedAuthor,
    isbn,
    coverUrl,
    genre,
    description,
  };

  const [localized] = await localizeAuthorsForHebrewBooks([
    { book: baseBook, authorKeys: best.author_key },
  ]);

  // If localization resolved a canonical Hebrew author name (which also fixes OCR typos in author),
  // keep it; otherwise preserve the user's Hebrew extracted author rather than downgrading to English.
  const finalAuthor =
    hasHebrewAuthor && !HEBREW_REGEX.test(localized.author)
      ? extractedAuthor
      : localized.author;

  return {
    ...localized,
    author: finalAuthor,
    enriched: true,
  };
}

function mergeAndRankHebrewResults(
  query: string,
  lists: BookMetadata[][],
  limit: number
): BookMetadata[] {
  const byTitleKey = new Map<string, BookMetadata>();

  for (const list of lists) {
    for (const item of list) {
      const key = normalizeForComparison(item.title);
      if (!key) continue;

      const existing = byTitleKey.get(key);
      if (!existing) {
        byTitleKey.set(key, item);
      } else {
        // Merge complementary fields (e.g. Wikipedia cover/description + Open Library ISBN)
        byTitleKey.set(key, {
          title:
            HEBREW_REGEX.test(existing.title) || !HEBREW_REGEX.test(item.title)
              ? existing.title
              : item.title,
          author:
            existing.author !== 'Unknown Author' && HEBREW_REGEX.test(existing.author)
              ? existing.author
              : item.author !== 'Unknown Author'
              ? item.author
              : existing.author,
          isbn: existing.isbn || item.isbn,
          coverUrl: existing.coverUrl || item.coverUrl,
          genre: existing.genre || item.genre,
          description: existing.description || item.description,
        });
      }
    }
  }

  return Array.from(byTitleKey.values())
    .map((book) => {
      const titleSim = textSimilarity(book.title, query);
      const authorSim =
        book.author !== 'Unknown Author'
          ? textSimilarity(book.author, query) * 0.9
          : 0;
      let rank = Math.max(titleSim, authorSim);
      if (HEBREW_REGEX.test(book.title)) rank += 0.08;
      if (book.coverUrl) rank += 0.05;
      if (book.description) rank += 0.03;
      if (book.isbn) rank += 0.02;
      return { book, rank };
    })
    .sort((a, b) => b.rank - a.rank)
    .slice(0, limit)
    .map((entry) => entry.book);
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

  let googleResults: BookMetadata[] = [];
  let googleSucceeded = false;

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

    googleResults = await localizeAuthorsForHebrewBooks(
      mapped.map((book) => ({ book }))
    );
    googleSucceeded = true;

    // For non-Hebrew queries or full Hebrew Google Books results, return immediately
    if (langInfo?.script !== 'hebrew' || googleResults.length >= limit) {
      return googleResults;
    }
  } catch (err) {
    console.warn('Google Books search failed; trying fallback catalogs:', err);
  }

  // For Hebrew queries, combine Simania (1M+ Hebrew books) + Hebrew Wikipedia/Wikidata + Open Library + Library of Congress + optional NLI in parallel
  if (langInfo?.script === 'hebrew') {
    const [simaniaRes, wikiRes, locRes, nliRes, olRes] =
      await Promise.allSettled([
        searchSimaniaCatalog(query, limit),
        searchHebrewWikipediaCatalog(query, limit),
        searchLocCatalog(query, limit),
        searchNliCatalog(query, limit),
        searchOpenLibrary(query, limit, langInfo),
      ]);

    const simaniaBooks =
      simaniaRes.status === 'fulfilled' ? simaniaRes.value : [];
    const wikiBooks = wikiRes.status === 'fulfilled' ? wikiRes.value : [];
    const locBooks = locRes.status === 'fulfilled' ? locRes.value : [];
    const nliBooks = nliRes.status === 'fulfilled' ? nliRes.value : [];
    const olBooks = olRes.status === 'fulfilled' ? olRes.value : [];

    const anyCatalogWorked =
      googleSucceeded ||
      simaniaRes.status === 'fulfilled' ||
      wikiRes.status === 'fulfilled' ||
      locRes.status === 'fulfilled' ||
      nliRes.status === 'fulfilled' ||
      olRes.status === 'fulfilled';

    if (!anyCatalogWorked) {
      throw new AppError(
        502,
        'Book search service is temporarily unavailable. Please try again in a moment.'
      );
    }

    return mergeAndRankHebrewResults(
      query,
      [googleResults, simaniaBooks, wikiBooks, nliBooks, olBooks, locBooks],
      limit
    );
  }

  try {
    const olBooks = await searchOpenLibrary(
      isIsbn ? normalizedIsbn : query,
      limit,
      langInfo
    );
    if (olBooks.length > 0) return olBooks;

    // Fallback to Library of Congress SRU if Open Library had no results
    return await searchLocCatalog(isIsbn ? normalizedIsbn : query, limit);
  } catch (err) {
    console.error('Open Library search fallback also failed:', err);
    const locFallback = await searchLocCatalog(
      isIsbn ? normalizedIsbn : query,
      limit
    );
    if (locFallback.length > 0) return locFallback;

    throw new AppError(
      502,
      'Book search service is temporarily unavailable. Please try again in a moment.'
    );
  }
}

export async function enrichBookFromGoogleBooks(
  extractedTitle: string,
  extractedAuthor: string,
  options: EnrichOptions = {}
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
  if (extractedTitle) {
    queries.push(`intitle:${extractedTitle}`);
  }
  if (extractedAuthor) {
    queries.push(`inauthor:${extractedAuthor}`);
  }
  if (extractedTitle && extractedAuthor) {
    queries.push(`${extractedTitle} ${extractedAuthor}`);
  }

  try {
    const googleCandidates: GoogleBooksVolumeInfo[] = [];
    for (const query of queries) {
      const volumes = await queryGoogleBooks(query, 6, langInfo?.googleLang);
      googleCandidates.push(...volumes);
      const bestSoFar = googleCandidates
        .map((v) => ({
          v,
          score: scoreBookCandidate({
            candidateTitles: [v.title ?? ''],
            candidateAuthor: v.authors?.join(', ') ?? '',
            extractedTitle,
            extractedAuthor,
            hasCover: Boolean(
              v.imageLinks?.thumbnail || v.imageLinks?.smallThumbnail
            ),
            hasIsbn: Boolean(pickIsbn(v.industryIdentifiers)),
          }),
        }))
        .sort((a, b) => b.score.total - a.score.total)[0];

      if (
        bestSoFar &&
        bestSoFar.score.titleScore >= 0.72 &&
        (!extractedAuthor || bestSoFar.score.authorScore >= 0.45)
      ) {
        const match = bestSoFar.v;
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

    if (googleCandidates.length > 0) {
      const bestGoogle = googleCandidates
        .map((v) => ({
          v,
          score: scoreBookCandidate({
            candidateTitles: [v.title ?? ''],
            candidateAuthor: v.authors?.join(', ') ?? '',
            extractedTitle,
            extractedAuthor,
            hasCover: Boolean(
              v.imageLinks?.thumbnail || v.imageLinks?.smallThumbnail
            ),
            hasIsbn: Boolean(pickIsbn(v.industryIdentifiers)),
          }),
        }))
        .sort((a, b) => b.score.total - a.score.total)[0];

      if (
        bestGoogle &&
        isAcceptableMatch(
          bestGoogle.score,
          Boolean(extractedTitle),
          Boolean(extractedAuthor)
        )
      ) {
        const match = bestGoogle.v;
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

  let openLibraryMatch: EnrichedBookMetadata | null = null;
  try {
    openLibraryMatch = await enrichFromOpenLibrary(
      extractedTitle,
      extractedAuthor,
      options
    );
  } catch (err) {
    console.warn('Open Library fallback failed:', err);
  }

  const isHebrewBook =
    HEBREW_REGEX.test(extractedTitle) || HEBREW_REGEX.test(extractedAuthor);

  // For Hebrew books, fall back to Hebrew Wikipedia/Wikidata (+ NLI if configured) when
  // Open Library misses, or fill in missing cover/description/genre when Open Library is sparse.
  if (
    isHebrewBook &&
    (!openLibraryMatch ||
      !openLibraryMatch.coverUrl ||
      (!options.fast && !openLibraryMatch.description))
  ) {
    try {
      const hebrewMatch = await enrichFromHebrewCatalogs({
        extractedTitle,
        extractedAuthor,
        scoreBookCandidate,
        isAcceptableMatch,
      });

      if (hebrewMatch) {
        if (!openLibraryMatch) {
          return hebrewMatch;
        }
        return {
          ...openLibraryMatch,
          title: HEBREW_REGEX.test(openLibraryMatch.title)
            ? openLibraryMatch.title
            : hebrewMatch.title,
          author:
            HEBREW_REGEX.test(openLibraryMatch.author) &&
            openLibraryMatch.author !== 'Unknown Author'
              ? openLibraryMatch.author
              : hebrewMatch.author,
          isbn: openLibraryMatch.isbn || hebrewMatch.isbn,
          coverUrl: openLibraryMatch.coverUrl || hebrewMatch.coverUrl,
          genre: openLibraryMatch.genre || hebrewMatch.genre,
          description: openLibraryMatch.description || hebrewMatch.description,
          enriched: true,
        };
      }
    } catch (err) {
      console.warn('Hebrew catalog enrichment failed:', err);
    }
  }

  if (openLibraryMatch) {
    return openLibraryMatch;
  }

  return fallback;
}
