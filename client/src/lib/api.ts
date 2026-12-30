import type {
  AuthResponse,
  LoginCredentials,
  RegisterCredentials,
  User,
} from '../types/auth';
import type {
  Book,
  BookSearchResult,
  CreateBookInput,
  RecognizedBook,
  ShelfRecognizedBook,
} from '../types/book';
import type { BorrowRequestItem, BorrowsOverview } from '../types/borrow';
import type {
  FriendLibraryResponse,
  FriendshipRecord,
  FriendsOverview,
  UserSearchResult,
} from '../types/friend';

export const TOKEN_STORAGE_KEY = 'openshelf_token';

export function getStoredToken(): string | null {
  try {
    return localStorage.getItem(TOKEN_STORAGE_KEY);
  } catch {
    return null;
  }
}

export function setStoredToken(token: string): void {
  try {
    localStorage.setItem(TOKEN_STORAGE_KEY, token);
  } catch {
    // Ignore storage quota / private mode errors
  }
}

export function clearStoredToken(): void {
  try {
    localStorage.removeItem(TOKEN_STORAGE_KEY);
  } catch {
    // Ignore storage errors
  }
}

export class ApiError extends Error {
  public readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
    this.name = 'ApiError';
  }
}

interface RequestOptions extends RequestInit {
  token?: string | null;
}

export async function apiRequest<T>(
  path: string,
  options: RequestOptions = {}
): Promise<T> {
  const { token, headers, ...rest } = options;
  const authToken = token === undefined ? getStoredToken() : token;
  const isFormData = rest.body instanceof FormData;

  const requestHeaders = new Headers(headers);
  if (rest.body && !isFormData && !requestHeaders.has('Content-Type')) {
    requestHeaders.set('Content-Type', 'application/json');
  }
  if (authToken) {
    requestHeaders.set('Authorization', `Bearer ${authToken}`);
  }

  let response: Response;
  try {
    response = await fetch(`/api${path}`, {
      ...rest,
      headers: requestHeaders,
    });
  } catch {
    throw new ApiError(0, 'Unable to reach the server. Please try again.');
  }

  if (response.status === 204) {
    return undefined as T;
  }

  const contentType = response.headers.get('content-type') ?? '';
  const data = contentType.includes('application/json')
    ? await response.json()
    : null;

  if (!response.ok) {
    const message =
      data && typeof data === 'object' && 'error' in data && typeof data.error === 'string'
        ? data.error
        : 'Request failed. Please try again.';
    throw new ApiError(response.status, message);
  }

  return data as T;
}

export const authApi = {
  register(credentials: RegisterCredentials): Promise<AuthResponse> {
    return apiRequest<AuthResponse>('/auth/register', {
      method: 'POST',
      body: JSON.stringify(credentials),
      token: null,
    });
  },

  login(credentials: LoginCredentials): Promise<AuthResponse> {
    return apiRequest<AuthResponse>('/auth/login', {
      method: 'POST',
      body: JSON.stringify(credentials),
      token: null,
    });
  },

  me(token: string): Promise<{ user: User }> {
    return apiRequest<{ user: User }>('/auth/me', {
      method: 'GET',
      token,
    });
  },
};

export const booksApi = {
  search(query: string): Promise<{ books: BookSearchResult[] }> {
    const params = new URLSearchParams({ q: query });
    return apiRequest<{ books: BookSearchResult[] }>(
      `/books/search?${params.toString()}`,
      {
        method: 'GET',
      }
    );
  },

  recognize(file: File): Promise<{ book: RecognizedBook }> {
    const formData = new FormData();
    formData.append('image', file);
    return apiRequest<{ book: RecognizedBook }>('/books/recognize', {
      method: 'POST',
      body: formData,
    });
  },

  recognizeShelf(file: File): Promise<{ books: ShelfRecognizedBook[] }> {
    const formData = new FormData();
    formData.append('image', file);
    return apiRequest<{ books: ShelfRecognizedBook[] }>('/books/recognize-shelf', {
      method: 'POST',
      body: formData,
    });
  },

  create(data: CreateBookInput): Promise<{ book: Book }> {
    return apiRequest<{ book: Book }>('/books', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  },

  createBulk(books: CreateBookInput[]): Promise<{ books: Book[] }> {
    return apiRequest<{ books: Book[] }>('/books/bulk', {
      method: 'POST',
      body: JSON.stringify({ books }),
    });
  },

  getMyBooks(): Promise<{ books: Book[] }> {
    return apiRequest<{ books: Book[] }>('/books/my', {
      method: 'GET',
    });
  },

  delete(bookId: string): Promise<void> {
    return apiRequest<void>(`/books/${encodeURIComponent(bookId)}`, {
      method: 'DELETE',
    });
  },
};

export const usersApi = {
  search(query: string): Promise<{ users: UserSearchResult[] }> {
    const params = new URLSearchParams({ q: query });
    return apiRequest<{ users: UserSearchResult[] }>(
      `/users/search?${params.toString()}`,
      { method: 'GET' }
    );
  },
};

export const friendsApi = {
  getAll(): Promise<FriendsOverview> {
    return apiRequest<FriendsOverview>('/friends', { method: 'GET' });
  },

  sendRequest(addresseeId: string): Promise<{ friendship: FriendshipRecord }> {
    return apiRequest<{ friendship: FriendshipRecord }>('/friends/request', {
      method: 'POST',
      body: JSON.stringify({ addresseeId }),
    });
  },

  respond(
    friendshipId: string,
    action: 'ACCEPT' | 'REJECT'
  ): Promise<{ friendship: FriendshipRecord }> {
    return apiRequest<{ friendship: FriendshipRecord }>(
      `/friends/${encodeURIComponent(friendshipId)}/respond`,
      {
        method: 'PATCH',
        body: JSON.stringify({ action }),
      }
    );
  },

  getFriendBooks(friendId: string): Promise<FriendLibraryResponse> {
    return apiRequest<FriendLibraryResponse>(
      `/friends/${encodeURIComponent(friendId)}/books`,
      { method: 'GET' }
    );
  },
};

export const borrowsApi = {
  getAll(): Promise<BorrowsOverview> {
    return apiRequest<BorrowsOverview>('/borrows', { method: 'GET' });
  },

  requestBorrow(bookId: string): Promise<{ borrowRequest: BorrowRequestItem }> {
    return apiRequest<{ borrowRequest: BorrowRequestItem }>('/borrows/request', {
      method: 'POST',
      body: JSON.stringify({ bookId }),
    });
  },

  approve(requestId: string): Promise<{ borrowRequest: BorrowRequestItem }> {
    return apiRequest<{ borrowRequest: BorrowRequestItem }>(
      `/borrows/${encodeURIComponent(requestId)}/approve`,
      { method: 'PATCH' }
    );
  },

  reject(requestId: string): Promise<{ borrowRequest: BorrowRequestItem }> {
    return apiRequest<{ borrowRequest: BorrowRequestItem }>(
      `/borrows/${encodeURIComponent(requestId)}/reject`,
      { method: 'PATCH' }
    );
  },

  requestReturn(
    requestId: string
  ): Promise<{ borrowRequest: BorrowRequestItem; book: Book }> {
    return apiRequest<{ borrowRequest: BorrowRequestItem; book: Book }>(
      `/borrows/${encodeURIComponent(requestId)}/request-return`,
      { method: 'PATCH' }
    );
  },

  markReturned(
    requestId: string
  ): Promise<{ borrowRequest: BorrowRequestItem; book: Book }> {
    return apiRequest<{ borrowRequest: BorrowRequestItem; book: Book }>(
      `/borrows/${encodeURIComponent(requestId)}/return`,
      { method: 'PATCH' }
    );
  },
};
