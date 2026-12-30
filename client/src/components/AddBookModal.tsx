import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
  type FormEvent,
} from 'react';
import { useTranslation } from 'react-i18next';
import { translateApiError } from '../i18n/translateError';
import { booksApi } from '../lib/api';
import type { Book, BookSearchResult, RecognizedBook } from '../types/book';
import { translateGenre } from '../utils/translateGenre';

interface AddBookModalProps {
  isOpen: boolean;
  onClose: () => void;
  onBookAdded: (book: Book) => void;
}

type ModalStep = 'select' | 'review';
type SelectTab = 'scan' | 'search';
type ReviewSource = 'scan' | 'search' | 'manual';

interface BookFormState {
  title: string;
  author: string;
  isbn: string;
  genre: string;
  coverUrl: string;
  description: string;
}

const EMPTY_FORM: BookFormState = {
  title: '',
  author: '',
  isbn: '',
  genre: '',
  coverUrl: '',
  description: '',
};

export default function AddBookModal({
  isOpen,
  onClose,
  onBookAdded,
}: AddBookModalProps) {
  const { t, i18n } = useTranslation();

  const [step, setStep] = useState<ModalStep>('select');
  const [activeTab, setActiveTab] = useState<SelectTab>('scan');
  const [reviewSource, setReviewSource] = useState<ReviewSource>('scan');

  // Cover scan state
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [isRecognizing, setIsRecognizing] = useState(false);
  const [recognitionInfo, setRecognitionInfo] = useState<RecognizedBook | null>(
    null
  );

  // Text search state
  const [searchQuery, setSearchQuery] = useState('');
  const [lastSearchedQuery, setLastSearchedQuery] = useState('');
  const [searchResults, setSearchResults] = useState<BookSearchResult[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const [hasSearched, setHasSearched] = useState(false);
  const [brokenResultImages, setBrokenResultImages] = useState<Set<number>>(
    () => new Set()
  );
  const searchRequestIdRef = useRef(0);

  // Review / save state
  const [form, setForm] = useState<BookFormState>(EMPTY_FORM);
  const [coverPreviewError, setCoverPreviewError] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!isOpen) return;

    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape' && !isRecognizing && !isSaving) {
        onClose();
      }
    }

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, isRecognizing, isSaving, onClose]);

  useEffect(() => {
    return () => {
      if (previewUrl) {
        URL.revokeObjectURL(previewUrl);
      }
    };
  }, [previewUrl]);

  useEffect(() => {
    if (!isOpen) {
      setStep('select');
      setActiveTab('scan');
      setReviewSource('scan');
      setError(null);
      setIsRecognizing(false);
      setIsSaving(false);
      setRecognitionInfo(null);
      setSearchQuery('');
      setLastSearchedQuery('');
      setSearchResults([]);
      setIsSearching(false);
      setHasSearched(false);
      setBrokenResultImages(new Set());
      setForm(EMPTY_FORM);
      setCoverPreviewError(false);
      setPreviewUrl((prev) => {
        if (prev) URL.revokeObjectURL(prev);
        return null;
      });
    }
  }, [isOpen]);

  useEffect(() => {
    if (isOpen && step === 'select' && activeTab === 'search') {
      searchInputRef.current?.focus();
    }
  }, [isOpen, step, activeTab]);

  const executeSearch = useCallback(
    async (rawQuery: string) => {
      const trimmed = rawQuery.trim();
      const requestId = ++searchRequestIdRef.current;

      if (!trimmed) {
        setSearchResults([]);
        setHasSearched(false);
        setLastSearchedQuery('');
        setIsSearching(false);
        setError(null);
        return;
      }

      setIsSearching(true);
      setError(null);
      try {
        const { books } = await booksApi.search(trimmed);
        if (requestId !== searchRequestIdRef.current) return;
        setSearchResults(books);
        setBrokenResultImages(new Set());
        setLastSearchedQuery(trimmed);
        setHasSearched(true);
      } catch (err) {
        if (requestId !== searchRequestIdRef.current) return;
        setError(translateApiError(err, t, 'addBook.searchError'));
      } finally {
        if (requestId === searchRequestIdRef.current) {
          setIsSearching(false);
        }
      }
    },
    [t]
  );

  useEffect(() => {
    if (!isOpen || step !== 'select' || activeTab !== 'search') return;

    const trimmed = searchQuery.trim();
    if (!trimmed) {
      searchRequestIdRef.current += 1;
      setSearchResults([]);
      setHasSearched(false);
      setLastSearchedQuery('');
      setIsSearching(false);
      return;
    }

    if (trimmed.length < 2) return;

    const timer = window.setTimeout(() => {
      void executeSearch(trimmed);
    }, 450);

    return () => window.clearTimeout(timer);
  }, [isOpen, step, activeTab, searchQuery, executeSearch]);

  if (!isOpen) {
    return null;
  }

  async function processFile(file: File) {
    if (!file.type.startsWith('image/')) {
      setError(t('addBook.invalidImageType'));
      return;
    }

    if (file.size > 10 * 1024 * 1024) {
      setError(t('addBook.imageTooLarge'));
      return;
    }

    setError(null);
    setRecognitionInfo(null);
    setPreviewUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return URL.createObjectURL(file);
    });

    setIsRecognizing(true);
    try {
      const { book } = await booksApi.recognize(file);
      setRecognitionInfo(book);
      setForm({
        title: book.title || '',
        author: book.author || '',
        isbn: book.isbn || '',
        genre: translateGenre(book.genre, i18n.language) || '',
        coverUrl: book.coverUrl || '',
        description: book.description || '',
      });
      setCoverPreviewError(false);
      setReviewSource('scan');
      setStep('review');
    } catch (err) {
      setError(translateApiError(err, t, 'addBook.recognizeFallbackError'));
    } finally {
      setIsRecognizing(false);
    }
  }

  function handleFileChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (file) {
      void processFile(file);
    }
  }

  function handleDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setIsDragging(false);
    if (isRecognizing) return;
    const file = event.dataTransfer.files?.[0];
    if (file) {
      void processFile(file);
    }
  }

  function handleSearchSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void executeSearch(searchQuery);
  }

  function handleSelectSearchResult(result: BookSearchResult) {
    setError(null);
    setRecognitionInfo(null);
    setForm({
      title: result.title || '',
      author: result.author || '',
      isbn: result.isbn || '',
      genre: translateGenre(result.genre, i18n.language) || '',
      coverUrl: result.coverUrl || '',
      description: result.description || '',
    });
    setCoverPreviewError(false);
    setReviewSource('search');
    setStep('review');
  }

  async function handleSave(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);

    const title = form.title.trim();
    const author = form.author.trim();

    if (!title) {
      setError(t('addBook.titleRequired'));
      return;
    }
    if (!author) {
      setError(t('addBook.authorRequired'));
      return;
    }

    setIsSaving(true);
    try {
      const { book } = await booksApi.create({
        title,
        author,
        isbn: form.isbn.trim() || null,
        genre: form.genre.trim() || null,
        coverUrl: form.coverUrl.trim() || null,
        description: form.description.trim() || null,
      });
      onBookAdded(book);
      onClose();
    } catch (err) {
      setError(translateApiError(err, t, 'addBook.saveError'));
    } finally {
      setIsSaving(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="add-book-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget && !isRecognizing && !isSaving) {
          onClose();
        }
      }}
    >
      <div className="relative flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl bg-white shadow-xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
          <div>
            <h2
              id="add-book-modal-title"
              className="text-lg font-bold text-slate-900"
            >
              {step === 'select'
                ? t('addBook.titleSelect')
                : t('addBook.titleReview')}
            </h2>
            <p className="text-xs text-slate-500">
              {step === 'select'
                ? t('addBook.subtitleSelect')
                : t('addBook.subtitleReview')}
            </p>
          </div>
          <button
            type="button"
            disabled={isRecognizing || isSaving}
            onClick={onClose}
            aria-label={t('addBook.closeAria')}
            className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-100 hover:text-slate-600 disabled:opacity-50"
          >
            <svg className="h-5 w-5" viewBox="0 0 20 20" fill="currentColor">
              <path
                fillRule="evenodd"
                d="M4.293 4.293a1 1 0 011.414 0L10 8.586l4.293-4.293a1 1 0 111.414 1.414L11.414 10l4.293 4.293a1 1 0 01-1.414 1.414L10 11.414l-4.293 4.293a1 1 0 01-1.414-1.414L8.586 10 4.293 5.707a1 1 0 010-1.414z"
                clipRule="evenodd"
              />
            </svg>
          </button>
        </div>

        {/* Mode Tabs */}
        {step === 'select' && (
          <div className="border-b border-slate-200 bg-slate-50/70 px-6 pt-3">
            <div role="tablist" className="flex gap-2">
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'scan'}
                disabled={isRecognizing}
                onClick={() => {
                  setError(null);
                  setActiveTab('scan');
                }}
                className={`inline-flex items-center gap-2 border-b-2 px-4 py-2.5 text-sm font-semibold transition ${
                  activeTab === 'scan'
                    ? 'border-indigo-600 text-indigo-600'
                    : 'border-transparent text-slate-500 hover:text-slate-700'
                }`}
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
                    d="M3 9a2 2 0 012-2h.93a2 2 0 001.664-.89l.812-1.22A2 2 0 0110.07 4h3.86a2 2 0 011.664.89l.812 1.22A2 2 0 0018.07 7H19a2 2 0 012 2v9a2 2 0 01-2 2H5a2 2 0 01-2-2V9z"
                  />
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    d="M15 13a3 3 0 11-6 0 3 3 0 016 0z"
                  />
                </svg>
                {t('addBook.tabScan')}
              </button>

              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'search'}
                disabled={isRecognizing}
                onClick={() => {
                  setError(null);
                  setActiveTab('search');
                }}
                className={`inline-flex items-center gap-2 border-b-2 px-4 py-2.5 text-sm font-semibold transition ${
                  activeTab === 'search'
                    ? 'border-indigo-600 text-indigo-600'
                    : 'border-transparent text-slate-500 hover:text-slate-700'
                }`}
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
                    d="M21 21l-4.35-4.35M17 11a6 6 0 11-12 0 6 6 0 0112 0z"
                  />
                </svg>
                {t('addBook.tabSearch')}
              </button>
            </div>
          </div>
        )}

        {/* Body */}
        <div className="overflow-y-auto px-6 py-5">
          {error && (
            <div
              role="alert"
              className="mb-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700"
            >
              {error}
            </div>
          )}

          {step === 'select' && activeTab === 'scan' && (
            <div>
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                onChange={handleFileChange}
                className="hidden"
              />
              <input
                ref={cameraInputRef}
                type="file"
                accept="image/*"
                capture="environment"
                onChange={handleFileChange}
                className="hidden"
              />

              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  if (!isRecognizing) setIsDragging(true);
                }}
                onDragLeave={() => setIsDragging(false)}
                onDrop={handleDrop}
                className={`relative flex flex-col items-center justify-center rounded-xl border-2 border-dashed px-6 py-10 text-center transition ${
                  isDragging
                    ? 'border-indigo-500 bg-indigo-50/70'
                    : 'border-slate-300 bg-slate-50/70 hover:border-slate-400'
                }`}
              >
                {isRecognizing ? (
                  <div className="flex flex-col items-center gap-4">
                    {previewUrl && (
                      <img
                        src={previewUrl}
                        alt=""
                        className="h-36 w-28 rounded-lg object-cover shadow-md ring-1 ring-slate-200"
                      />
                    )}
                    <div className="h-8 w-8 animate-spin rounded-full border-4 border-indigo-200 border-t-indigo-600" />
                    <div>
                      <p className="text-sm font-semibold text-slate-900">
                        {t('addBook.scanningTitle')}
                      </p>
                      <p className="mt-1 text-xs text-slate-500">
                        {t('addBook.scanningSubtitle')}
                      </p>
                    </div>
                  </div>
                ) : (
                  <>
                    {previewUrl ? (
                      <img
                        src={previewUrl}
                        alt=""
                        className="mb-4 h-36 w-28 rounded-lg object-cover shadow-md ring-1 ring-slate-200"
                      />
                    ) : (
                      <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-indigo-100 text-indigo-600">
                        <svg
                          className="h-6 w-6"
                          fill="none"
                          viewBox="0 0 24 24"
                          stroke="currentColor"
                          strokeWidth={1.8}
                        >
                          <path
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            d="M3 9a2 2 0 012-2h.93a2 2 0 001.664-.89l.812-1.22A2 2 0 0110.07 4h3.86a2 2 0 011.664.89l.812 1.22A2 2 0 0018.07 7H19a2 2 0 012 2v9a2 2 0 01-2 2H5a2 2 0 01-2-2V9z"
                          />
                          <path
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            d="M15 13a3 3 0 11-6 0 3 3 0 016 0z"
                          />
                        </svg>
                      </div>
                    )}

                    <p className="text-sm font-semibold text-slate-900">
                      {t('addBook.dropTitle')}
                    </p>
                    <p className="mt-1 text-xs text-slate-500">
                      {t('addBook.dropSubtitle')}
                    </p>

                    <div className="mt-5 flex flex-wrap items-center justify-center gap-3">
                      <button
                        type="button"
                        onClick={() => fileInputRef.current?.click()}
                        className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white shadow-sm transition hover:bg-indigo-700"
                      >
                        {t('addBook.uploadPhoto')}
                      </button>
                      <button
                        type="button"
                        onClick={() => cameraInputRef.current?.click()}
                        className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 shadow-sm transition hover:bg-slate-50"
                      >
                        {t('addBook.takePhoto')}
                      </button>
                    </div>
                  </>
                )}
              </div>

              {!isRecognizing && (
                <div className="mt-5 text-center">
                  <button
                    type="button"
                    onClick={() => {
                      setError(null);
                      setRecognitionInfo(null);
                      setForm(EMPTY_FORM);
                      setReviewSource('manual');
                      setStep('review');
                    }}
                    className="text-xs font-medium text-slate-500 underline-offset-4 hover:text-indigo-600 hover:underline"
                  >
                    {t('addBook.enterManually')}
                  </button>
                </div>
              )}
            </div>
          )}

          {step === 'select' && activeTab === 'search' && (
            <div>
              <form onSubmit={handleSearchSubmit} className="flex gap-2">
                <input
                  ref={searchInputRef}
                  type="search"
                  dir={searchQuery ? 'auto' : undefined}
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder={t('addBook.searchPlaceholder')}
                  className="block flex-1 rounded-xl border border-slate-300 px-3.5 py-2.5 text-start text-sm text-slate-900 shadow-sm placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-200"
                />
                <button
                  type="submit"
                  disabled={isSearching || !searchQuery.trim()}
                  className="rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {isSearching ? t('common.searching') : t('common.search')}
                </button>
              </form>

              <div className="mt-5">
                {isSearching ? (
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    {Array.from({ length: 4 }).map((_, idx) => (
                      <div
                        key={idx}
                        className="flex gap-3 rounded-xl border border-slate-200 p-3"
                      >
                        <div className="h-24 w-16 shrink-0 animate-pulse rounded-lg bg-slate-200" />
                        <div className="flex-1 space-y-2 py-1">
                          <div className="h-4 w-4/5 animate-pulse rounded bg-slate-200" />
                          <div className="h-3.5 w-3/5 animate-pulse rounded bg-slate-200" />
                          <div className="h-3 w-2/5 animate-pulse rounded bg-slate-100" />
                        </div>
                      </div>
                    ))}
                  </div>
                ) : searchResults.length > 0 ? (
                  <>
                    <p className="mb-3 text-xs font-medium text-slate-500">
                      {t('addBook.resultsSummary', {
                        count: searchResults.length,
                        query: lastSearchedQuery,
                      })}
                    </p>
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      {searchResults.map((result, idx) => {
                        const showCover =
                          Boolean(result.coverUrl) &&
                          !brokenResultImages.has(idx);

                        return (
                          <button
                            key={`${result.isbn ?? result.title}-${idx}`}
                            type="button"
                            onClick={() => handleSelectSearchResult(result)}
                            className="group flex gap-3.5 rounded-xl border border-slate-200 bg-white p-3 text-start transition hover:border-indigo-400 hover:bg-indigo-50/30 hover:shadow-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
                          >
                            <div className="h-24 w-16 shrink-0 overflow-hidden rounded-lg border border-slate-200 bg-slate-100">
                              {showCover ? (
                                <img
                                  src={result.coverUrl!}
                                  alt={result.title}
                                  onError={() =>
                                    setBrokenResultImages((prev) => {
                                      const next = new Set(prev);
                                      next.add(idx);
                                      return next;
                                    })
                                  }
                                  className="h-full w-full object-cover transition duration-200 group-hover:scale-105"
                                />
                              ) : (
                                <div className="flex h-full w-full flex-col items-center justify-center bg-gradient-to-br from-indigo-500 to-slate-800 p-1.5 text-center text-[10px] font-semibold leading-tight text-white">
                                  <span className="line-clamp-3" dir="auto">
                                    {result.title}
                                  </span>
                                </div>
                              )}
                            </div>

                            <div className="flex min-w-0 flex-1 flex-col">
                              <p
                                className="line-clamp-2 text-sm font-semibold text-slate-900 group-hover:text-indigo-700"
                                dir="auto"
                              >
                                {result.title}
                              </p>
                              <p
                                className="mt-0.5 line-clamp-1 text-xs text-slate-600"
                                dir="auto"
                              >
                                {result.author}
                              </p>
                              <div className="mt-auto flex flex-wrap items-center gap-1.5 pt-2">
                                {result.genre && (
                                  <span
                                    className="max-w-[120px] truncate rounded bg-slate-100 px-1.5 py-0.5 text-[11px] font-medium text-slate-600"
                                    dir="auto"
                                  >
                                    {translateGenre(result.genre, i18n.language)}
                                  </span>
                                )}
                                {result.isbn && (
                                  <span
                                    className="text-[11px] text-slate-400"
                                    dir="ltr"
                                  >
                                    {result.isbn}
                                  </span>
                                )}
                              </div>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </>
                ) : hasSearched ? (
                  <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50/70 px-6 py-10 text-center">
                    <p className="text-sm font-semibold text-slate-800">
                      {t('addBook.noResultsTitle', {
                        query: lastSearchedQuery,
                      })}
                    </p>
                    <p className="mt-1 text-xs text-slate-500">
                      {t('addBook.noResultsSubtitle')}
                    </p>
                    <button
                      type="button"
                      onClick={() => {
                        setError(null);
                        setForm({
                          ...EMPTY_FORM,
                          title: lastSearchedQuery,
                        });
                        setReviewSource('manual');
                        setStep('review');
                      }}
                      className="mt-4 text-xs font-semibold text-indigo-600 hover:text-indigo-500"
                    >
                      {t('addBook.enterManuallyShort')}
                    </button>
                  </div>
                ) : (
                  <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50/70 px-6 py-10 text-center">
                    <div className="mx-auto mb-3 flex h-11 w-11 items-center justify-center rounded-full bg-indigo-100 text-indigo-600">
                      <svg
                        className="h-5 w-5"
                        fill="none"
                        viewBox="0 0 24 24"
                        stroke="currentColor"
                        strokeWidth={1.8}
                      >
                        <path
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          d="M21 21l-4.35-4.35M17 11a6 6 0 11-12 0 6 6 0 0112 0z"
                        />
                      </svg>
                    </div>
                    <p className="text-sm font-semibold text-slate-900">
                      {t('addBook.searchPromptTitle')}
                    </p>
                    <p className="mt-1 text-xs text-slate-500">
                      {t('addBook.searchPromptSubtitle')}
                    </p>
                  </div>
                )}

                {!isSearching && (
                  <div className="mt-5 text-center">
                    <button
                      type="button"
                      onClick={() => {
                        setError(null);
                        setRecognitionInfo(null);
                        setForm(EMPTY_FORM);
                        setReviewSource('manual');
                        setStep('review');
                      }}
                      className="text-xs font-medium text-slate-500 underline-offset-4 hover:text-indigo-600 hover:underline"
                    >
                      {t('addBook.enterManually')}
                    </button>
                  </div>
                )}
              </div>
            </div>
          )}

          {step === 'review' && (
            <form
              id="save-book-form"
              onSubmit={handleSave}
              className="space-y-4"
            >
              {reviewSource === 'scan' && recognitionInfo && (
                <div
                  className={`rounded-lg border px-4 py-3 text-xs ${
                    recognitionInfo.enriched
                      ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                      : 'border-amber-200 bg-amber-50 text-amber-800'
                  }`}
                >
                  {recognitionInfo.enriched
                    ? t('addBook.scanMatchedEnriched', {
                        title:
                          recognitionInfo.recognized.title ||
                          recognitionInfo.title,
                      })
                    : t('addBook.scanMatchedBasic', {
                        title:
                          recognitionInfo.recognized.title ||
                          recognitionInfo.title,
                      })}
                </div>
              )}

              {reviewSource === 'search' && (
                <div className="rounded-lg border border-indigo-200 bg-indigo-50 px-4 py-3 text-xs text-indigo-800">
                  {t('addBook.searchSelectedBanner')}
                </div>
              )}

              <div className="flex flex-col gap-5 sm:flex-row">
                {/* Cover Thumbnail Preview */}
                <div className="flex shrink-0 flex-col items-center">
                  <div className="h-44 w-32 overflow-hidden rounded-xl border border-slate-200 bg-slate-100 shadow-sm">
                    {form.coverUrl && !coverPreviewError ? (
                      <img
                        src={form.coverUrl}
                        alt={form.title || ''}
                        onError={() => setCoverPreviewError(true)}
                        className="h-full w-full object-cover"
                      />
                    ) : reviewSource === 'scan' && previewUrl ? (
                      <img
                        src={previewUrl}
                        alt=""
                        className="h-full w-full object-cover opacity-80"
                      />
                    ) : (
                      <div className="flex h-full w-full items-center justify-center p-3 text-center text-xs text-slate-400">
                        {t('addBook.noCoverPreview')}
                      </div>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setError(null);
                      if (reviewSource === 'search') {
                        setActiveTab('search');
                      } else if (reviewSource === 'scan') {
                        setActiveTab('scan');
                      }
                      setStep('select');
                    }}
                    className="mt-2.5 text-xs font-medium text-indigo-600 hover:text-indigo-500"
                  >
                    {reviewSource === 'search'
                      ? t('addBook.backToSearch')
                      : t('addBook.scanOrSearchAnother')}
                  </button>
                </div>

                {/* Editable Fields */}
                <div className="flex-1 space-y-3.5">
                  <div>
                    <label
                      htmlFor="book-title"
                      className="block text-xs font-semibold uppercase tracking-wide text-slate-600"
                    >
                      {t('addBook.fieldTitle')}
                    </label>
                    <input
                      id="book-title"
                      type="text"
                      dir={form.title ? 'auto' : undefined}
                      required
                      value={form.title}
                      onChange={(e) =>
                        setForm((prev) => ({ ...prev, title: e.target.value }))
                      }
                      placeholder={t('addBook.fieldTitlePlaceholder')}
                      className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 shadow-sm focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-200"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="book-author"
                      className="block text-xs font-semibold uppercase tracking-wide text-slate-600"
                    >
                      {t('addBook.fieldAuthor')}
                    </label>
                    <input
                      id="book-author"
                      type="text"
                      dir={form.author ? 'auto' : undefined}
                      required
                      value={form.author}
                      onChange={(e) =>
                        setForm((prev) => ({ ...prev, author: e.target.value }))
                      }
                      placeholder={t('addBook.fieldAuthorPlaceholder')}
                      className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 shadow-sm focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-200"
                    />
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                      <label
                        htmlFor="book-genre"
                        className="block text-xs font-semibold uppercase tracking-wide text-slate-600"
                      >
                        {t('addBook.fieldGenre')}
                      </label>
                      <input
                        id="book-genre"
                        type="text"
                        dir={form.genre ? 'auto' : undefined}
                        value={form.genre}
                        onChange={(e) =>
                          setForm((prev) => ({
                            ...prev,
                            genre: e.target.value,
                          }))
                        }
                        placeholder={t('addBook.fieldGenrePlaceholder')}
                        className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 shadow-sm focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-200"
                      />
                    </div>

                    <div>
                      <label
                        htmlFor="book-isbn"
                        className="block text-xs font-semibold uppercase tracking-wide text-slate-600"
                      >
                        {t('addBook.fieldIsbn')}
                      </label>
                      <input
                        id="book-isbn"
                        type="text"
                        dir="ltr"
                        value={form.isbn}
                        onChange={(e) =>
                          setForm((prev) => ({ ...prev, isbn: e.target.value }))
                        }
                        placeholder={t('addBook.fieldIsbnPlaceholder')}
                        className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 shadow-sm focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-200"
                      />
                    </div>
                  </div>

                  <div>
                    <label
                      htmlFor="book-cover-url"
                      className="block text-xs font-semibold uppercase tracking-wide text-slate-600"
                    >
                      {t('addBook.fieldCoverUrl')}
                    </label>
                    <input
                      id="book-cover-url"
                      type="url"
                      dir="ltr"
                      value={form.coverUrl}
                      onChange={(e) => {
                        setCoverPreviewError(false);
                        setForm((prev) => ({
                          ...prev,
                          coverUrl: e.target.value,
                        }));
                      }}
                      placeholder={t('addBook.fieldCoverUrlPlaceholder')}
                      className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 shadow-sm focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-200"
                    />
                  </div>
                </div>
              </div>

              <div>
                <label
                  htmlFor="book-description"
                  className="block text-xs font-semibold uppercase tracking-wide text-slate-600"
                >
                  {t('addBook.fieldDescription')}
                </label>
                <textarea
                  id="book-description"
                  rows={3}
                  dir={form.description ? 'auto' : undefined}
                  value={form.description}
                  onChange={(e) =>
                    setForm((prev) => ({
                      ...prev,
                      description: e.target.value,
                    }))
                  }
                  placeholder={t('addBook.fieldDescriptionPlaceholder')}
                  className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 shadow-sm focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-200"
                />
              </div>
            </form>
          )}
        </div>

        {/* Footer */}
        {step === 'review' && (
          <div className="flex items-center justify-end gap-3 border-t border-slate-200 bg-slate-50 px-6 py-3.5">
            <button
              type="button"
              disabled={isSaving}
              onClick={onClose}
              className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              {t('common.cancel')}
            </button>
            <button
              type="submit"
              form="save-book-form"
              disabled={isSaving}
              className="rounded-lg bg-indigo-600 px-5 py-2 text-sm font-semibold text-white shadow-sm transition hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {isSaving ? t('addBook.savingButton') : t('addBook.saveButton')}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
