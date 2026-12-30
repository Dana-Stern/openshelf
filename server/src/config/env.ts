import dotenv from 'dotenv';

dotenv.config();

const nodeEnv = process.env.NODE_ENV ?? 'development';
const jwtSecret =
  process.env.JWT_SECRET ??
  (nodeEnv === 'production' ? '' : 'openshelf-dev-secret-change-me');

if (!jwtSecret) {
  throw new Error('JWT_SECRET environment variable is required in production');
}

export const env = {
  port: Number(process.env.PORT ?? 4000),
  nodeEnv,
  clientUrl: process.env.CLIENT_URL ?? 'http://localhost:5173',
  databaseUrl: process.env.DATABASE_URL ?? '',
  jwtSecret,
  jwtExpiresIn: process.env.JWT_EXPIRES_IN ?? '7d',
  geminiApiKey: process.env.GEMINI_API_KEY ?? '',
  geminiModel: process.env.GEMINI_MODEL ?? 'gemini-3.5-flash-lite',
  googleBooksApiKey: process.env.GOOGLE_BOOKS_API_KEY ?? '',
  nliApiKey: process.env.NLI_API_KEY ?? '',
};
