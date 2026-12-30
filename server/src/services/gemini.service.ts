import { GoogleGenAI, Type } from '@google/genai';
import { env } from '../config/env';
import { AppError } from '../utils/errors';

export interface ExtractedBookInfo {
  title: string;
  author: string;
}

export type DetectionConfidence = 'high' | 'medium' | 'low';

export interface ShelfBookDetection {
  title: string;
  author: string;
  confidence: DetectionConfidence;
}

function createGeminiClient(): GoogleGenAI {
  if (!env.geminiApiKey) {
    throw new AppError(
      503,
      'GEMINI_API_KEY is not configured on the server. Add it to server/.env and restart the server.'
    );
  }
  return new GoogleGenAI({ apiKey: env.geminiApiKey });
}

function stripMarkdownFences(raw: string): string {
  return raw
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
}

function parseJsonResponse(raw: string): ExtractedBookInfo {
  const parsed = JSON.parse(stripMarkdownFences(raw)) as Partial<ExtractedBookInfo>;

  return {
    title: typeof parsed.title === 'string' ? parsed.title.trim() : '',
    author: typeof parsed.author === 'string' ? parsed.author.trim() : '',
  };
}

function normalizeConfidence(value: unknown): DetectionConfidence {
  if (typeof value === 'string') {
    const lower = value.trim().toLowerCase();
    if (lower === 'high' || lower === 'medium' || lower === 'low') {
      return lower;
    }
  }
  return 'medium';
}

function parseShelfJsonResponse(raw: string): ShelfBookDetection[] {
  const cleaned = stripMarkdownFences(raw);
  if (!cleaned) return [];

  const parsed: unknown = JSON.parse(cleaned);
  if (!Array.isArray(parsed)) {
    throw new Error('Expected JSON array from Gemini shelf response');
  }

  const results: ShelfBookDetection[] = [];
  for (const item of parsed) {
    if (!item || typeof item !== 'object') continue;
    const record = item as Record<string, unknown>;
    const title = typeof record.title === 'string' ? record.title.trim() : '';
    const author = typeof record.author === 'string' ? record.author.trim() : '';
    if (!title) continue;

    results.push({
      title: title.slice(0, 200),
      author: author.slice(0, 200),
      confidence: normalizeConfidence(record.confidence),
    });

    if (results.length >= 100) break;
  }

  return results;
}

export async function extractBookFromCoverImage(
  imageBuffer: Buffer,
  mimeType: string
): Promise<ExtractedBookInfo> {
  const ai = createGeminiClient();

  let rawText = '';
  try {
    const response = await ai.models.generateContent({
      model: env.geminiModel,
      contents: [
        {
          role: 'user',
          parts: [
            {
              inlineData: {
                mimeType,
                data: imageBuffer.toString('base64'),
              },
            },
            {
              text: [
                'Examine this book cover photo and extract the book title and author.',
                'CRITICAL: Extract the title and author in the EXACT original language and script printed on the book cover (for example, if the cover is in Hebrew, output Hebrew text; if in English, output English text). Do NOT translate the title or author into another language.',
                'Return ONLY a JSON object with string fields "title" and "author".',
                'If the subtitle is clearly part of the cover, you may include it or just return the main title.',
                'If multiple authors are shown, separate them with a comma.',
                'If the image does not show a readable book cover, return empty strings for title and author.',
              ].join(' '),
            },
          ],
        },
      ],
      config: {
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            title: {
              type: Type.STRING,
              description: 'The book title visible on the cover.',
            },
            author: {
              type: Type.STRING,
              description: 'The book author name(s) visible on the cover.',
            },
          },
          required: ['title', 'author'],
        },
      },
    });

    rawText = response.text ?? '';
  } catch (err) {
    console.error('Gemini Vision API error:', err);
    throw new AppError(
      502,
      'Failed to analyze the book cover with Gemini Vision. Check your GEMINI_API_KEY and try again.'
    );
  }

  if (!rawText.trim()) {
    throw new AppError(
      422,
      'Could not read book details from this image. Try a clearer photo or enter details manually.'
    );
  }

  let extracted: ExtractedBookInfo;
  try {
    extracted = parseJsonResponse(rawText);
  } catch (err) {
    console.error('Failed to parse Gemini JSON response:', rawText, err);
    throw new AppError(
      502,
      'Received an unexpected response while reading the book cover. Please try again.'
    );
  }

  if (!extracted.title && !extracted.author) {
    throw new AppError(
      422,
      'Could not identify a book title or author from this photo. Try a clearer cover image or enter the details manually.'
    );
  }

  return extracted;
}

export async function extractBooksFromShelfImage(
  imageBuffer: Buffer,
  mimeType: string
): Promise<ShelfBookDetection[]> {
  const ai = createGeminiClient();

  let rawText = '';
  try {
    const response = await ai.models.generateContent({
      model: env.geminiModel,
      contents: [
        {
          role: 'user',
          parts: [
            {
              inlineData: {
                mimeType,
                data: imageBuffer.toString('base64'),
              },
            },
            {
              text: [
                'Carefully examine this bookshelf photo and identify every readable book spine and cover.',
                'Scan systematically shelf by shelf, from top to bottom and left to right.',
                'CRITICAL LANGUAGE RULE: Preserve each book title and author in the EXACT original language and script printed on the book (for example, keep Hebrew titles in Hebrew and English titles in English). Do NOT translate titles or authors into another language.',
                'If two clearly distinct physical copies of the same book sit on the shelf, include a separate entry for each physical copy.',
                'If a book spine is completely blurry, dark, cut off, or unreadable, SKIP it completely — do NOT guess or hallucinate titles.',
                'If an author is not visible on the spine, set "author" to an empty string "".',
                'For each detected book, set "confidence" to "high" (clearly readable), "medium" (partially angled/faint but likely right), or "low" (uncertain text that the user should verify).',
                'Return ONLY a JSON array of objects with fields "title", "author", and "confidence". Return [] if no readable books are visible.',
              ].join(' '),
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
              title: {
                type: Type.STRING,
                description:
                  'Book title in the exact original language printed on the spine or cover.',
              },
              author: {
                type: Type.STRING,
                description:
                  'Author name in the original language if visible, otherwise empty string.',
              },
              confidence: {
                type: Type.STRING,
                enum: ['high', 'medium', 'low'],
                description: 'Readability confidence level.',
              },
            },
            required: ['title', 'author', 'confidence'],
          },
        },
      },
    });

    rawText = response.text ?? '';
  } catch (err) {
    console.error('Gemini Vision shelf scan error:', err);
    throw new AppError(
      502,
      'Failed to scan the bookshelf photo with Gemini Vision. Please try again.'
    );
  }

  if (!rawText.trim()) {
    return [];
  }

  try {
    return parseShelfJsonResponse(rawText);
  } catch (err) {
    console.error('Failed to parse Gemini shelf JSON response:', rawText, err);
    throw new AppError(
      502,
      'Received an unexpected response while scanning the bookshelf. Please try again.'
    );
  }
}
