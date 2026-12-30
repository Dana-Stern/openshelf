import bcrypt from 'bcryptjs';
import type { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { env } from '../config/env';
import { authMiddleware } from '../middlewares/auth.middleware';
import {
  loginUser,
  registerUser,
  signToken,
  verifyToken,
} from '../services/auth.service';
import { AppError } from '../utils/errors';

const { prismaMock } = vi.hoisted(() => ({
  prismaMock: {
    user: {
      findUnique: vi.fn(),
      create: vi.fn(),
    },
  },
}));

vi.mock('../lib/prisma', () => ({
  prisma: prismaMock,
}));

describe('Auth service & middleware', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('registerUser', () => {
    it('hashes password with bcrypt, normalizes email, and returns JWT + safe user', async () => {
      prismaMock.user.findUnique.mockResolvedValue(null);
      prismaMock.user.create.mockImplementation(
        async ({
          data,
        }: {
          data: { name: string; email: string; passwordHash: string };
        }) => ({
          id: 'user-1',
          name: data.name,
          email: data.email,
          createdAt: new Date('2026-01-01T00:00:00.000Z'),
        })
      );

      const result = await registerUser({
        name: '  Jane Austen  ',
        email: '  JANE@Example.com  ',
        password: 'StrongPassword123!',
      });

      expect(prismaMock.user.findUnique).toHaveBeenCalledWith({
        where: { email: 'jane@example.com' },
        select: { id: true },
      });

      const createCall = prismaMock.user.create.mock.calls[0][0] as {
        data: { name: string; email: string; passwordHash: string };
      };
      expect(createCall.data.name).toBe('Jane Austen');
      expect(createCall.data.email).toBe('jane@example.com');
      expect(createCall.data.passwordHash).not.toBe('StrongPassword123!');
      expect(createCall.data.passwordHash.startsWith('$2')).toBe(true);
      await expect(
        bcrypt.compare('StrongPassword123!', createCall.data.passwordHash)
      ).resolves.toBe(true);

      expect(result.user.id).toBe('user-1');
      expect(result.user.email).toBe('jane@example.com');
      expect('passwordHash' in result.user).toBe(false);
      expect(verifyToken(result.token)).toEqual({ sub: 'user-1' });
    });

    it('rejects duplicate email with 409', async () => {
      prismaMock.user.findUnique.mockResolvedValue({ id: 'existing-1' });

      await expect(
        registerUser({
          name: 'Jane',
          email: 'jane@example.com',
          password: 'StrongPassword123!',
        })
      ).rejects.toMatchObject({
        statusCode: 409,
      });
      expect(prismaMock.user.create).not.toHaveBeenCalled();
    });

    it('rejects short passwords with 400', async () => {
      await expect(
        registerUser({
          name: 'Jane',
          email: 'jane@example.com',
          password: 'short',
        })
      ).rejects.toMatchObject({
        statusCode: 400,
      });
    });
  });

  describe('loginUser', () => {
    it('verifies bcrypt password and returns JWT + safe user', async () => {
      const passwordHash = await bcrypt.hash('MySecretPass123!', 10);
      prismaMock.user.findUnique.mockResolvedValue({
        id: 'user-2',
        name: 'Frank Herbert',
        email: 'frank@example.com',
        passwordHash,
        createdAt: new Date('2026-01-01T00:00:00.000Z'),
      });

      const result = await loginUser({
        email: 'FRANK@example.com',
        password: 'MySecretPass123!',
      });

      expect(result.user).toEqual({
        id: 'user-2',
        name: 'Frank Herbert',
        email: 'frank@example.com',
        createdAt: new Date('2026-01-01T00:00:00.000Z'),
      });
      expect('passwordHash' in result.user).toBe(false);
      expect(verifyToken(result.token)).toEqual({ sub: 'user-2' });
    });

    it('rejects incorrect password with 401', async () => {
      const passwordHash = await bcrypt.hash('CorrectPassword123!', 10);
      prismaMock.user.findUnique.mockResolvedValue({
        id: 'user-2',
        name: 'Frank Herbert',
        email: 'frank@example.com',
        passwordHash,
        createdAt: new Date(),
      });

      await expect(
        loginUser({
          email: 'frank@example.com',
          password: 'WrongPassword!',
        })
      ).rejects.toMatchObject({
        statusCode: 401,
      });
    });

    it('rejects unknown email with 401', async () => {
      prismaMock.user.findUnique.mockResolvedValue(null);

      await expect(
        loginUser({
          email: 'nobody@example.com',
          password: 'SomePassword123!',
        })
      ).rejects.toMatchObject({
        statusCode: 401,
      });
    });
  });

  describe('JWT signToken & verifyToken', () => {
    it('generates and verifies a valid token', () => {
      const token = signToken('user-42');
      expect(verifyToken(token)).toEqual({ sub: 'user-42' });
    });

    it('rejects malformed or tampered tokens with 401', () => {
      expect(() => verifyToken('not.a.valid.jwt')).toThrow(AppError);
      try {
        verifyToken('not.a.valid.jwt');
      } catch (err) {
        expect((err as AppError).statusCode).toBe(401);
      }

      const wrongSecretToken = jwt.sign({ sub: 'user-42' }, 'different-secret');
      expect(() => verifyToken(wrongSecretToken)).toThrow(AppError);
    });

    it('rejects expired tokens with 401', () => {
      const expiredToken = jwt.sign({ sub: 'user-42' }, env.jwtSecret, {
        expiresIn: -10,
      });
      try {
        verifyToken(expiredToken);
        expect.fail('Expected expired token to throw');
      } catch (err) {
        expect(err).toBeInstanceOf(AppError);
        expect((err as AppError).statusCode).toBe(401);
      }
    });
  });

  describe('authMiddleware', () => {
    function createMockReqRes(authorization?: string) {
      const req = {
        headers: authorization !== undefined ? { authorization } : {},
      } as unknown as Request;
      const res = {} as Response;
      const next = vi.fn() as unknown as NextFunction;
      return { req, res, next };
    }

    it('rejects missing Authorization header with 401', async () => {
      const { req, res, next } = createMockReqRes();
      await authMiddleware(req, res, next);

      expect(next).toHaveBeenCalledTimes(1);
      const passedErr = (next as unknown as ReturnType<typeof vi.fn>).mock
        .calls[0][0] as AppError;
      expect(passedErr).toBeInstanceOf(AppError);
      expect(passedErr.statusCode).toBe(401);
    });

    it('rejects non-Bearer or invalid token with 401', async () => {
      const nonBearer = createMockReqRes('Basic abc123');
      await authMiddleware(nonBearer.req, nonBearer.res, nonBearer.next);
      const err1 = (nonBearer.next as unknown as ReturnType<typeof vi.fn>).mock
        .calls[0][0] as AppError;
      expect(err1.statusCode).toBe(401);

      const invalid = createMockReqRes('Bearer invalid.token.here');
      await authMiddleware(invalid.req, invalid.res, invalid.next);
      const err2 = (invalid.next as unknown as ReturnType<typeof vi.fn>).mock
        .calls[0][0] as AppError;
      expect(err2.statusCode).toBe(401);
    });

    it('rejects valid token when user no longer exists in DB', async () => {
      prismaMock.user.findUnique.mockResolvedValue(null);
      const token = signToken('deleted-user');
      const { req, res, next } = createMockReqRes(`Bearer ${token}`);

      await authMiddleware(req, res, next);

      const passedErr = (next as unknown as ReturnType<typeof vi.fn>).mock
        .calls[0][0] as AppError;
      expect(passedErr).toBeInstanceOf(AppError);
      expect(passedErr.statusCode).toBe(401);
    });

    it('attaches req.user and calls next() for a valid Bearer token', async () => {
      const dbUser = {
        id: 'user-99',
        email: 'reader@example.com',
        name: 'Avid Reader',
        createdAt: new Date('2026-01-01T00:00:00.000Z'),
      };
      prismaMock.user.findUnique.mockResolvedValue(dbUser);
      const token = signToken('user-99');
      const { req, res, next } = createMockReqRes(`Bearer ${token}`);

      await authMiddleware(req, res, next);

      expect(req.user).toEqual(dbUser);
      expect(next).toHaveBeenCalledWith();
    });
  });
});
