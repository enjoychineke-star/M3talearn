import { Navigate, Outlet, Route, Routes, useLocation } from 'react-router';
import { useSession } from './lib/session';
import { localStore } from './lib/store';
import { Analytics } from './pages/Analytics';
import { AuthLayout } from './pages/AuthLayout';
import { ChooseClass } from './pages/ChooseClass';
import { Dashboard } from './pages/Dashboard';
import { FlashcardDeck, Flashcards, StudyDeck } from './pages/Flashcards';
import { Forgot } from './pages/Forgot';
import { Login } from './pages/Login';
import { Notes } from './pages/Notes';
import { INTRO_SEEN, Onboarding } from './pages/Onboarding';
import { Planner } from './pages/Planner';
import { QuizPage } from './pages/Quiz';
import { Reset } from './pages/Reset';
import { Settings } from './pages/Settings';
import { SignUp } from './pages/SignUp';
import { StaffSoon } from './pages/StaffSoon';
import { Tutor } from './pages/Tutor';
import { Shell } from './ui/Shell';

/** Pages for people who are signed in. Everyone else is sent to sign in, and brought back afterwards. */
function SignedIn() {
  const { state } = useSession();
  const here = useLocation();
  if (state.status !== 'in') return <Navigate to="/login" replace state={{ from: here.pathname + here.search }} />;
  return <Shell>{state.user.role === 'student' && state.user.level === null ? <ChooseClass /> : <Outlet />}</Shell>;
}

/** Student pages. Teachers and admins have their own. */
function StudentsOnly() {
  const { state } = useSession();
  return state.status === 'in' && state.user.role === 'student' ? <Outlet /> : <StaffSoon />;
}

/** Sign-in pages. Someone already signed in goes straight to the app. */
function SignedOut() {
  const { state } = useSession();
  const from = (useLocation().state as { from?: unknown } | null)?.from;
  if (state.status === 'in') return <Navigate to={typeof from === 'string' && from.startsWith('/') && !from.startsWith('//') ? from : '/dashboard'} replace />;
  return <AuthLayout><Outlet /></AuthLayout>;
}

function Home() {
  const { state } = useSession();
  if (state.status === 'in') return <Navigate to="/dashboard" replace />;
  return <Navigate to={localStore.get(INTRO_SEEN) ? '/login' : '/welcome'} replace />;
}

export function App() {
  const { state, reload } = useSession();
  if (state.status === 'loading') return <main id="main" aria-busy="true"><span className="sr-only">Opening M3taLearn</span></main>;
  if (state.status === 'error') {
    return (
      <main id="main" className="noscript">
        <p role="alert">{state.message}</p>
        <p><button type="button" className="btn btn--secondary btn--sm" onClick={() => void reload()}>Try again</button></p>
      </main>
    );
  }
  return (
    <Routes>
      <Route index element={<Home />} />
      <Route path="welcome" element={<Onboarding />} />
      <Route element={<SignedOut />}>
        <Route path="login" element={<Login />} />
        <Route path="signup" element={<SignUp />} />
        <Route path="forgot" element={<Forgot />} />
      </Route>
      {/* Open to everyone: a reset link must work even if this browser is signed in. */}
      <Route path="reset" element={<AuthLayout><Reset /></AuthLayout>} />
      <Route element={<SignedIn />}>
        <Route path="settings" element={<Settings />} />
        <Route element={<StudentsOnly />}>
          <Route path="dashboard" element={<Dashboard />} />
          <Route path="quiz" element={<QuizPage />} />
          <Route path="analytics" element={<Analytics />} />
          <Route path="tutor" element={<Tutor />} />
          <Route path="plan" element={<Planner />} />
          <Route path="notes" element={<Notes />} />
          <Route path="flashcards" element={<Flashcards />} />
          <Route path="flashcards/:deckId" element={<FlashcardDeck />} />
          <Route path="flashcards/:deckId/study" element={<StudyDeck />} />
        </Route>
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
