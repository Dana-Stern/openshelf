import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import Navbar from '../components/Navbar';
import { ApiError, borrowsApi } from '../lib/api';
import type {
  BorrowRequestItem,
  BorrowRequestStatus,
  BorrowsOverview,
} from '../types/borrow';

type LoansTab = 'incoming' | 'lent' | 'borrowed';

const BORROW_STATUS_BADGE: Record<
  BorrowRequestStatus,
  { label: string; classes: string }
> = {
  PENDING: {
    label: 'Pending Approval',
    classes: 'bg-amber-50 text-amber-700 ring-amber-600/20',
  },
  APPROVED: {
    label: 'Currently Borrowed',
    classes: 'bg-indigo-50 text-indigo-700 ring-indigo-600/20',
  },
  RETURN_PENDING: {
    label: 'Waiting for owner confirmation',
    classes: 'bg-sky-50 text-sky-700 ring-sky-600/20',
  },
  REJECTED: {
    label: 'Declined',
    classes: 'bg-red-50 text-red-700 ring-red-600/20',
  },
  RETURNED: {
    label: 'Returned',
    classes: 'bg-emerald-50 text-emerald-700 ring-emerald-600/20',
  },
};

function formatDate(iso: string): string {
  try {
    return new Date(iso).toLocaleDateString(undefined, {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
    });
  } catch {
    return iso;
  }
}

function parseTabParam(raw: string | null): LoansTab | null {
  if (raw === 'incoming' || raw === 'lent' || raw === 'borrowed') {
    return raw;
  }
  return null;
}

function BookThumb({
  title,
  coverUrl,
}: {
  title: string;
  coverUrl: string | null;
}) {
  const [imgError, setImgError] = useState(false);

  return (
    <div className="h-24 w-16 shrink-0 overflow-hidden rounded-lg border border-slate-200 bg-slate-100">
      {coverUrl && !imgError ? (
        <img
          src={coverUrl}
          alt={`Cover of ${title}`}
          onError={() => setImgError(true)}
          className="h-full w-full object-cover"
        />
      ) : (
        <div className="flex h-full w-full items-center justify-center bg-gradient-to-br from-indigo-600 to-slate-900 p-1.5 text-center text-[10px] font-semibold leading-tight text-white">
          <span className="line-clamp-3">{title}</span>
        </div>
      )}
    </div>
  );
}

export default function LoansPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const initialTabParam = parseTabParam(searchParams.get('tab'));
  const [activeTab, setActiveTab] = useState<LoansTab>(
    initialTabParam ?? 'incoming'
  );
  const didAutoSelectTabRef = useRef(Boolean(initialTabParam));
  const [overview, setOverview] = useState<BorrowsOverview>({
    incoming: [],
    outgoing: [],
  });
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busyIds, setBusyIds] = useState<Set<string>>(() => new Set());

  const loadBorrows = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      const data = await borrowsApi.getAll();
      setOverview(data);

      if (!didAutoSelectTabRef.current) {
        didAutoSelectTabRef.current = true;
        const pendingCount = data.incoming.filter(
          (r) => r.status === 'PENDING'
        ).length;
        const lentCount = data.incoming.filter(
          (r) => r.status === 'APPROVED' || r.status === 'RETURN_PENDING'
        ).length;
        if (pendingCount === 0 && lentCount > 0) {
          setActiveTab('lent');
        }
      }
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.message);
      } else {
        setError('Could not load loans and requests. Please try again.');
      }
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadBorrows();
  }, [loadBorrows]);

  const incomingPending = useMemo(
    () => overview.incoming.filter((r) => r.status === 'PENDING'),
    [overview.incoming]
  );

  // Include both RETURN_PENDING (highlighted at top) and APPROVED loans
  const lentOut = useMemo(() => {
    const active = overview.incoming.filter(
      (r) => r.status === 'RETURN_PENDING' || r.status === 'APPROVED'
    );
    return active.sort((a, b) => {
      if (a.status === 'RETURN_PENDING' && b.status !== 'RETURN_PENDING') {
        return -1;
      }
      if (b.status === 'RETURN_PENDING' && a.status !== 'RETURN_PENDING') {
        return 1;
      }
      return 0;
    });
  }, [overview.incoming]);

  const borrowedByMe = useMemo(() => {
    const rank: Record<BorrowRequestStatus, number> = {
      RETURN_PENDING: 0,
      APPROVED: 1,
      PENDING: 2,
      RETURNED: 3,
      REJECTED: 4,
    };
    return [...overview.outgoing].sort(
      (a, b) => rank[a.status] - rank[b.status]
    );
  }, [overview.outgoing]);

  function setBusy(id: string, busy: boolean) {
    setBusyIds((prev) => {
      const next = new Set(prev);
      if (busy) next.add(id);
      else next.delete(id);
      return next;
    });
  }

  async function handleAction(
    item: BorrowRequestItem,
    action: 'approve' | 'reject' | 'return' | 'request-return'
  ) {
    setError(null);
    setMessage(null);
    setBusy(item.id, true);

    try {
      if (action === 'approve') {
        await borrowsApi.approve(item.id);
        setMessage(
          `Approved request — "${item.book.title}" is now lent to ${item.borrower.name}.`
        );
      } else if (action === 'reject') {
        await borrowsApi.reject(item.id);
        setMessage(
          `Declined request for "${item.book.title}". The book is available again.`
        );
      } else if (action === 'request-return') {
        const { borrowRequest } = await borrowsApi.requestReturn(item.id);
        setOverview((prev) => ({
          ...prev,
          outgoing: prev.outgoing.map((r) =>
            r.id === item.id ? borrowRequest : r
          ),
        }));
        setMessage(
          `Marked "${item.book.title}" as returned. Waiting for ${item.owner.name} to confirm receipt.`
        );
      } else {
        const { borrowRequest } = await borrowsApi.markReturned(item.id);
        setOverview((prev) => ({
          ...prev,
          incoming: prev.incoming.map((r) =>
            r.id === item.id ? borrowRequest : r
          ),
        }));
        setMessage(
          item.status === 'RETURN_PENDING'
            ? `Confirmed return of "${item.book.title}". It is now available in your library.`
            : `Marked "${item.book.title}" as returned. It is now available in your library.`
        );
      }
      await loadBorrows();
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.message);
      } else {
        setError('Action failed. Please try again.');
      }
    } finally {
      setBusy(item.id, false);
    }
  }

  const activeBorrowedCount = useMemo(
    () =>
      overview.outgoing.filter(
        (r) => r.status === 'APPROVED' || r.status === 'RETURN_PENDING'
      ).length,
    [overview.outgoing]
  );

  const returnPendingCount = useMemo(
    () => lentOut.filter((r) => r.status === 'RETURN_PENDING').length,
    [lentOut]
  );

  const tabs: Array<{ id: LoansTab; label: string; count: number; highlight?: boolean }> = [
    { id: 'incoming', label: 'Incoming Requests', count: incomingPending.length },
    {
      id: 'lent',
      label: 'Lent Out',
      count: lentOut.length,
      highlight: returnPendingCount > 0,
    },
    { id: 'borrowed', label: 'Borrowed by Me', count: activeBorrowedCount },
  ];

  return (
    <div className="min-h-screen bg-slate-50">
      <Navbar />

      <main className="mx-auto max-w-6xl px-4 py-8 sm:px-6">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            Loans &amp; Requests
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Manage incoming borrow requests, confirm returned books, and track
            books you&apos;ve borrowed.
          </p>
        </div>

        {/* Alerts */}
        {error && (
          <div
            role="alert"
            className="mt-5 flex items-center justify-between rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700"
          >
            <span>{error}</span>
            <button
              type="button"
              onClick={() => void loadBorrows()}
              className="text-xs font-semibold underline hover:text-red-800"
            >
              Retry
            </button>
          </div>
        )}

        {message && (
          <div className="mt-5 flex items-center justify-between rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
            <span>{message}</span>
            <button
              type="button"
              onClick={() => setMessage(null)}
              className="text-xs font-semibold underline hover:text-emerald-900"
            >
              Dismiss
            </button>
          </div>
        )}

        {/* Tabs */}
        <div className="mt-6 border-b border-slate-200">
          <div role="tablist" className="-mb-px flex flex-wrap gap-2">
            {tabs.map((tab) => {
              const isActive = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  onClick={() => {
                    didAutoSelectTabRef.current = true;
                    setActiveTab(tab.id);
                    setSearchParams({ tab: tab.id }, { replace: true });
                  }}
                  className={`inline-flex items-center gap-2 border-b-2 px-4 py-3 text-sm font-semibold transition ${
                    isActive
                      ? 'border-indigo-600 text-indigo-600'
                      : 'border-transparent text-slate-500 hover:border-slate-300 hover:text-slate-700'
                  }`}
                >
                  <span>{tab.label}</span>
                  {!isLoading && (
                    <span
                      className={`rounded-full px-2 py-0.5 text-xs font-semibold ${
                        tab.highlight
                          ? 'bg-sky-100 text-sky-700 ring-1 ring-inset ring-sky-600/20'
                          : isActive
                            ? 'bg-indigo-100 text-indigo-700'
                            : 'bg-slate-200/70 text-slate-600'
                      }`}
                    >
                      {tab.count}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>

        {/* Tab Content */}
        <div className="mt-6">
          {isLoading ? (
            <div className="space-y-4">
              {Array.from({ length: 3 }).map((_, idx) => (
                <div
                  key={idx}
                  className="flex items-center gap-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"
                >
                  <div className="h-24 w-16 animate-pulse rounded-lg bg-slate-200" />
                  <div className="flex-1 space-y-2.5">
                    <div className="h-4 w-1/3 animate-pulse rounded bg-slate-200" />
                    <div className="h-3.5 w-1/4 animate-pulse rounded bg-slate-200" />
                    <div className="h-3 w-1/2 animate-pulse rounded bg-slate-100" />
                  </div>
                </div>
              ))}
            </div>
          ) : activeTab === 'incoming' ? (
            incomingPending.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-slate-300 bg-white px-6 py-14 text-center">
                <p className="text-base font-semibold text-slate-800">
                  No incoming borrow requests
                </p>
                <p className="mt-1 text-sm text-slate-500">
                  When a friend asks to borrow one of your books, it will appear
                  here for approval.
                </p>
              </div>
            ) : (
              <div className="space-y-4">
                {incomingPending.map((req) => {
                  const isBusy = busyIds.has(req.id);
                  return (
                    <article
                      key={req.id}
                      className="flex flex-col gap-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:flex-row sm:items-center sm:justify-between"
                    >
                      <div className="flex items-start gap-4">
                        <BookThumb
                          title={req.book.title}
                          coverUrl={req.book.coverUrl}
                        />
                        <div className="min-w-0">
                          <h3 className="text-base font-semibold text-slate-900">
                            {req.book.title}
                          </h3>
                          <p className="text-sm text-slate-600">
                            {req.book.author}
                          </p>
                          <p className="mt-2 text-xs text-slate-500">
                            Requested by{' '}
                            <span className="font-semibold text-slate-800">
                              {req.borrower.name}
                            </span>{' '}
                            ({req.borrower.email}) on{' '}
                            {formatDate(req.requestedAt)}
                          </p>
                        </div>
                      </div>

                      <div className="flex shrink-0 items-center gap-2.5">
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleAction(req, 'approve')}
                          className="rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-60"
                        >
                          {isBusy ? 'Working...' : 'Approve'}
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleAction(req, 'reject')}
                          className="rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-60"
                        >
                          Reject
                        </button>
                      </div>
                    </article>
                  );
                })}
              </div>
            )
          ) : activeTab === 'lent' ? (
            lentOut.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-slate-300 bg-white px-6 py-14 text-center">
                <p className="text-base font-semibold text-slate-800">
                  No books currently lent out
                </p>
                <p className="mt-1 text-sm text-slate-500">
                  Approved borrow requests will be tracked here until the book
                  is returned.
                </p>
              </div>
            ) : (
              <div className="space-y-4">
                {lentOut.map((loan) => {
                  const isBusy = busyIds.has(loan.id);
                  const isReturnPending = loan.status === 'RETURN_PENDING';

                  return (
                    <article
                      key={loan.id}
                      className={`flex flex-col gap-4 rounded-2xl border p-5 shadow-sm sm:flex-row sm:items-center sm:justify-between ${
                        isReturnPending
                          ? 'border-sky-300 bg-sky-50/40 ring-1 ring-sky-200'
                          : 'border-slate-200 bg-white'
                      }`}
                    >
                      <div className="flex items-start gap-4">
                        <BookThumb
                          title={loan.book.title}
                          coverUrl={loan.book.coverUrl}
                        />
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <h3 className="text-base font-semibold text-slate-900">
                              {loan.book.title}
                            </h3>
                            {isReturnPending ? (
                              <span className="inline-flex items-center rounded-full bg-sky-100 px-2.5 py-0.5 text-xs font-semibold text-sky-800 ring-1 ring-inset ring-sky-600/25">
                                Borrower marked as returned
                              </span>
                            ) : (
                              <span className="inline-flex items-center rounded-full bg-indigo-50 px-2.5 py-0.5 text-xs font-medium text-indigo-700 ring-1 ring-inset ring-indigo-600/20">
                                Lent Out
                              </span>
                            )}
                          </div>
                          <p className="text-sm text-slate-600">
                            {loan.book.author}
                          </p>
                          <p className="mt-2 text-xs text-slate-500">
                            Borrowed by{' '}
                            <span className="font-semibold text-slate-800">
                              {loan.borrower.name}
                            </span>{' '}
                            ({loan.borrower.email}) &middot; Updated{' '}
                            {formatDate(loan.updatedAt)}
                          </p>
                        </div>
                      </div>

                      <div className="flex shrink-0 items-center">
                        {isReturnPending ? (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleAction(loan, 'return')}
                            className="rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-60"
                          >
                            {isBusy
                              ? 'Confirming...'
                              : 'Confirm Return Received'}
                          </button>
                        ) : (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleAction(loan, 'return')}
                            className="rounded-xl bg-indigo-600 px-4 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-60"
                          >
                            {isBusy ? 'Updating...' : 'Mark as Returned'}
                          </button>
                        )}
                      </div>
                    </article>
                  );
                })}
              </div>
            )
          ) : borrowedByMe.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-slate-300 bg-white px-6 py-14 text-center">
              <p className="text-base font-semibold text-slate-800">
                You haven&apos;t requested or borrowed any books yet
              </p>
              <p className="mt-1 text-sm text-slate-500">
                Browse your friends&apos; libraries to request a book to read.
              </p>
              <Link
                to="/friends"
                className="mt-5 inline-block rounded-xl bg-indigo-600 px-4 py-2 text-sm font-semibold text-white shadow-sm transition hover:bg-indigo-700"
              >
                Browse Friends
              </Link>
            </div>
          ) : (
            <div className="space-y-4">
              {borrowedByMe.map((item) => {
                const badge = BORROW_STATUS_BADGE[item.status];
                const isBusy = busyIds.has(item.id);
                const isApproved = item.status === 'APPROVED';

                return (
                  <article
                    key={item.id}
                    className={`flex flex-col gap-4 rounded-2xl border p-5 shadow-sm sm:flex-row sm:items-center sm:justify-between ${
                      item.status === 'RETURN_PENDING'
                        ? 'border-sky-200 bg-sky-50/30'
                        : 'border-slate-200 bg-white'
                    }`}
                  >
                    <div className="flex items-start gap-4">
                      <BookThumb
                        title={item.book.title}
                        coverUrl={item.book.coverUrl}
                      />
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="text-base font-semibold text-slate-900">
                            {item.book.title}
                          </h3>
                          {isApproved && (
                            <span
                              className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium ring-1 ring-inset ${badge.classes}`}
                            >
                              {badge.label}
                            </span>
                          )}
                        </div>
                        <p className="text-sm text-slate-600">
                          {item.book.author}
                        </p>
                        <p className="mt-2 text-xs text-slate-500">
                          Owner:{' '}
                          <Link
                            to={`/friends/${item.owner.id}/library`}
                            className="font-semibold text-indigo-600 hover:text-indigo-500"
                          >
                            {item.owner.name}
                          </Link>{' '}
                          &middot; Requested {formatDate(item.requestedAt)}
                        </p>
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center">
                      {isApproved ? (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() =>
                            void handleAction(item, 'request-return')
                          }
                          className="rounded-xl bg-indigo-600 px-4 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-60"
                        >
                          {isBusy ? 'Submitting...' : 'Mark as Returned'}
                        </button>
                      ) : (
                        <span
                          className={`inline-flex items-center rounded-full px-3 py-1 text-xs font-semibold ring-1 ring-inset ${badge.classes}`}
                        >
                          {badge.label}
                        </span>
                      )}
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </div>
      </main>
    </div>
  );
}
