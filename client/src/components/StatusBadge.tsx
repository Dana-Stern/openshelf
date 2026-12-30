import { useTranslation } from 'react-i18next';
import type { BookStatus } from '../types/book';

const STATUS_CLASSES: Record<BookStatus, string> = {
  AVAILABLE: 'bg-emerald-50 text-emerald-700 ring-emerald-600/20',
  REQUESTED: 'bg-amber-50 text-amber-700 ring-amber-600/20',
  BORROWED: 'bg-indigo-50 text-indigo-700 ring-indigo-600/20',
  RETURN_PENDING: 'bg-sky-50 text-sky-700 ring-sky-600/20',
};

export default function StatusBadge({ status }: { status: BookStatus }) {
  const { t } = useTranslation();
  const classes = STATUS_CLASSES[status] ?? STATUS_CLASSES.AVAILABLE;

  return (
    <span
      className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium ring-1 ring-inset ${classes}`}
    >
      {t(`status.${status}`)}
    </span>
  );
}
