import type { BookStatus } from '../types/book';

const STATUS_STYLES: Record<BookStatus, { label: string; classes: string }> = {
  AVAILABLE: {
    label: 'Available',
    classes: 'bg-emerald-50 text-emerald-700 ring-emerald-600/20',
  },
  REQUESTED: {
    label: 'Requested',
    classes: 'bg-amber-50 text-amber-700 ring-amber-600/20',
  },
  BORROWED: {
    label: 'Borrowed',
    classes: 'bg-indigo-50 text-indigo-700 ring-indigo-600/20',
  },
  RETURN_PENDING: {
    label: 'Return Pending',
    classes: 'bg-sky-50 text-sky-700 ring-sky-600/20',
  },
};

export default function StatusBadge({ status }: { status: BookStatus }) {
  const config = STATUS_STYLES[status] ?? STATUS_STYLES.AVAILABLE;

  return (
    <span
      className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium ring-1 ring-inset ${config.classes}`}
    >
      {config.label}
    </span>
  );
}
