import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  fetchSimaniaBookDetails,
  parseLocModsXml,
  parseMcpResponseBody,
  resetSimaniaStateForTests,
  searchLocCatalog,
  searchSimaniaCatalogWithIds,
} from '../services/simaniaCatalog.service';

describe('Simania MCP & Library of Congress catalogs', () => {
  const originalFetch = global.fetch;

  beforeEach(() => {
    resetSimaniaStateForTests();
  });

  afterEach(() => {
    global.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  describe('parseMcpResponseBody', () => {
    it('parses standard JSON-RPC responses', () => {
      const parsed = parseMcpResponseBody(
        JSON.stringify({ jsonrpc: '2.0', id: 1, result: { tools: [] } }),
        'application/json'
      );
      expect(parsed?.result?.tools).toEqual([]);
    });

    it('parses Server-Sent Events (text/event-stream) MCP responses', () => {
      const sse = [
        'event: message',
        'data: {"jsonrpc":"2.0","id":2,"result":{"content":[{"type":"text","text":"[]"}]}}',
        '',
      ].join('\n');
      const parsed = parseMcpResponseBody(sse, 'text/event-stream');
      expect(parsed?.result?.content?.[0]?.text).toBe('[]');
    });
  });

  describe('Simania MCP client', () => {
    it('discovers tools dynamically, searches Hebrew books, and fetches book details', async () => {
      const fetchMock = vi.fn(async (_url: unknown, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body ?? '{}')) as {
          method?: string;
          params?: { name?: string; arguments?: Record<string, unknown> };
        };

        if (body.method === 'initialize') {
          return new Response(
            JSON.stringify({
              jsonrpc: '2.0',
              id: 1,
              result: { protocolVersion: '2025-03-26' },
            }),
            {
              status: 200,
              headers: {
                'content-type': 'application/json',
                'mcp-session-id': 'sim-session-123',
              },
            }
          );
        }

        if (body.method === 'notifications/initialized') {
          return new Response('', { status: 202 });
        }

        if (body.method === 'tools/list') {
          return new Response(
            JSON.stringify({
              jsonrpc: '2.0',
              id: 2,
              result: {
                tools: [
                  {
                    name: 'books_search',
                    inputSchema: {
                      properties: {
                        query: { type: 'string' },
                        limit: { type: 'number' },
                      },
                    },
                  },
                  {
                    name: 'books_get_details',
                    inputSchema: {
                      properties: { book_id: { type: 'number' } },
                    },
                  },
                ],
              },
            }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          );
        }

        if (
          body.method === 'tools/call' &&
          body.params?.name === 'books_search'
        ) {
          expect(body.params.arguments).toEqual({
            query: 'האישה בחלון',
            limit: 5,
          });
          return new Response(
            JSON.stringify({
              jsonrpc: '2.0',
              id: 3,
              result: {
                content: [
                  {
                    type: 'text',
                    text: JSON.stringify({
                      books: [
                        {
                          id: 983741,
                          title: 'האישה בחלון',
                          author: 'א"ג פין',
                          cover_url: '/bookimages/covers98/983741.jpg',
                          categories: ['ספרי מתח'],
                          isbn: '978-965-560-001-2',
                        },
                      ],
                    }),
                  },
                ],
              },
            }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          );
        }

        if (
          body.method === 'tools/call' &&
          body.params?.name === 'books_get_details'
        ) {
          expect(body.params.arguments).toEqual({ book_id: 983741 });
          return new Response(
            JSON.stringify({
              jsonrpc: '2.0',
              id: 4,
              result: {
                content: [
                  {
                    type: 'text',
                    text: JSON.stringify({
                      id: 983741,
                      title: 'האישה בחלון',
                      author: 'א"ג פין',
                      description: '<p>מותחן פסיכולוגי סוחף.<br/>רב מכר עולמי.</p>',
                    }),
                  },
                ],
              },
            }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          );
        }

        return new Response('', { status: 404 });
      });

      global.fetch = fetchMock as unknown as typeof fetch;

      const results = await searchSimaniaCatalogWithIds('האישה בחלון', 5);
      expect(results).toHaveLength(1);
      expect(results[0].simaniaId).toBe('983741');
      expect(results[0].book).toEqual({
        title: 'האישה בחלון',
        author: 'א"ג פין',
        isbn: '9789655600012',
        coverUrl: 'https://simania.co.il/bookimages/covers98/983741.jpg',
        genre: 'Thriller',
        description: null,
      });

      const details = await fetchSimaniaBookDetails('983741');
      expect(details?.description).toBe('מותחן פסיכולוגי סוחף.\nרב מכר עולמי.');
    });

    it('fails gracefully and cools down on HTTP 403/429 without throwing', async () => {
      const fetchMock = vi.fn(
        async () => new Response('Forbidden', { status: 403 })
      );
      global.fetch = fetchMock as unknown as typeof fetch;

      const first = await searchSimaniaCatalogWithIds('המטופלת השקטה', 5);
      const second = await searchSimaniaCatalogWithIds('פונטנלה', 5);

      expect(first).toEqual([]);
      expect(second).toEqual([]);
      // Second call skipped immediately due to cooldown
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });
  });

  describe('Library of Congress SRU (MODS XML)', () => {
    it('prefers Hebrew script title & author and extracts ISBN, genre, and abstract', () => {
      const sampleXml = `
        <searchRetrieveResponse>
          <records>
            <record>
              <recordData>
                <mods>
                  <titleInfo>
                    <title>Fontanelah</title>
                  </titleInfo>
                  <titleInfo script="Hebr">
                    <title>פונטנלה</title>
                  </titleInfo>
                  <name type="personal">
                    <namePart>Shalev, Meir</namePart>
                    <namePart type="date">1948-2023</namePart>
                  </name>
                  <name type="personal" script="Hebr">
                    <namePart>שלו, מאיר</namePart>
                  </name>
                  <identifier type="isbn">978-965-13-1555-8</identifier>
                  <subject>
                    <topic>Israeli fiction</topic>
                  </subject>
                  <abstract>רומן מאת מאיר שלו.</abstract>
                </mods>
              </recordData>
            </record>
          </records>
        </searchRetrieveResponse>
      `;

      const books = parseLocModsXml(sampleXml, true);
      expect(books).toEqual([
        {
          title: 'פונטנלה',
          author: 'מאיר שלו',
          isbn: '9789651315558',
          coverUrl: null,
          genre: 'Fiction',
          description: 'רומן מאת מאיר שלו.',
        },
      ]);
    });

    it('returns empty array gracefully on network failure', async () => {
      global.fetch = vi.fn(async () => {
        throw new Error('Network down');
      }) as unknown as typeof fetch;

      await expect(searchLocCatalog('פונטנלה', 5)).resolves.toEqual([]);
    });
  });
});
