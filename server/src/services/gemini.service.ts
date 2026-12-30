import { GoogleGenAI, Type } from '@google/genai';
import { env } from '../config/env';
import { AppError } from '../utils/errors';

export interface ExtractedBookInfo {
  title: string;
  author: string;
}

function parseJsonResponse(raw: string): ExtractedBookInfo {
  const cleaned = raw
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  const parsed = JSON.parse(cleaned) as Partial<ExtractedBookInfo>;

  return {
    title: typeof parsed.title === 'string' ? parsed.title.trim() : '',
    author: typeof parsed.author === 'string' ? parsed.author.trim() : '',
  };
}

export async function extractBookFromCoverImage(
  imageBuffer: Buffer,
  mimeType: string
): Promise<ExtractedBookInfo> {
  if (!env.geminiApiKey) {
    throw new AppError(
      503,
      'GEMINI_API_KEY is not configured on the server. Add it to server/.env and restart the server.'
    );
  }

  const ai = new GoogleGenAI({ apiKey: env.geminiApiKey });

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
