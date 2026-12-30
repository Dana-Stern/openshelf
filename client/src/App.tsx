import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import GuestRoute from './components/GuestRoute';
import ProtectedRoute from './components/ProtectedRoute';
import { AuthProvider } from './context/AuthContext';
import FriendLibraryPage from './pages/FriendLibraryPage';
import FriendsPage from './pages/FriendsPage';
import LoansPage from './pages/LoansPage';
import LoginPage from './pages/LoginPage';
import MyLibraryPage from './pages/MyLibraryPage';
import RegisterPage from './pages/RegisterPage';

export default function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <Routes>
          <Route element={<GuestRoute />}>
            <Route path="/login" element={<LoginPage />} />
            <Route path="/register" element={<RegisterPage />} />
          </Route>

          <Route element={<ProtectedRoute />}>
            <Route path="/" element={<MyLibraryPage />} />
            <Route path="/library" element={<MyLibraryPage />} />
            <Route path="/friends" element={<FriendsPage />} />
            <Route
              path="/friends/:friendId/library"
              element={<FriendLibraryPage />}
            />
            <Route path="/loans" element={<LoansPage />} />
          </Route>

          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </AuthProvider>
    </BrowserRouter>
  );
}
