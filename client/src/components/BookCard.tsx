import { useState, type ReactNode } from 'react';
import type { Book } from '../types/book';
import StatusBadge from './StatusBadge';

interface BookCardProps {
  book: Book;
  onDelete?: (bookId: string) => Promise<void>;
  deleteLabel?: string;
  deleteConfirmText?: string;
  deleteDisabledReason?: string;
  badge?: ReactNode;
  secondaryBadge?: ReactNode;
  footer?: ReactNode;
}

export default function BookCard({
  book,
  onDelete,
  deleteLabel = 'Remove from shelf',
  deleteConfirmText = 'Remove book?',
  deleteDisabledReason,
  badge,
  secondaryBadge,
  footer,
}: BookCardProps) {
  const [imageError, setImageError] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);

  async function handleConfirmDelete() {
    if (!onDelete) return;
    setIsDeleting(true);
    try {
      await onDelete(book.id);
    } finally {
      setIsDeleting(false);
      setConfirmingDelete(false);
    }
  }

  const showDeleteSection = Boolean(onDelete || deleteDisabledReason);

  return (
    <article className="group flex flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm transition hover:shadow-md">
      <div className="relative aspect-[3/4] w-full overflow-hidden bg-slate-100">
        {book.coverUrl && !imageError ? (
          <img
            src={book.coverUrl}
            alt={`Cover of ${book.title}`}
            onError={() => setImageError(true)}
            className="h-full w-full object-cover transition duration-300 group-hover:scale-[1.02]"
          />
        ) : (
          <div className="flex h-full w-full flex-col justify-between bg-gradient-to-br from-indigo-600 via-indigo-700 to-slate-900 p-5 text-white">
            <span className="text-xs font-medium uppercase tracking-wider text-indigo-200">
              {book.genre || 'OpenShelf'}
            </span>
            <div>
              <p className="line-clamp-3 text-lg font-bold leading-snug">
                {book.title}
              </p>
              <p className="mt-1 line-clamp-1 text-sm text-indigo-200">
                {book.author}
              </p>
            </div>
          </div>
        )}

        {secondaryBadge && (
          <div className="absolute left-3 top-3 max-w-[55%]">
            <div className="rounded-full bg-white/95 p-0.5 shadow-sm backdrop-blur">
              {secondaryBadge}
            </div>
          </div>
        )}

        <div className="absolute right-3 top-3 max-w-[65%]">
          <div className="rounded-full bg-white/95 p-0.5 shadow-sm backdrop-blur">
            {badge ?? <StatusBadge status={book.status} />}
          </div>
        </div>
      </div>

      <div className="flex flex-1 flex-col p-4">
        <div className="flex items-start justify-between gap-2">
          <h3
            className="line-clamp-2 text-base font-semibold text-slate-900"
            title={book.title}
          >
            {book.title}
          </h3>
        </div>

        <p className="mt-1 text-sm text-slate-600" title={book.author}>
          {book.author}
        </p>

        <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
          {book.genre && (
            <span className="inline-flex items-center rounded-md bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-600">
              {book.genre}
            </span>
          )}
          {book.isbn && (
            <span className="text-xs text-slate-400">ISBN {book.isbn}</span>
          )}
        </div>

        {book.description && (
          <p className="mt-3 line-clamp-3 text-xs leading-relaxed text-slate-500">
            {book.description}
          </p>
        )}

        {(footer || showDeleteSection) && (
          <div className="mt-auto space-y-3 pt-4">
            {footer}

            {showDeleteSection && (
              <>
                {deleteDisabledReason ? (
                  <div className="border-t border-slate-100 pt-3 text-right">
                    <span
                      className="text-xs text-slate-400"
                      title={deleteDisabledReason}
                    >
                      {deleteDisabledReason}
                    </span>
                  </div>
                ) : confirmingDelete ? (
                  <div className="flex flex-col gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2.5">
                    <span className="text-xs font-medium text-red-700">
                      {deleteConfirmText}
                    </span>
                    <div className="flex items-center justify-end gap-1.5">
                      <button
                        type="button"
                        disabled={isDeleting}
                        onClick={() => setConfirmingDelete(false)}
                        className="rounded-md bg-white px-2.5 py-1 text-xs font-medium text-slate-600 ring-1 ring-slate-200 hover:bg-slate-50 disabled:opacity-50"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        disabled={isDeleting}
                        onClick={handleConfirmDelete}
                        className="rounded-md bg-red-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-red-700 disabled:opacity-50"
                      >
                        {isDeleting ? 'Removing...' : 'Remove'}
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="flex items-center justify-end border-t border-slate-100 pt-3">
                    <button
                      type="button"
                      onClick={() => setConfirmingDelete(true)}
                      className="text-xs font-medium text-slate-400 transition hover:text-red-600"
                    >
                      {deleteLabel}
                    </button>
                  </div>
                )}
              </>
            )}
          </div>
        )}
      </div>
    </article>
  );
}
