import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import AddBookModal from '../components/AddBookModal';
import BookCard from '../components/BookCard';
import Navbar from '../components/Navbar';
import { translateApiError } from '../i18n/translateError';
import { booksApi, borrowsApi } from '../lib/api';
import type { Book } from '../types/book';
import type { BorrowRequestItem } from '../types/borrow';
import { groupBooks, type BookGroup } from '../utils/groupBooks';
import { translateGenre } from '../utils/translateGenre';

type QuickFilter = 'ALL' | 'AVAILABLE' | 'LENT_OUT';

export default function MyLibraryPage() {
  const { t, i18n } = useTranslation();
  const isRtl = i18n.language.startsWith('he');
  const forwardArrow = isRtl ? '←' : '→';

  const [books, setBooks] = useState<Book[]>([]);
  const [incomingBorrows, setIncomingBorrows] = useState<BorrowRequestItem[]>(
    []
  );
  const [outgoingBorrows, setOutgoingBorrows] = useState<BorrowRequestItem[]>(
    []
  );
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actionMessage, setActionMessage] = useState<string | null>(null);
  const [returningIds, setReturningIds] = useState<Set<string>>(
    () => new Set()
  );
  const [expandedGroupKeys, setExpandedGroupKeys] = useState<Set<string>>(
    () => new Set()
  );
  const [searchQuery, setSearchQuery] = useState('');
  const [quickFilter, setQuickFilter] = useState<QuickFilter>('ALL');
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);

  const loadLibrary = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      const [{ books: myBooks }, borrows] = await Promise.all([
        booksApi.getMyBooks(),
        borrowsApi.getAll(),
      ]);
      setBooks(myBooks);
      setIncomingBorrows(borrows.incoming);
      setOutgoingBorrows(borrows.outgoing);
    } catch (err) {
      setError(translateApiError(err, t, 'library.loadError'));
    } finally {
      setIsLoading(false);
    }
  }, [t]);

  useEffect(() => {
    void loadLibrary();
  }, [loadLibrary]);

  async function handleDeleteBookCopy(bookId: string) {
    setError(null);
    try {
      await booksApi.delete(bookId);
      setBooks((prev) => prev.filter((book) => book.id !== bookId));
    } catch (err) {
      setError(translateApiError(err, t, 'library.deleteError'));
    }
  }

  function handleBookAdded(newBook: Book) {
    setBooks((prev) => [newBook, ...prev]);
  }

  function handleBooksAdded(newBooks: Book[]) {
    if (!newBooks.length) return;
    setBooks((prev) => [...newBooks, ...prev]);
    setActionMessage(
      t('library.bulkAddedMessage', { count: newBooks.length })
    );
  }

  function toggleGroupDetails(groupKey: string) {
    setExpandedGroupKeys((prev) => {
      const next = new Set(prev);
      if (next.has(groupKey)) next.delete(groupKey);
      else next.add(groupKey);
      return next;
    });
  }

  async function handleBorrowerMarkReturned(loan: BorrowRequestItem) {
    setError(null);
    setActionMessage(null);
    setReturningIds((prev) => {
      const next = new Set(prev);
      next.add(loan.id);
      return next;
    });

    try {
      const { borrowRequest } = await borrowsApi.requestReturn(loan.id);
      setOutgoingBorrows((prev) =>
        prev.map((item) => (item.id === loan.id ? borrowRequest : item))
      );
      setActionMessage(
        t('library.markedReturnedMessage', {
          title: loan.book.title,
          owner: loan.owner.name,
        })
      );
    } catch (err) {
      setError(translateApiError(err, t, 'library.returnError'));
    } finally {
      setReturningIds((prev) => {
        const next = new Set(prev);
        next.delete(loan.id);
        return next;
      });
    }
  }

  const activeLoanByBookId = useMemo(() => {
    const map = new Map<string, BorrowRequestItem>();
    for (const item of incomingBorrows) {
      if (item.status === 'APPROVED' || item.status === 'RETURN_PENDING') {
        if (!map.has(item.bookId)) {
          map.set(item.bookId, item);
        }
      }
    }
    return map;
  }, [incomingBorrows]);

  const pendingRequestByBookId = useMemo(() => {
    const map = new Map<string, BorrowRequestItem>();
    for (const item of incomingBorrows) {
      if (item.status === 'PENDING' && !map.has(item.bookId)) {
        map.set(item.bookId, item);
      }
    }
    return map;
  }, [incomingBorrows]);

  const currentlyBorrowed = useMemo(() => {
    return outgoingBorrows
      .filter(
        (item) => item.status === 'APPROVED' || item.status === 'RETURN_PENDING'
      )
      .sort((a, b) => {
        if (a.status === 'APPROVED' && b.status !== 'APPROVED') return -1;
        if (b.status === 'APPROVED' && a.status !== 'APPROVED') return 1;
        return 0;
      });
  }, [outgoingBorrows]);

  const counts = useMemo(() => {
    let available = 0;
    let lentOut = 0;
    let requested = 0;
    for (const book of books) {
      if (book.status === 'AVAILABLE') available += 1;
      else if (book.status === 'BORROWED') lentOut += 1;
      else if (book.status === 'REQUESTED') requested += 1;
    }
    return { all: books.length, available, lentOut, requested };
  }, [books]);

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
      if (quickFilter === 'AVAILABLE' && book.status !== 'AVAILABLE') {
        return false;
      }
      if (quickFilter === 'LENT_OUT' && book.status !== 'BORROWED') {
        return false;
      }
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
  }, [books, searchQuery, quickFilter, i18n.language]);

  const uniqueTitleCount = fullGroupByKey.size;

  const filterOptions: Array<{ id: QuickFilter; label: string; count: number }> =
    [
      { id: 'ALL', label: t('library.filters.all'), count: counts.all },
      {
        id: 'AVAILABLE',
        label: t('library.filters.available'),
        count: counts.available,
      },
      {
        id: 'LENT_OUT',
        label: t('library.filters.lentOut'),
        count: counts.lentOut,
      },
    ];

  return (
    <div className="min-h-screen bg-slate-50">
      <Navbar />

      <main className="mx-auto max-w-6xl px-4 py-8 sm:px-6">
        {/* Page Header */}
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-slate-900">
              {t('library.title')}
            </h1>
            <p className="mt-1 text-sm text-slate-600">
              {isLoading
                ? t('library.loadingShelf')
                : [
                    `${t('library.copyCount', { count: books.length })}${
                      uniqueTitleCount !== books.length
                        ? ` ${t('library.uniqueTitles', { count: uniqueTitleCount })}`
                        : ''
                    } ${t('library.owned')}`,
                    currentlyBorrowed.length > 0
                      ? t('library.borrowedFromFriends', {
                          count: currentlyBorrowed.length,
                        })
                      : null,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
            </p>
          </div>

          <button
            type="button"
            onClick={() => setIsAddModalOpen(true)}
            className="inline-flex items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-indigo-700 focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:ring-offset-2"
          >
            <svg
              className="h-4 w-4"
              fill="none"
              viewBox="0 0 24 24"
              stroke="currentColor"
              strokeWidth={2}
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                d="M12 4v16m8-8H4"
              />
            </svg>
            {t('library.addBook')}
          </button>
        </div>

        {/* Active Loan / Request Summary Strip */}
        {!isLoading && (counts.requested > 0 || counts.lentOut > 0) && (
          <div className="mt-5 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-indigo-200 bg-indigo-50/70 px-4 py-3 text-sm">
            <div className="flex flex-wrap items-center gap-2.5">
              {counts.requested > 0 && (
                <span className="inline-flex items-center rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-semibold text-amber-800">
                  {t('library.requestedCopies', { count: counts.requested })}
                </span>
              )}
              {counts.lentOut > 0 && (
                <span className="inline-flex items-center rounded-full bg-indigo-100 px-2.5 py-0.5 text-xs font-semibold text-indigo-800">
                  {t('library.lentCopies', { count: counts.lentOut })}
                </span>
              )}
            </div>
            <Link
              to={
                counts.requested > 0 ? '/loans?tab=incoming' : '/loans?tab=lent'
              }
              className="text-xs font-semibold text-indigo-700 hover:text-indigo-600"
            >
              {t('library.manageInLoans')} {forwardArrow}
            </Link>
          </div>
        )}

        {/* Alerts */}
        {error && (
          <div
            role="alert"
            className="mt-5 flex items-center justify-between rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700"
          >
            <span>{error}</span>
            <button
              type="button"
              onClick={() => void loadLibrary()}
              className="font-semibold underline hover:text-red-800"
            >
              {t('common.retry')}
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
              {t('common.dismiss')}
            </button>
          </div>
        )}

        {/* Section 1: My Books */}
        <section className="mt-8">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <h2 className="text-lg font-bold text-slate-900">
              {t('library.myBooksHeading')}
            </h2>

            {!isLoading && books.length > 0 && (
              <div
                role="group"
                aria-label={t('library.filterLabel')}
                className="inline-flex rounded-xl border border-slate-200 bg-white p-1 shadow-sm"
              >
                {filterOptions.map((opt) => {
                  const isActive = quickFilter === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setQuickFilter(opt.id)}
                      className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                        isActive
                          ? 'bg-indigo-600 text-white shadow-sm'
                          : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                      }`}
                    >
                      <span>{opt.label}</span>
                      <span
                        className={`rounded-full px-1.5 py-0.5 text-[11px] ${
                          isActive
                            ? 'bg-indigo-500 text-white'
                            : 'bg-slate-100 text-slate-500'
                        }`}
                      >
                        {opt.count}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {books.length > 0 && (
            <div className="mt-4">
              <input
                type="search"
                dir={searchQuery ? 'auto' : undefined}
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={t('library.searchPlaceholder')}
                className="block w-full rounded-xl border border-slate-300 bg-white py-2.5 ps-4 pe-4 text-start text-sm text-slate-900 shadow-sm placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-200"
              />
            </div>
          )}

          <div className="mt-6">
            {isLoading ? (
              <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                {Array.from({ length: 4 }).map((_, idx) => (
                  <div
                    key={idx}
                    className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm"
                  >
                    <div className="aspect-[3/4] animate-pulse bg-slate-200" />
                    <div className="space-y-2.5 p-4">
                      <div className="h-4 w-3/4 animate-pulse rounded bg-slate-200" />
                      <div className="h-3.5 w-1/2 animate-pulse rounded bg-slate-200" />
                      <div className="h-3 w-1/3 animate-pulse rounded bg-slate-100" />
                    </div>
                  </div>
                ))}
              </div>
            ) : books.length === 0 ? (
              <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-slate-300 bg-white px-6 py-16 text-center">
                <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-indigo-50 text-indigo-600">
                  <svg
                    className="h-7 w-7"
                    fill="none"
                    viewBox="0 0 24 24"
                    stroke="currentColor"
                    strokeWidth={1.7}
                  >
                    <path
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      d="M12 6.253v13m0-13C10.832 5.477 9.246 5 7.5 5S4.168 5.477 3 6.253v13C4.168 18.477 5.754 18 7.5 18s3.332.477 4.5 1.253m0-13C13.168 5.477 14.754 5 16.5 5c1.747 0 3.332.477 4.5 1.253v13C19.832 18.477 18.247 18 16.5 18c-1.746 0-3.332.477-4.5 1.253"
                    />
                  </svg>
                </div>
                <h3 className="mt-4 text-lg font-semibold text-slate-900">
                  {t('library.emptyTitle')}
                </h3>
                <p className="mt-1.5 max-w-sm text-sm text-slate-500">
                  {t('library.emptyDescription')}
                </p>
                <button
                  type="button"
                  onClick={() => setIsAddModalOpen(true)}
                  className="mt-6 rounded-xl bg-indigo-600 px-5 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-indigo-700"
                >
                  {t('library.addFirstBook')}
                </button>
              </div>
            ) : filteredGroups.length === 0 ? (
              <div className="rounded-2xl border border-slate-200 bg-white px-6 py-12 text-center">
                <p className="text-sm font-medium text-slate-700">
                  {quickFilter === 'LENT_OUT' && !searchQuery.trim()
                    ? t('library.emptyLentOut')
                    : quickFilter === 'AVAILABLE' && !searchQuery.trim()
                      ? t('library.emptyAvailable')
                      : t('library.emptyFiltered')}
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery('');
                    setQuickFilter('ALL');
                  }}
                  className="mt-3 text-sm font-semibold text-indigo-600 hover:text-indigo-500"
                >
                  {t('library.showAllBooks')}
                </button>
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                {filteredGroups.map((group) => {
                  const fullGroup = fullGroupByKey.get(group.key) ?? group;
                  const isMultiCopy = fullGroup.totalCopies > 1;
                  const isExpanded = expandedGroupKeys.has(group.key);

                  const activeLoans = group.borrowedCopies
                    .map((copy) => activeLoanByBookId.get(copy.id))
                    .filter((item): item is BorrowRequestItem => Boolean(item));

                  const pendingRequests = group.requestedCopies
                    .map((copy) => pendingRequestByBookId.get(copy.id))
                    .filter((item): item is BorrowRequestItem => Boolean(item));

                  const deletableCopy =
                    quickFilter === 'LENT_OUT'
                      ? undefined
                      : group.availableCopies[0];

                  const remainingCopiesAfterDelete = fullGroup.totalCopies - 1;
                  const deleteDisabledReason = !deletableCopy
                    ? quickFilter === 'LENT_OUT'
                      ? t('bookCard.cannotRemoveLent')
                      : isMultiCopy
                        ? t('bookCard.cannotRemoveAllBusy')
                        : t('bookCard.cannotRemoveBusy')
                    : undefined;

                  const secondaryBadge = isMultiCopy ? (
                    <span className="inline-flex items-center rounded-full bg-slate-900/90 px-2.5 py-0.5 text-xs font-semibold text-white">
                      {t('bookCard.copiesCount', {
                        count: fullGroup.totalCopies,
                      })}
                    </span>
                  ) : undefined;

                  let topBadge: ReactNode = undefined;
                  if (quickFilter === 'LENT_OUT') {
                    if (activeLoans.length === 1) {
                      topBadge = (
                        <span className="inline-flex max-w-[170px] items-center truncate rounded-full bg-indigo-50 px-2.5 py-0.5 text-xs font-semibold text-indigo-700 ring-1 ring-inset ring-indigo-600/20">
                          {t('bookCard.lentTo', {
                            name: activeLoans[0].borrower.name,
                          })}
                        </span>
                      );
                    } else if (group.borrowedCopies.length > 1) {
                      topBadge = (
                        <span className="inline-flex items-center rounded-full bg-indigo-50 px-2.5 py-0.5 text-xs font-semibold text-indigo-700 ring-1 ring-inset ring-indigo-600/20">
                          {t('bookCard.lentCount', {
                            count: group.borrowedCopies.length,
                          })}
                        </span>
                      );
                    }
                  } else if (isMultiCopy) {
                    const availCount = fullGroup.availableCopies.length;
                    const pillClasses =
                      availCount > 0
                        ? 'bg-emerald-50 text-emerald-700 ring-emerald-600/20'
                        : fullGroup.requestedCopies.length > 0
                          ? 'bg-amber-50 text-amber-700 ring-amber-600/20'
                          : 'bg-indigo-50 text-indigo-700 ring-indigo-600/20';
                    topBadge = (
                      <span
                        className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold ring-1 ring-inset ${pillClasses}`}
                      >
                        {t('bookCard.availableRatio', {
                          available: availCount,
                          total: fullGroup.totalCopies,
                        })}
                      </span>
                    );
                  } else if (
                    group.representative.status === 'BORROWED' &&
                    activeLoans[0]
                  ) {
                    topBadge = (
                      <span className="inline-flex max-w-[170px] items-center truncate rounded-full bg-indigo-50 px-2.5 py-0.5 text-xs font-semibold text-indigo-700 ring-1 ring-inset ring-indigo-600/20">
                        {t('bookCard.lentTo', {
                          name: activeLoans[0].borrower.name,
                        })}
                      </span>
                    );
                  }

                  const hasStatusDetails =
                    activeLoans.length > 0 || pendingRequests.length > 0;
                  const showExpandToggle =
                    activeLoans.length + pendingRequests.length > 2;
                  const visibleLoans =
                    showExpandToggle && !isExpanded
                      ? activeLoans.slice(0, 2)
                      : activeLoans;
                  const visibleRequests =
                    showExpandToggle && !isExpanded
                      ? pendingRequests.slice(
                          0,
                          Math.max(0, 2 - visibleLoans.length)
                        )
                      : pendingRequests;

                  return (
                    <BookCard
                      key={group.key}
                      book={group.representative}
                      secondaryBadge={secondaryBadge}
                      badge={topBadge}
                      onDelete={
                        deletableCopy
                          ? () => handleDeleteBookCopy(deletableCopy.id)
                          : undefined
                      }
                      deleteLabel={
                        isMultiCopy
                          ? t('bookCard.removeOneCopy')
                          : t('bookCard.removeFromShelf')
                      }
                      deleteConfirmText={
                        isMultiCopy
                          ? t('bookCard.removeCopyConfirm', {
                              count: remainingCopiesAfterDelete,
                            })
                          : t('bookCard.removeBookConfirm')
                      }
                      deleteDisabledReason={deleteDisabledReason}
                      footer={
                        hasStatusDetails ? (
                          <div className="space-y-1.5">
                            {visibleLoans.map((loan) => (
                              <Link
                                key={loan.id}
                                to="/loans?tab=lent"
                                className={`block truncate rounded-lg border px-3 py-1.5 text-center text-xs font-semibold transition ${
                                  loan.status === 'RETURN_PENDING'
                                    ? 'border-sky-300 bg-sky-50 text-sky-800 hover:bg-sky-100'
                                    : 'border-indigo-200 bg-indigo-50 text-indigo-800 hover:bg-indigo-100'
                                }`}
                              >
                                {loan.status === 'RETURN_PENDING'
                                  ? `${t('bookCard.confirmReturnFrom', { name: loan.borrower.name })} ${forwardArrow}`
                                  : `${t('bookCard.lentTo', { name: loan.borrower.name })} ${forwardArrow}`}
                              </Link>
                            ))}

                            {visibleRequests.map((req) => (
                              <Link
                                key={req.id}
                                to="/loans?tab=incoming"
                                className="block truncate rounded-lg border border-amber-200 bg-amber-50 px-3 py-1.5 text-center text-xs font-semibold text-amber-800 transition hover:bg-amber-100"
                              >
                                {t('bookCard.requestedBy', {
                                  name: req.borrower.name,
                                })}{' '}
                                {forwardArrow}
                              </Link>
                            ))}

                            {showExpandToggle && (
                              <button
                                type="button"
                                onClick={() => toggleGroupDetails(group.key)}
                                className="w-full pt-0.5 text-center text-[11px] font-semibold text-indigo-600 hover:text-indigo-500"
                              >
                                {isExpanded
                                  ? t('bookCard.showFewerCopies')
                                  : t('bookCard.showAllActive', {
                                      count:
                                        activeLoans.length +
                                        pendingRequests.length,
                                    })}
                              </button>
                            )}
                          </div>
                        ) : undefined
                      }
                    />
                  );
                })}
              </div>
            )}
          </div>
        </section>

        {/* Section 2: Currently Borrowed from Friends */}
        <section className="mt-12 border-t border-slate-200 pt-10">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h2 className="text-lg font-bold text-slate-900">
                {t('library.currentlyBorrowedHeading')}{' '}
                {!isLoading && (
                  <span className="text-sm font-normal text-slate-500">
                    ({currentlyBorrowed.length})
                  </span>
                )}
              </h2>
              <p className="mt-0.5 text-xs text-slate-500">
                {t('library.currentlyBorrowedSubtitle')}
              </p>
            </div>

            {currentlyBorrowed.length > 0 && (
              <Link
                to="/loans?tab=borrowed"
                className="text-xs font-semibold text-indigo-600 hover:text-indigo-500"
              >
                {t('library.viewBorrowHistory')} {forwardArrow}
              </Link>
            )}
          </div>

          <div className="mt-6">
            {isLoading ? (
              <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                {Array.from({ length: 2 }).map((_, idx) => (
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
            ) : currentlyBorrowed.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-slate-300 bg-white px-6 py-10 text-center">
                <p className="text-sm font-semibold text-slate-800">
                  {t('library.emptyBorrowedTitle')}
                </p>
                <p className="mt-1 text-xs text-slate-500">
                  {t('library.emptyBorrowedSubtitle')}
                </p>
                <Link
                  to="/friends"
                  className="mt-4 inline-block rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-50"
                >
                  {t('library.browseFriendsLibraries')}
                </Link>
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                {currentlyBorrowed.map((loan) => {
                  const isSubmitting = returningIds.has(loan.id);
                  const isReturnPending = loan.status === 'RETURN_PENDING';

                  return (
                    <BookCard
                      key={loan.id}
                      book={loan.book}
                      badge={
                        <span className="inline-flex max-w-[175px] items-center truncate rounded-full bg-indigo-50 px-2.5 py-0.5 text-xs font-semibold text-indigo-700 ring-1 ring-inset ring-indigo-600/20">
                          {t('bookCard.fromOwner', { name: loan.owner.name })}
                        </span>
                      }
                      footer={
                        isReturnPending ? (
                          <div className="rounded-xl border border-sky-200 bg-sky-50 px-3 py-2 text-center text-xs font-semibold text-sky-700">
                            {t('library.waitingConfirmation')}
                          </div>
                        ) : (
                          <button
                            type="button"
                            disabled={isSubmitting}
                            onClick={() => void handleBorrowerMarkReturned(loan)}
                            className="w-full rounded-xl bg-indigo-600 px-3.5 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-indigo-700 focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-60"
                          >
                            {isSubmitting
                              ? t('common.submitting')
                              : t('library.markAsReturned')}
                          </button>
                        )
                      }
                    />
                  );
                })}
              </div>
            )}
          </div>
        </section>
      </main>

      <AddBookModal
        isOpen={isAddModalOpen}
        onClose={() => setIsAddModalOpen(false)}
        onBookAdded={handleBookAdded}
        onBooksAdded={handleBooksAdded}
        existingBooks={books}
      />
    </div>
  );
}
