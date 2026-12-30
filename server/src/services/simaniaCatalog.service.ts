import type { BookMetadata } from './googleBooks.service';
import { pickHebrewWikiGenre } from './hebrewCatalog.service';

const SIMANIA_MCP_URL = 'https://simania.co.il/api/mcp';
const LOC_SRU_URL = 'http://lx2.loc.gov:210/LCDB';
const HEBREW_REGEX = /[\u0590-\u05FF]/;

const DEFAULT_HEADERS = {
  'User-Agent': 'OpenShelf/1.0 (Home Library App)',
};

interface McpToolDefinition {
  name: string;
  description?: string;
  inputSchema?: {
    properties?: Record<string, { type?: string; description?: string }>;
    required?: string[];
  };
}

interface McpJsonRpcResponse {
  jsonrpc?: string;
  id?: number | string;
  result?: {
    tools?: McpToolDefinition[];
    structuredContent?: unknown;
    content?: Array<{ type?: string; text?: string }>;
    isError?: boolean;
  };
  error?: {
    code?: number;
    message?: string;
  };
}

interface SimaniaSession {
  sessionId: string | null;
  searchToolName: string;
  searchQueryArg: string;
  searchLimitArg: string | null;
  searchAuthorArg: string | null;
  detailsToolName: string | null;
  detailsIdArg: string | null;
  initializedAt: number;
}

export interface SimaniaBookCandidate {
  book: BookMetadata;
  simaniaId: string | null;
}

let simaniaSession: SimaniaSession | null = null;
let simaniaCooldownUntil = 0;
let mcpRequestId = 1;

export function resetSimaniaStateForTests(): void {
  simaniaSession = null;
  simaniaCooldownUntil = 0;
  mcpRequestId = 1;
}

function stripHtml(text: string): string {
  return text
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&quot;/gi, '"')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&#39;/gi, "'")
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function normalizeSimaniaCover(url?: unknown): string | null {
  if (typeof url !== 'string') return null;
  const trimmed = url.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('//')) return `https:${trimmed}`;
  if (trimmed.startsWith('/')) return `https://simania.co.il${trimmed}`;
  if (/^https?:\/\//i.test(trimmed)) {
    return trimmed.replace(/^http:\/\//i, 'https://');
  }
  return null;
}

function extractStringField(
  obj: Record<string, unknown>,
  keys: string[]
): string | null {
  for (const key of keys) {
    const val = obj[key];
    if (typeof val === 'string' && val.trim()) {
      return val.trim();
    }
    if (typeof val === 'number' && Number.isFinite(val)) {
      return String(val);
    }
  }
  return null;
}

function extractStringList(
  obj: Record<string, unknown>,
  keys: string[]
): string[] {
  const out: string[] = [];
  for (const key of keys) {
    const val = obj[key];
    if (typeof val === 'string' && val.trim()) {
      out.push(
        ...val
          .split(/[,;|]/)
          .map((s) => s.trim())
          .filter(Boolean)
      );
    } else if (Array.isArray(val)) {
      for (const item of val) {
        if (typeof item === 'string' && item.trim()) {
          out.push(item.trim());
        } else if (item && typeof item === 'object') {
          const name = extractStringField(item as Record<string, unknown>, [
            'name',
            'title',
            'label',
            'hebrew_name',
          ]);
          if (name) out.push(name);
        }
      }
    }
  }
  return out;
}

export function parseMcpResponseBody(
  bodyText: string,
  contentType: string
): McpJsonRpcResponse | null {
  const trimmed = bodyText.trim();
  if (!trimmed) return null;

  if (contentType.includes('text/event-stream') || trimmed.startsWith('event:') || trimmed.startsWith('data:')) {
    const lines = trimmed.split(/\r?\n/);
    let lastParsed: McpJsonRpcResponse | null = null;
    for (const line of lines) {
      if (!line.startsWith('data:')) continue;
      const jsonPart = line.slice(5).trim();
      if (!jsonPart || jsonPart === '[DONE]') continue;
      try {
        const parsed = JSON.parse(jsonPart) as McpJsonRpcResponse;
        if (parsed.result || parsed.error) {
          lastParsed = parsed;
        }
      } catch {
        // Ignore non-JSON SSE keepalive lines
      }
    }
    return lastParsed;
  }

  try {
    return JSON.parse(trimmed) as McpJsonRpcResponse;
  } catch {
    return null;
  }
}

async function postMcpRpc(
  payload: Record<string, unknown>,
  sessionId: string | null,
  timeoutMs = 7000
): Promise<{
  status: number;
  sessionId: string | null;
  data: McpJsonRpcResponse | null;
}> {
  const headers: Record<string, string> = {
    ...DEFAULT_HEADERS,
    'Content-Type': 'application/json',
    Accept: 'application/json, text/event-stream',
  };
  if (sessionId) {
    headers['Mcp-Session-Id'] = sessionId;
  }

  const res = await fetch(SIMANIA_MCP_URL, {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(timeoutMs),
  });

  const nextSessionId = res.headers.get('mcp-session-id') ?? sessionId;
  if (!res.ok) {
    return { status: res.status, sessionId: nextSessionId, data: null };
  }

  const text = await res.text();
  const contentType = res.headers.get('content-type') ?? '';
  const data = parseMcpResponseBody(text, contentType);
  return { status: res.status, sessionId: nextSessionId, data };
}

function pickPropName(
  props: Record<string, unknown> | undefined,
  candidates: string[]
): string | null {
  if (!props) return null;
  const keys = Object.keys(props);
  for (const candidate of candidates) {
    const exact = keys.find((k) => k.toLowerCase() === candidate.toLowerCase());
    if (exact) return exact;
  }
  return null;
}

async function ensureSimaniaSession(): Promise<SimaniaSession | null> {
  if (Date.now() < simaniaCooldownUntil) return null;

  // Reuse cached session for up to 15 minutes
  if (simaniaSession && Date.now() - simaniaSession.initializedAt < 15 * 60_000) {
    return simaniaSession;
  }

  try {
    const initRes = await postMcpRpc(
      {
        jsonrpc: '2.0',
        id: mcpRequestId++,
        method: 'initialize',
        params: {
          protocolVersion: '2025-03-26',
          capabilities: {},
          clientInfo: { name: 'openshelf', version: '1.0.0' },
        },
      },
      null,
      6000
    );

    if (initRes.status === 403 || initRes.status === 429 || initRes.status >= 500) {
      simaniaCooldownUntil = Date.now() + 60_000;
      return null;
    }

    const sessionId = initRes.sessionId;

    // Best-effort initialized notification (MCP spec)
    postMcpRpc(
      { jsonrpc: '2.0', method: 'notifications/initialized' },
      sessionId,
      3000
    ).catch(() => {});

    // Discover exact tool names & argument schemas dynamically
    const listRes = await postMcpRpc(
      {
        jsonrpc: '2.0',
        id: mcpRequestId++,
        method: 'tools/list',
        params: {},
      },
      sessionId,
      6000
    );

    const tools = listRes.data?.result?.tools ?? [];
    const searchTool =
      tools.find((t) => t.name === 'books_search') ??
      tools.find((t) => /book.*search|search.*book/i.test(t.name));
    const detailsTool =
      tools.find((t) => t.name === 'books_get_details') ??
      tools.find((t) => /book.*detail/i.test(t.name));

    const searchProps = searchTool?.inputSchema?.properties;
    const detailsProps = detailsTool?.inputSchema?.properties;

    simaniaSession = {
      sessionId: listRes.sessionId ?? sessionId,
      searchToolName: searchTool?.name ?? 'books_search',
      searchQueryArg:
        pickPropName(searchProps, [
          'query',
          'q',
          'search',
          'keyword',
          'keywords',
          'term',
          'text',
          'title',
        ]) ?? 'query',
      searchLimitArg: pickPropName(searchProps, [
        'limit',
        'max_results',
        'maxResults',
        'count',
        'page_size',
        'pageSize',
        'per_page',
      ]),
      searchAuthorArg: pickPropName(searchProps, ['author', 'author_name']),
      detailsToolName: detailsTool?.name ?? 'books_get_details',
      detailsIdArg:
        pickPropName(detailsProps, ['book_id', 'bookId', 'id', 'simania_id']) ??
        'book_id',
      initializedAt: Date.now(),
    };

    return simaniaSession;
  } catch {
    simaniaCooldownUntil = Date.now() + 30_000;
    return null;
  }
}

function mapRawSimaniaObject(raw: Record<string, unknown>): SimaniaBookCandidate | null {
  const title = extractStringField(raw, [
    'title',
    'book_title',
    'bookTitle',
    'name',
    'book_name',
    'bookName',
    'hebrew_title',
  ]);
  if (!title) return null;

  const authors = extractStringList(raw, [
    'authors',
    'author',
    'author_name',
    'authorName',
    'writer',
    'creator',
  ]);
  const author = authors.join(', ') || 'Unknown Author';

  const rawIsbn = extractStringField(raw, [
    'isbn13',
    'isbn_13',
    'isbn',
    'isbn10',
    'isbn_10',
    'danacode',
  ]);
  const isbnMatch = rawIsbn
    ?.replace(/[-\s]/g, '')
    .match(/\b(97[89]\d{10}|\d{9}[\dX])\b/)?.[1];

  const coverUrl = normalizeSimaniaCover(
    raw.cover_url ??
      raw.coverUrl ??
      raw.image_url ??
      raw.imageUrl ??
      raw.image ??
      raw.thumbnail ??
      raw.cover ??
      raw.picture
  );

  const rawGenres = extractStringList(raw, [
    'genre',
    'genres',
    'category',
    'categories',
    'subjects',
    'tags',
  ]);
  const genre =
    pickHebrewWikiGenre(rawGenres, rawGenres) ?? rawGenres[0] ?? null;

  const rawDesc = extractStringField(raw, [
    'description',
    'summary',
    'synopsis',
    'about',
    'overview',
    'blurb',
  ]);
  const description = rawDesc ? stripHtml(rawDesc) : null;

  const simaniaId = extractStringField(raw, ['book_id', 'bookId', 'id']);

  return {
    book: {
      title,
      author,
      isbn: isbnMatch ?? null,
      coverUrl,
      genre,
      description,
    },
    simaniaId,
  };
}

function unwrapBookRecords(value: unknown): Record<string, unknown>[] {
  if (!value) return [];
  if (Array.isArray(value)) {
    return value.filter(
      (item): item is Record<string, unknown> =>
        Boolean(item) && typeof item === 'object' && !Array.isArray(item)
    );
  }
  if (typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    for (const key of ['books', 'results', 'items', 'data', 'records', 'hits']) {
      if (Array.isArray(obj[key])) {
        return unwrapBookRecords(obj[key]);
      }
    }
    // Single book object (e.g. from books_get_details)
    if (obj.book && typeof obj.book === 'object' && !Array.isArray(obj.book)) {
      return [obj.book as Record<string, unknown>];
    }
    if (obj.title || obj.book_title || obj.name) {
      return [obj];
    }
  }
  return [];
}

export function parseSimaniaToolResult(
  result: McpJsonRpcResponse['result']
): SimaniaBookCandidate[] {
  if (!result || result.isError) return [];

  const records: Record<string, unknown>[] = [];

  if (result.structuredContent) {
    records.push(...unwrapBookRecords(result.structuredContent));
  }

  if (records.length === 0 && Array.isArray(result.content)) {
    for (const part of result.content) {
      if (part.type !== 'text' || !part.text?.trim()) continue;
      const text = part.text.trim();
      try {
        const parsed = JSON.parse(text) as unknown;
        records.push(...unwrapBookRecords(parsed));
      } catch {
        // Fallback: extract JSON block if wrapped in prose/markdown
        const jsonBlockMatch = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
        if (jsonBlockMatch?.[1]) {
          try {
            records.push(...unwrapBookRecords(JSON.parse(jsonBlockMatch[1])));
          } catch {
            // Ignore malformed block
          }
        }
      }
    }
  }

  return records
    .map(mapRawSimaniaObject)
    .filter((item): item is SimaniaBookCandidate => Boolean(item));
}

async function callSimaniaTool(
  toolName: string,
  args: Record<string, unknown>
): Promise<SimaniaBookCandidate[]> {
  const session = await ensureSimaniaSession();
  if (!session) return [];

  try {
    let rpcRes = await postMcpRpc(
      {
        jsonrpc: '2.0',
        id: mcpRequestId++,
        method: 'tools/call',
        params: { name: toolName, arguments: args },
      },
      session.sessionId,
      7000
    );

    // Retry once with a fresh session if the server expired our session ID
    if (rpcRes.status === 404 || rpcRes.status === 400) {
      simaniaSession = null;
      const fresh = await ensureSimaniaSession();
      if (!fresh) return [];
      rpcRes = await postMcpRpc(
        {
          jsonrpc: '2.0',
          id: mcpRequestId++,
          method: 'tools/call',
          params: { name: toolName, arguments: args },
        },
        fresh.sessionId,
        7000
      );
    }

    if (rpcRes.status === 403 || rpcRes.status === 429 || rpcRes.status >= 500) {
      simaniaCooldownUntil = Date.now() + 60_000;
      return [];
    }

    return parseSimaniaToolResult(rpcRes.data?.result);
  } catch {
    return [];
  }
}

export async function searchSimaniaCatalogWithIds(
  rawQuery: string,
  limit = 8,
  authorFilter?: string
): Promise<SimaniaBookCandidate[]> {
  const query = rawQuery.trim();
  if (!query) return [];

  const session = await ensureSimaniaSession();
  if (!session) return [];

  const args: Record<string, unknown> = {
    [session.searchQueryArg]: query,
  };
  if (session.searchLimitArg) {
    args[session.searchLimitArg] = limit;
  }
  if (authorFilter?.trim() && session.searchAuthorArg) {
    args[session.searchAuthorArg] = authorFilter.trim();
  }

  const results = await callSimaniaTool(session.searchToolName, args);
  return results.slice(0, limit);
}

export async function searchSimaniaCatalog(
  rawQuery: string,
  limit = 8
): Promise<BookMetadata[]> {
  const candidates = await searchSimaniaCatalogWithIds(rawQuery, limit);
  return candidates.map((c) => c.book);
}

export async function fetchSimaniaBookDetails(
  simaniaId: string
): Promise<BookMetadata | null> {
  if (!simaniaId.trim()) return null;
  const session = await ensureSimaniaSession();
  if (!session?.detailsToolName || !session.detailsIdArg) return null;

  const numericId = /^\d+$/.test(simaniaId) ? Number(simaniaId) : simaniaId;
  const results = await callSimaniaTool(session.detailsToolName, {
    [session.detailsIdArg]: numericId,
  });
  return results[0]?.book ?? null;
}

// ============================================================================
// Library of Congress SRU Catalog (http://lx2.loc.gov:210/LCDB, MODS XML)
// Free, keyless access to 20M+ records including LC's extensive Hebraica catalog
// ============================================================================

function decodeXmlEntities(text: string): string {
  return text
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, num: string) => String.fromCharCode(Number(num)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex: string) =>
      String.fromCharCode(parseInt(hex, 16))
    )
    .replace(/\s+/g, ' ')
    .trim();
}

function cleanLocAuthor(raw: string): string {
  // Library of Congress stores authors as "Oz, Amos, 1939-2018" or "שלו, מאיר, 1948-2023"
  let cleaned = raw
    .replace(/,?\s*\d{4}-(?:\d{4})?\.?$/g, '')
    .replace(/,\s*(?:author|translator|editor|illustrator)\.?$/i, '')
    .replace(/\.$/, '')
    .trim();

  // Flip "Last, First" -> "First Last" when there's a single comma
  const parts = cleaned.split(',').map((p) => p.trim()).filter(Boolean);
  if (parts.length === 2) {
    cleaned = `${parts[1]} ${parts[0]}`;
  }
  return cleaned;
}

export function parseLocModsXml(xml: string, preferHebrew: boolean): BookMetadata[] {
  const modsBlocks = xml.match(/<mods\b[^>]*>[\s\S]*?<\/mods>/gi) ?? [];
  const books: BookMetadata[] = [];

  for (const block of modsBlocks) {
    // Extract all <titleInfo> elements (LOC often provides both transliterated Latin and Hebrew script="Hebr")
    const titleInfoMatches =
      block.match(/<titleInfo\b[^>]*>[\s\S]*?<\/titleInfo>/gi) ?? [];
    const parsedTitles: Array<{ text: string; isHebrew: boolean; isAlt: boolean }> = [];

    for (const ti of titleInfoMatches) {
      const isAlt = /type=["'](?:alternative|uniform)["']/i.test(ti);
      const nonSort = ti.match(/<nonSort\b[^>]*>([\s\S]*?)<\/nonSort>/i)?.[1] ?? '';
      const main = ti.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? '';
      const sub = ti.match(/<subTitle\b[^>]*>([\s\S]*?)<\/subTitle>/i)?.[1] ?? '';
      const combined = decodeXmlEntities(
        `${nonSort}${main}${sub ? `: ${sub}` : ''}`
      )
        .replace(/\s*[/;:]\s*$/, '')
        .trim();
      if (combined) {
        parsedTitles.push({
          text: combined,
          isHebrew: HEBREW_REGEX.test(combined),
          isAlt,
        });
      }
    }

    const chosenTitle = preferHebrew
      ? parsedTitles.find((t) => t.isHebrew && !t.isAlt) ??
        parsedTitles.find((t) => t.isHebrew) ??
        parsedTitles.find((t) => !t.isAlt) ??
        parsedTitles[0]
      : parsedTitles.find((t) => !t.isAlt) ?? parsedTitles[0];

    if (!chosenTitle) continue;

    // Extract personal author names
    const nameMatches =
      block.match(/<name\b[^>]*type=["']personal["'][^>]*>[\s\S]*?<\/name>/gi) ??
      [];
    const authorCandidates: Array<{ name: string; isHebrew: boolean }> = [];
    for (const nm of nameMatches) {
      const nameParts = Array.from(
        nm.matchAll(/<namePart\b(?:\s+type=["']([^"']+)["'])?[^>]*>([\s\S]*?)<\/namePart>/gi)
      );
      const nonDateParts = nameParts
        .filter((m) => m[1]?.toLowerCase() !== 'date')
        .map((m) => decodeXmlEntities(m[2]))
        .filter(Boolean);
      const rawAuthor = nonDateParts.join(' ');
      if (rawAuthor) {
        const cleaned = cleanLocAuthor(rawAuthor);
        if (cleaned) {
          authorCandidates.push({
            name: cleaned,
            isHebrew: HEBREW_REGEX.test(cleaned),
          });
        }
      }
    }

    const chosenAuthors = preferHebrew
      ? authorCandidates.filter((a) => a.isHebrew).map((a) => a.name)
      : [];
    const finalAuthor =
      Array.from(
        new Set(
          chosenAuthors.length > 0
            ? chosenAuthors
            : authorCandidates.slice(0, 2).map((a) => a.name)
        )
      ).join(', ') || 'Unknown Author';

    // Extract ISBN
    const isbnMatches = Array.from(
      block.matchAll(/<identifier\b[^>]*type=["']isbn["'][^>]*>([\s\S]*?)<\/identifier>/gi)
    );
    const isbns = isbnMatches
      .map((m) =>
        decodeXmlEntities(m[1])
          .replace(/[-\s]/g, '')
          .match(/\b(97[89]\d{10}|\d{9}[\dX])\b/)?.[1]
      )
      .filter((id): id is string => Boolean(id));
    const isbn = isbns.find((id) => id.length === 13) ?? isbns[0] ?? null;

    // Extract subjects/genres
    const topics = Array.from(
      block.matchAll(/<(?:topic|genre)\b[^>]*>([\s\S]*?)<\/(?:topic|genre)>/gi)
    )
      .map((m) => decodeXmlEntities(m[1]))
      .filter(Boolean);
    const genre = pickHebrewWikiGenre(topics, topics);

    // Extract abstract/description
    const abstractMatch = block.match(/<abstract\b[^>]*>([\s\S]*?)<\/abstract>/i);
    const description = abstractMatch ? decodeXmlEntities(abstractMatch[1]) : null;

    books.push({
      title: chosenTitle.text,
      author: finalAuthor,
      isbn,
      coverUrl: null,
      genre,
      description,
    });
  }

  return books;
}

export async function searchLocCatalog(
  rawQuery: string,
  limit = 6
): Promise<BookMetadata[]> {
  const query = rawQuery.trim();
  if (!query) return [];

  const preferHebrew = HEBREW_REGEX.test(query);
  const safeQuery = query.replace(/["\\]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!safeQuery) return [];

  try {
    const params = new URLSearchParams({
      version: '1.1',
      operation: 'searchRetrieve',
      query: `cql.anywhere="${safeQuery}"`,
      maximumRecords: String(Math.min(Math.max(limit, 4), 10)),
      recordSchema: 'mods',
    });

    const res = await fetch(`${LOC_SRU_URL}?${params.toString()}`, {
      headers: DEFAULT_HEADERS,
      signal: AbortSignal.timeout(6000),
    });
    if (!res.ok) return [];

    const xml = await res.text();
    return parseLocModsXml(xml, preferHebrew).slice(0, limit);
  } catch {
    return [];
  }
}
