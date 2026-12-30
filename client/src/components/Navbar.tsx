import { Link, useLocation } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';

export default function Navbar() {
  const { user, logout } = useAuth();
  const { pathname } = useLocation();

  const isLibraryActive = pathname === '/' || pathname === '/library';
  const isFriendsActive = pathname.startsWith('/friends');
  const isLoansActive = pathname.startsWith('/loans');

  return (
    <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/95 backdrop-blur">
      <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-3.5 sm:px-6">
        <div className="flex items-center gap-3 sm:gap-6">
          <Link to="/" className="flex shrink-0 items-center gap-2.5">
            <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-indigo-600 text-sm font-bold text-white shadow-sm">
              OS
            </span>
            <span className="hidden text-lg font-bold tracking-tight text-slate-900 sm:inline">
              OpenShelf
            </span>
          </Link>

          <nav className="flex items-center gap-1">
            <Link
              to="/"
              className={`rounded-lg px-2.5 py-1.5 text-sm font-medium transition sm:px-3 ${
                isLibraryActive
                  ? 'bg-indigo-50 text-indigo-700'
                  : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
              }`}
            >
              My Library
            </Link>
            <Link
              to="/friends"
              className={`rounded-lg px-2.5 py-1.5 text-sm font-medium transition sm:px-3 ${
                isFriendsActive
                  ? 'bg-indigo-50 text-indigo-700'
                  : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
              }`}
            >
              Friends
            </Link>
            <Link
              to="/loans"
              className={`rounded-lg px-2.5 py-1.5 text-sm font-medium transition sm:px-3 ${
                isLoansActive
                  ? 'bg-indigo-50 text-indigo-700'
                  : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
              }`}
            >
              Loans &amp; Requests
            </Link>
          </nav>
        </div>

        <div className="flex shrink-0 items-center gap-4">
          <div className="hidden text-right md:block">
            <p className="text-sm font-medium text-slate-900">{user?.name}</p>
            <p className="text-xs text-slate-500">{user?.email}</p>
          </div>
          <button
            type="button"
            onClick={logout}
            className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium text-slate-700 transition hover:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:ring-offset-2 sm:px-3.5"
          >
            Sign out
          </button>
        </div>
      </div>
    </header>
  );
}
