import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useParams } from 'react-router-dom';
import BookCard from '../components/BookCard';
import Navbar from '../components/Navbar';
import { translateApiError } from '../i18n/translateError';
import { borrowsApi, friendsApi } from '../lib/api';
import type { User } from '../types/auth';
import type { Book, BookStatus } from '../types/book';
import { groupBooks, type BookGroup } from '../utils/groupBooks';
import { translateGenre } from '../utils/translateGenre';

export default function FriendLibraryPage() {
  const { friendId } = useParams<{ friendId: string }>();
  const { t, i18n } = useTranslation();
  const isRtl = i18n.language.startsWith('he');
  const backArrow = isRtl ? '→' : '←';
  const forwardArrow = isRtl ? '←' : '→';

  const [friend, setFriend] = useState<User | null>(null);
  const [books, setBooks] = useState<Book[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);
  const [requestingKeys, setRequestingKeys] = useState<Set<string>>(
    () => new Set()
  );
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | BookStatus>('ALL');

  const loadLibrary = useCallback(async () => {
    if (!friendId) {
      setError(t('friendLibrary.invalidLink'));
      setIsLoading(false);
      return;
    }

    setIsLoading(true);
    setError(null);
    try {
      const data = await friendsApi.getFriendBooks(friendId);
      setFriend(data.friend);
      setBooks(data.books);
    } catch (err) {
      setError(translateApiError(err, t, 'friendLibrary.loadError'));
    } finally {
      setIsLoading(false);
    }
  }, [friendId, t]);

  useEffect(() => {
    void loadLibrary();
  }, [loadLibrary]);

  function getUnavailableLabel(group: BookGroup): string {
    if (group.requestedCopies.length > 0 && group.borrowedCopies.length === 0) {
      return t('friendLibrary.unavailableRequested');
    }
    if (group.borrowedCopies.length > 0 && group.requestedCopies.length === 0) {
      return t('friendLibrary.unavailableBorrowed');
    }
    if (group.returnPendingCopies.length > 0) {
      return t('friendLibrary.unavailableReturnPending');
    }
    return t('friendLibrary.unavailableGeneric');
  }

  async function handleRequestBorrowGroup(group: BookGroup) {
    const availableCopy = group.availableCopies[0];
    if (!availableCopy) return;

    setActionError(null);
    setActionSuccess(null);
    setRequestingKeys((prev) => {
      const next = new Set(prev);
      next.add(group.key);
      return next;
    });

    try {
      await borrowsApi.requestBorrow(availableCopy.id);
      setBooks((prev) =>
        prev.map((item) =>
          item.id === availableCopy.id ? { ...item, status: 'REQUESTED' } : item
        )
      );
      setActionSuccess(
        t('friendLibrary.borrowRequestedSuccess', {
          title: group.representative.title,
        })
      );
    } catch (err) {
      setActionError(translateApiError(err, t, 'friendLibrary.borrowError'));
    } finally {
      setRequestingKeys((prev) => {
        const next = new Set(prev);
        next.delete(group.key);
        return next;
      });
    }
  }

  const fullGroupByKey = useMemo(() => {
    const map = new Map<string, BookGroup>();
    for (const group of groupBooks(books)) {
      map.set(group.key, group);
    }
    return map;
  }, [books]);

  const filteredGroups = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    const matchingCopies = books.filter((book) => {
      const matchesStatus =
        statusFilter === 'ALL' || book.status === statusFilter;
      if (!matchesStatus) return false;
      if (!query) return true;
      const localizedGenre = translateGenre(book.genre, i18n.language);
      return (
        book.title.toLowerCase().includes(query) ||
        book.author.toLowerCase().includes(query) ||
        (book.genre?.toLowerCase().includes(query) ?? false) ||
        (localizedGenre?.toLowerCase().includes(query) ?? false) ||
        (book.isbn?.toLowerCase().includes(query) ?? false)
      );
    });
    return groupBooks(matchingCopies);
  }, [books, searchQuery, statusFilter, i18n.language]);

  return (
    <div className="min-h-screen bg-slate-50">
      <Navbar />

      <main className="mx-auto max-w-6xl px-4 py-8 sm:px-6">
        <div className="mb-4">
          <Link
            to="/friends"
            className="inline-flex items-center gap-1 text-sm font-medium text-indigo-600 hover:text-indigo-500"
          >
            {backArrow} {t('friendLibrary.backToFriends')}
          </Link>
        </div>

        {isLoading ? (
          <div>
            <div className="h-8 w-64 animate-pulse rounded bg-slate-200" />
            <div className="mt-2 h-4 w-48 animate-pulse rounded bg-slate-200" />
            <div className="mt-8 grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
              {Array.from({ length: 4 }).map((_, idx) => (
                <div
                  key={idx}
                  className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm"
                >
                  <div className="aspect-[3/4] animate-pulse bg-slate-200" />
                  <div className="space-y-2.5 p-4">
                    <div className="h-4 w-3/4 animate-pulse rounded bg-slate-200" />
                    <div className="h-3.5 w-1/2 animate-pulse rounded bg-slate-200" />
                  </div>
                </div>
              ))}
            </div>
          </div>
        ) : error ? (
          <div
            role="alert"
            className="rounded-2xl border border-red-200 bg-red-50 p-6 text-center"
          >
            <p className="text-sm font-semibold text-red-700">{error}</p>
            <div className="mt-4 flex items-center justify-center gap-3">
              <button
                type="button"
                onClick={() => void loadLibrary()}
                className="rounded-lg bg-white px-4 py-2 text-xs font-semibold text-red-700 ring-1 ring-red-200 hover:bg-red-50"
              >
                {t('common.retry')}
              </button>
              <Link
                to="/friends"
                className="rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700"
              >
                {t('friendLibrary.returnToFriends')}
              </Link>
            </div>
          </div>
        ) : (
          <>
            {/* Friend Header */}
            <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
              <div>
                <h1 className="text-2xl font-bold tracking-tight text-slate-900">
                  {t('friendLibrary.title', { name: friend?.name ?? '' })}
                </h1>
                <p className="mt-1 text-sm text-slate-600">
                  <span dir="ltr">{friend?.email}</span> &middot;{' '}
                  {t('friendLibrary.bookCount', { count: books.length })}
                  {fullGroupByKey.size !== books.length
                    ? ` ${t('library.uniqueTitles', { count: fullGroupByKey.size })}`
                    : ''}
                </p>
              </div>
            </div>

            {actionError && (
              <div
                role="alert"
                className="mt-5 flex items-center justify-between rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700"
              >
                <span>{actionError}</span>
                <button
                  type="button"
                  onClick={() => setActionError(null)}
                  className="text-xs font-semibold underline hover:text-red-800"
                >
                  {t('common.dismiss')}
                </button>
              </div>
            )}

            {actionSuccess && (
              <div className="mt-5 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
                <span>{actionSuccess}</span>
                <Link
                  to="/loans?tab=borrowed"
                  className="text-xs font-semibold underline hover:text-emerald-900"
                >
                  {t('friendLibrary.viewLoans')} {forwardArrow}
                </Link>
              </div>
            )}

            {/* Search & Filter */}
            {books.length > 0 && (
              <div className="mt-6 flex flex-col gap-3 sm:flex-row">
                <div className="relative flex-1">
                  <input
                    type="search"
                    dir={searchQuery ? 'auto' : undefined}
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder={t('friendLibrary.filterPlaceholder')}
                    className="block w-full rounded-xl border border-slate-300 bg-white py-2.5 ps-4 pe-4 text-start text-sm text-slate-900 shadow-sm placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-200"
                  />
                </div>

                <select
                  aria-label={t('friendLibrary.filterAria')}
                  value={statusFilter}
                  onChange={(e) =>
                    setStatusFilter(e.target.value as 'ALL' | BookStatus)
                  }
                  className="rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-700 shadow-sm focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-200"
                >
                  <option value="ALL">{t('friendLibrary.allStatuses')}</option>
                  <option value="AVAILABLE">{t('status.AVAILABLE')}</option>
                  <option value="REQUESTED">{t('status.REQUESTED')}</option>
                  <option value="BORROWED">{t('status.BORROWED')}</option>
                  <option value="RETURN_PENDING">
                    {t('status.RETURN_PENDING')}
                  </option>
                </select>
              </div>
            )}

            {/* Grouped Books Grid */}
            <div className="mt-8">
              {books.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-slate-300 bg-white px-6 py-16 text-center">
                  <p className="text-base font-semibold text-slate-800">
                    {t('friendLibrary.emptyTitle', {
                      name: friend?.name ?? '',
                    })}
                  </p>
                  <p className="mt-1 text-sm text-slate-500">
                    {t('friendLibrary.emptySubtitle')}
                  </p>
                </div>
              ) : filteredGroups.length === 0 ? (
                <div className="rounded-2xl border border-slate-200 bg-white px-6 py-12 text-center">
                  <p className="text-sm font-medium text-slate-700">
                    {t('friendLibrary.noMatches')}
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      setSearchQuery('');
                      setStatusFilter('ALL');
                    }}
                    className="mt-3 text-sm font-semibold text-indigo-600 hover:text-indigo-500"
                  >
                    {t('friendLibrary.clearFilters')}
                  </button>
                </div>
              ) : (
                <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                  {filteredGroups.map((group) => {
                    const fullGroup = fullGroupByKey.get(group.key) ?? group;
                    const isMultiCopy = fullGroup.totalCopies > 1;
                    const availCount = fullGroup.availableCopies.length;
                    const isRequesting = requestingKeys.has(group.key);

                    const secondaryBadge = isMultiCopy ? (
                      <span className="inline-flex items-center rounded-full bg-slate-900/90 px-2.5 py-0.5 text-xs font-semibold text-white">
                        {t('bookCard.copiesCount', {
                          count: fullGroup.totalCopies,
                        })}
                      </span>
                    ) : undefined;

                    const topBadge = isMultiCopy ? (
                      <span
                        className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold ring-1 ring-inset ${
                          availCount > 0
                            ? 'bg-emerald-50 text-emerald-700 ring-emerald-600/20'
                            : fullGroup.requestedCopies.length > 0
                              ? 'bg-amber-50 text-amber-700 ring-amber-600/20'
                              : 'bg-indigo-50 text-indigo-700 ring-indigo-600/20'
                        }`}
                      >
                        {t('bookCard.availableRatio', {
                          available: availCount,
                          total: fullGroup.totalCopies,
                        })}
                      </span>
                    ) : undefined;

                    return (
                      <BookCard
                        key={group.key}
                        book={group.representative}
                        secondaryBadge={secondaryBadge}
                        badge={topBadge}
                        footer={
                          availCount > 0 ? (
                            <button
                              type="button"
                              disabled={isRequesting}
                              onClick={() =>
                                void handleRequestBorrowGroup(fullGroup)
                              }
                              className="w-full rounded-xl bg-indigo-600 px-3.5 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-indigo-700 focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-60"
                            >
                              {isRequesting
                                ? t('friendLibrary.requesting')
                                : t('friendLibrary.requestToBorrow')}
                            </button>
                          ) : (
                            <button
                              type="button"
                              disabled
                              className="w-full cursor-not-allowed rounded-xl border border-slate-200 bg-slate-100 px-3.5 py-2 text-xs font-semibold text-slate-500"
                            >
                              {getUnavailableLabel(fullGroup)}
                            </button>
                          )
                        }
                      />
                    );
                  })}
                </div>
              )}
            </div>
          </>
        )}
      </main>
    </div>
  );
}
