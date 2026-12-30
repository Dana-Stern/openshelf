import type { User } from './auth';
import type { Book } from './book';

export type FriendshipStatus = 'PENDING' | 'ACCEPTED' | 'REJECTED';

export interface UserFriendshipState {
  id: string;
  status: FriendshipStatus;
  direction: 'INCOMING' | 'OUTGOING';
}

export interface UserSearchResult extends User {
  friendship: UserFriendshipState | null;
}

export interface FriendWithBookCount extends User {
  bookCount: number;
}

export interface FriendListItem {
  friendshipId: string;
  since: string;
  user: FriendWithBookCount;
}

export interface FriendRequestItem {
  id: string;
  status: FriendshipStatus;
  createdAt: string;
  user: User;
}

export interface FriendsOverview {
  friends: FriendListItem[];
  incomingRequests: FriendRequestItem[];
  outgoingRequests: FriendRequestItem[];
}

export interface FriendLibraryResponse {
  friend: User;
  books: Book[];
}

export interface FriendshipRecord {
  id: string;
  requesterId: string;
  addresseeId: string;
  status: FriendshipStatus;
  createdAt: string;
  requester: User;
  addressee: User;
}
