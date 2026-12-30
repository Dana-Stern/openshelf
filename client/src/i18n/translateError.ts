import type { TFunction } from 'i18next';
import { ApiError } from '../lib/api';

const KNOWN_ERROR_KEYS: Record<string, string> = {
  'Unable to reach the server. Please try again.': 'errors.network',
  'Invalid email or password': 'errors.invalidCredentials',
  'An account with this email already exists': 'errors.emailExists',
  'Authentication required': 'errors.authRequired',
  'Invalid or expired token': 'errors.invalidToken',
  'This book is not currently available to borrow': 'errors.bookNotAvailable',
  'You must be accepted friends with this user to view their library':
    'errors.notFriends',
  'You cannot send a friend request to yourself': 'errors.selfFriendRequest',
  'You are already friends with this user': 'errors.alreadyFriends',
  'Friend request already sent': 'errors.friendRequestExists',
  'This user has already sent you a friend request. Check your incoming requests to accept it.':
    'errors.incomingFriendRequestExists',
  'Book search service is temporarily unavailable. Please try again in a moment.':
    'errors.searchUnavailable',
  'Could not identify a book title or author from this photo. Try a clearer cover image or enter the details manually.':
    'errors.coverUnreadable',
  'Please upload a valid bookshelf image (JPEG, PNG, or WebP, up to 10 MB).':
    'addBook.shelf.invalidImageType',
  'Image file is too large. Maximum size is 10 MB.': 'addBook.imageTooLarge',
  'Failed to scan the bookshelf photo with Gemini Vision. Please try again.':
    'addBook.shelf.scanError',
};

export function translateApiError(
  err: unknown,
  t: TFunction,
  fallbackKey: string
): string {
  if (err instanceof ApiError) {
    const mappedKey = KNOWN_ERROR_KEYS[err.message];
    if (mappedKey) {
      return t(mappedKey);
    }
    return err.message || t(fallbackKey);
  }
  return t(fallbackKey);
}
