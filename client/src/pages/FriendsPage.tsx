import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import Navbar from '../components/Navbar';
import { ApiError, friendsApi, usersApi } from '../lib/api';
import type { FriendsOverview, UserSearchResult } from '../types/friend';

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
  }
  return name.slice(0, 2).toUpperCase() || '?';
}

export default function FriendsPage() {
  const [overview, setOverview] = useState<FriendsOverview>({
    friends: [],
    incomingRequests: [],
    outgoingRequests: [],
  });
  const [isLoading, setIsLoading] = useState(true);
  const [pageError, setPageError] = useState<string | null>(null);
  const [actionMessage, setActionMessage] = useState<string | null>(null);

  // User search state
  const [searchQuery, setSearchQuery] = useState('');
  const [lastQuery, setLastQuery] = useState('');
  const [searchResults, setSearchResults] = useState<UserSearchResult[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const [hasSearched, setHasSearched] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const searchReqIdRef = useRef(0);

  // Per-item busy tracking
  const [busyIds, setBusyIds] = useState<Set<string>>(() => new Set());

  const loadFriends = useCallback(async () => {
    setIsLoading(true);
    setPageError(null);
    try {
      const data = await friendsApi.getAll();
      setOverview(data);
    } catch (err) {
      if (err instanceof ApiError) {
        setPageError(err.message);
      } else {
        setPageError('Could not load your friends list. Please try again.');
      }
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadFriends();
  }, [loadFriends]);

  const executeSearch = useCallback(async (rawQuery: string) => {
    const trimmed = rawQuery.trim();
    const reqId = ++searchReqIdRef.current;

    if (!trimmed) {
      setSearchResults([]);
      setHasSearched(false);
      setLastQuery('');
      setSearchError(null);
      setIsSearching(false);
      return;
    }

    setIsSearching(true);
    setSearchError(null);
    try {
      const { users } = await usersApi.search(trimmed);
      if (reqId !== searchReqIdRef.current) return;
      setSearchResults(users);
      setLastQuery(trimmed);
      setHasSearched(true);
    } catch (err) {
      if (reqId !== searchReqIdRef.current) return;
      if (err instanceof ApiError) {
        setSearchError(err.message);
      } else {
        setSearchError('Could not search users right now. Please try again.');
      }
    } finally {
      if (reqId === searchReqIdRef.current) {
        setIsSearching(false);
      }
    }
  }, []);

  useEffect(() => {
    const trimmed = searchQuery.trim();
    if (!trimmed) {
      searchReqIdRef.current += 1;
      setSearchResults([]);
      setHasSearched(false);
      setLastQuery('');
      setSearchError(null);
      setIsSearching(false);
      return;
    }

    if (trimmed.length < 2) return;

    const timer = window.setTimeout(() => {
      void executeSearch(trimmed);
    }, 350);

    return () => window.clearTimeout(timer);
  }, [searchQuery, executeSearch]);

  function setBusy(id: string, busy: boolean) {
    setBusyIds((prev) => {
      const next = new Set(prev);
      if (busy) next.add(id);
      else next.delete(id);
      return next;
    });
  }

  function handleSearchSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void executeSearch(searchQuery);
  }

  async function handleSendRequest(targetUser: UserSearchResult) {
    setPageError(null);
    setActionMessage(null);
    setBusy(targetUser.id, true);

    try {
      const { friendship } = await friendsApi.sendRequest(targetUser.id);
      setSearchResults((prev) =>
        prev.map((u) =>
          u.id === targetUser.id
            ? {
                ...u,
                friendship: {
                  id: friendship.id,
                  status: friendship.status,
                  direction: 'OUTGOING',
                },
              }
            : u
        )
      );
      setOverview((prev) => ({
        ...prev,
        outgoingRequests: [
          {
            id: friendship.id,
            status: friendship.status,
            createdAt: friendship.createdAt,
            user: friendship.addressee,
          },
          ...prev.outgoingRequests.filter((r) => r.user.id !== targetUser.id),
        ],
      }));
      setActionMessage(`Friend request sent to ${targetUser.name}.`);
    } catch (err) {
      if (err instanceof ApiError) {
        setPageError(err.message);
      } else {
        setPageError('Could not send friend request. Please try again.');
      }
    } finally {
      setBusy(targetUser.id, false);
    }
  }

  async function handleRespond(
    friendshipId: string,
    action: 'ACCEPT' | 'REJECT',
    requesterName: string,
    requesterId: string
  ) {
    setPageError(null);
    setActionMessage(null);
    setBusy(friendshipId, true);

    try {
      const { friendship } = await friendsApi.respond(friendshipId, action);

      // Refresh overview so book count is accurate when accepted
      await loadFriends();

      setSearchResults((prev) =>
        prev.map((u) =>
          u.id === requesterId
            ? {
                ...u,
                friendship: {
                  id: friendship.id,
                  status: friendship.status,
                  direction: 'INCOMING',
                },
              }
            : u
        )
      );

      setActionMessage(
        action === 'ACCEPT'
          ? `You are now friends with ${requesterName}.`
          : `Declined friend request from ${requesterName}.`
      );
    } catch (err) {
      if (err instanceof ApiError) {
        setPageError(err.message);
      } else {
        setPageError('Could not respond to friend request. Please try again.');
      }
    } finally {
      setBusy(friendshipId, false);
    }
  }

  return (
    <div className="min-h-screen bg-slate-50">
      <Navbar />

      <main className="mx-auto max-w-6xl px-4 py-8 sm:px-6">
        {/* Page Header */}
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            Friends
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Connect with friends to browse their home libraries and share books.
          </p>
        </div>

        {/* Alerts */}
        {pageError && (
          <div
            role="alert"
            className="mt-5 flex items-center justify-between rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700"
          >
            <span>{pageError}</span>
            <button
              type="button"
              onClick={() => setPageError(null)}
              className="text-xs font-semibold underline hover:text-red-800"
            >
              Dismiss
            </button>
          </div>
        )}

        {actionMessage && (
          <div className="mt-5 flex items-center justify-between rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
            <span>{actionMessage}</span>
            <button
              type="button"
              onClick={() => setActionMessage(null)}
              className="text-xs font-semibold underline hover:text-emerald-900"
            >
              Dismiss
            </button>
          </div>
        )}

        {/* Section 1: Find Friends */}
        <section className="mt-6 rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
          <h2 className="text-base font-semibold text-slate-900">
            Find Friends
          </h2>
          <p className="mt-0.5 text-xs text-slate-500">
            Search OpenShelf readers by name or email address.
          </p>

          <form onSubmit={handleSearchSubmit} className="mt-4 flex gap-2">
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search by name or email..."
              className="block flex-1 rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm text-slate-900 shadow-sm placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-200"
            />
            <button
              type="submit"
              disabled={isSearching || !searchQuery.trim()}
              className="rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {isSearching ? 'Searching...' : 'Search'}
            </button>
          </form>

          {searchError && (
            <p className="mt-3 text-sm text-red-600">{searchError}</p>
          )}

          {isSearching && (
            <div className="mt-4 space-y-2.5">
              {Array.from({ length: 2 }).map((_, idx) => (
                <div
                  key={idx}
                  className="flex items-center justify-between rounded-xl border border-slate-100 p-3"
                >
                  <div className="flex items-center gap-3">
                    <div className="h-10 w-10 animate-pulse rounded-full bg-slate-200" />
                    <div className="space-y-1.5">
                      <div className="h-3.5 w-32 animate-pulse rounded bg-slate-200" />
                      <div className="h-3 w-44 animate-pulse rounded bg-slate-100" />
                    </div>
                  </div>
                  <div className="h-8 w-24 animate-pulse rounded-lg bg-slate-200" />
                </div>
              ))}
            </div>
          )}

          {!isSearching && hasSearched && searchResults.length === 0 && (
            <p className="mt-4 rounded-xl border border-dashed border-slate-200 bg-slate-50 px-4 py-6 text-center text-sm text-slate-500">
              No users found matching &ldquo;{lastQuery}&rdquo;.
            </p>
          )}

          {!isSearching && searchResults.length > 0 && (
            <ul className="mt-4 divide-y divide-slate-100 rounded-xl border border-slate-200">
              {searchResults.map((user) => {
                const status = user.friendship?.status;
                const direction = user.friendship?.direction;
                const isSending = busyIds.has(user.id);
                const isResponding = user.friendship
                  ? busyIds.has(user.friendship.id)
                  : false;

                return (
                  <li
                    key={user.id}
                    className="flex flex-col gap-3 p-3.5 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="flex items-center gap-3">
                      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-indigo-100 text-xs font-bold text-indigo-700">
                        {getInitials(user.name)}
                      </div>
                      <div className="min-w-0">
                        <p className="truncate text-sm font-semibold text-slate-900">
                          {user.name}
                        </p>
                        <p className="truncate text-xs text-slate-500">
                          {user.email}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
                      {status === 'ACCEPTED' ? (
                        <>
                          <span className="inline-flex items-center rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-medium text-emerald-700 ring-1 ring-inset ring-emerald-600/20">
                            Friends
                          </span>
                          <Link
                            to={`/friends/${user.id}/library`}
                            className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-50"
                          >
                            View Library
                          </Link>
                        </>
                      ) : status === 'PENDING' && direction === 'OUTGOING' ? (
                        <span className="inline-flex items-center rounded-full bg-amber-50 px-3 py-1 text-xs font-medium text-amber-700 ring-1 ring-inset ring-amber-600/20">
                          Request Sent
                        </span>
                      ) : status === 'PENDING' &&
                        direction === 'INCOMING' &&
                        user.friendship ? (
                        <>
                          <button
                            type="button"
                            disabled={isResponding}
                            onClick={() =>
                              void handleRespond(
                                user.friendship!.id,
                                'ACCEPT',
                                user.name,
                                user.id
                              )
                            }
                            className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-emerald-700 disabled:opacity-60"
                          >
                            Accept
                          </button>
                          <button
                            type="button"
                            disabled={isResponding}
                            onClick={() =>
                              void handleRespond(
                                user.friendship!.id,
                                'REJECT',
                                user.name,
                                user.id
                              )
                            }
                            className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-60"
                          >
                            Reject
                          </button>
                        </>
                      ) : (
                        <button
                          type="button"
                          disabled={isSending}
                          onClick={() => void handleSendRequest(user)}
                          className="rounded-lg bg-indigo-600 px-3.5 py-1.5 text-xs font-semibold text-white shadow-sm transition hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-60"
                        >
                          {isSending ? 'Sending...' : 'Add Friend'}
                        </button>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        {/* Section 2: Pending Requests (Incoming & Outgoing) */}
        {!isLoading &&
          (overview.incomingRequests.length > 0 ||
            overview.outgoingRequests.length > 0) && (
            <section className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-2">
              {/* Incoming Requests */}
              <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
                <div className="flex items-center justify-between">
                  <h2 className="text-base font-semibold text-slate-900">
                    Incoming Requests
                  </h2>
                  {overview.incomingRequests.length > 0 && (
                    <span className="inline-flex items-center rounded-full bg-indigo-50 px-2.5 py-0.5 text-xs font-semibold text-indigo-700">
                      {overview.incomingRequests.length}
                    </span>
                  )}
                </div>

                {overview.incomingRequests.length === 0 ? (
                  <p className="mt-4 text-sm text-slate-500">
                    No incoming friend requests right now.
                  </p>
                ) : (
                  <ul className="mt-4 divide-y divide-slate-100">
                    {overview.incomingRequests.map((req) => {
                      const isBusy = busyIds.has(req.id);
                      return (
                        <li
                          key={req.id}
                          className="flex flex-col gap-3 py-3 first:pt-0 last:pb-0 sm:flex-row sm:items-center sm:justify-between"
                        >
                          <div className="flex items-center gap-3">
                            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-amber-100 text-xs font-bold text-amber-800">
                              {getInitials(req.user.name)}
                            </div>
                            <div className="min-w-0">
                              <p className="truncate text-sm font-semibold text-slate-900">
                                {req.user.name}
                              </p>
                              <p className="truncate text-xs text-slate-500">
                                {req.user.email}
                              </p>
                            </div>
                          </div>

                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() =>
                                void handleRespond(
                                  req.id,
                                  'ACCEPT',
                                  req.user.name,
                                  req.user.id
                                )
                              }
                              className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white shadow-sm transition hover:bg-emerald-700 disabled:opacity-60"
                            >
                              Accept
                            </button>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() =>
                                void handleRespond(
                                  req.id,
                                  'REJECT',
                                  req.user.name,
                                  req.user.id
                                )
                              }
                              className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-60"
                            >
                              Reject
                            </button>
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>

              {/* Outgoing Requests */}
              <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
                <div className="flex items-center justify-between">
                  <h2 className="text-base font-semibold text-slate-900">
                    Sent Requests
                  </h2>
                  {overview.outgoingRequests.length > 0 && (
                    <span className="inline-flex items-center rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-semibold text-slate-600">
                      {overview.outgoingRequests.length}
                    </span>
                  )}
                </div>

                {overview.outgoingRequests.length === 0 ? (
                  <p className="mt-4 text-sm text-slate-500">
                    No pending sent requests.
                  </p>
                ) : (
                  <ul className="mt-4 divide-y divide-slate-100">
                    {overview.outgoingRequests.map((req) => (
                      <li
                        key={req.id}
                        className="flex items-center justify-between gap-3 py-3 first:pt-0 last:pb-0"
                      >
                        <div className="flex min-w-0 items-center gap-3">
                          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-slate-100 text-xs font-bold text-slate-600">
                            {getInitials(req.user.name)}
                          </div>
                          <div className="min-w-0">
                            <p className="truncate text-sm font-semibold text-slate-900">
                              {req.user.name}
                            </p>
                            <p className="truncate text-xs text-slate-500">
                              {req.user.email}
                            </p>
                          </div>
                        </div>

                        <span className="shrink-0 rounded-full bg-amber-50 px-2.5 py-0.5 text-xs font-medium text-amber-700 ring-1 ring-inset ring-amber-600/20">
                          Pending
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </section>
          )}

        {/* Section 3: Accepted Friends */}
        <section className="mt-6">
          <div className="flex items-center justify-between">
            <h2 className="text-lg font-bold text-slate-900">
              Your Friends{' '}
              {!isLoading && (
                <span className="text-sm font-normal text-slate-500">
                  ({overview.friends.length})
                </span>
              )}
            </h2>
          </div>

          {isLoading ? (
            <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {Array.from({ length: 3 }).map((_, idx) => (
                <div
                  key={idx}
                  className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"
                >
                  <div className="flex items-center gap-3">
                    <div className="h-12 w-12 animate-pulse rounded-full bg-slate-200" />
                    <div className="flex-1 space-y-2">
                      <div className="h-4 w-2/3 animate-pulse rounded bg-slate-200" />
                      <div className="h-3 w-4/5 animate-pulse rounded bg-slate-100" />
                    </div>
                  </div>
                </div>
              ))}
            </div>
          ) : overview.friends.length === 0 ? (
            <div className="mt-4 rounded-2xl border border-dashed border-slate-300 bg-white px-6 py-12 text-center">
              <p className="text-sm font-semibold text-slate-800">
                No friends yet
              </p>
              <p className="mt-1 text-xs text-slate-500">
                Use the search bar above to find readers by name or email and
                send a friend request.
              </p>
            </div>
          ) : (
            <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {overview.friends.map((friend) => (
                <Link
                  key={friend.friendshipId}
                  to={`/friends/${friend.user.id}/library`}
                  className="group flex flex-col justify-between rounded-2xl border border-slate-200 bg-white p-5 shadow-sm transition hover:border-indigo-300 hover:shadow-md"
                >
                  <div className="flex items-center gap-3.5">
                    <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-indigo-100 text-sm font-bold text-indigo-700 transition group-hover:bg-indigo-600 group-hover:text-white">
                      {getInitials(friend.user.name)}
                    </div>
                    <div className="min-w-0">
                      <p className="truncate text-base font-semibold text-slate-900 group-hover:text-indigo-700">
                        {friend.user.name}
                      </p>
                      <p className="truncate text-xs text-slate-500">
                        {friend.user.email}
                      </p>
                    </div>
                  </div>

                  <div className="mt-5 flex items-center justify-between border-t border-slate-100 pt-3.5">
                    <span className="text-xs font-medium text-slate-600">
                      {friend.user.bookCount}{' '}
                      {friend.user.bookCount === 1 ? 'book' : 'books'} on shelf
                    </span>
                    <span className="text-xs font-semibold text-indigo-600 transition group-hover:translate-x-0.5">
                      View Library &rarr;
                    </span>
                  </div>
                </Link>
              ))}
            </div>
          )}
        </section>
      </main>
    </div>
  );
}
