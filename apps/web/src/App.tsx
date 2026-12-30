import { useState } from 'react';
import { Navigate, useNavigate, Outlet, Route, Routes, useLocation } from 'react-router';
import { useSession, useUser } from './lib/session';
import { localStore, tabStore } from './lib/store';
import type { Role } from './lib/types';
import { Admin } from './pages/Admin';
import { Analytics } from './pages/Analytics';
import { AuthLayout } from './pages/AuthLayout';
import { Billing } from './pages/Billing';
import { Classes } from './pages/Classes';
import { BrowseDeck } from './pages/BrowseDeck';
import { ChooseClass } from './pages/ChooseClass';
import { Community } from './pages/Community';
import { CommunityPost } from './pages/CommunityPost';
import { Dashboard } from './pages/Dashboard';
import { FlashcardDeck, Flashcards, StudyDeck } from './pages/Flashcards';
import { Exam } from './pages/Exam';
import { ExamYear } from './pages/ExamYear';
import { Forgot } from './pages/Forgot';
import { Guidance } from './pages/Guidance';
import { Login } from './pages/Login';
import { Notes } from './pages/Notes';
import { INTRO_SEEN, Onboarding } from './pages/Onboarding';
import { Paid } from './pages/Paid';
import { Planner } from './pages/Planner';
import { QuestionBank } from './pages/QuestionBank';
import { QuizPage } from './pages/Quiz';
import { Reset } from './pages/Reset';
import { Settings } from './pages/Settings';
import { SignUp } from './pages/SignUp';
import { Teacher } from './pages/Teacher';
import { Tutor } from './pages/Tutor';
import { VerifyEmail } from './pages/VerifyEmail';
import { Shell } from './ui/Shell';

const VERIFY_LATER = 'm3ta.verify.later';

/** Pages for people who are signed in. Everyone else is sent to sign in, and brought back afterwards. */
function SignedIn() {
  const { state } = useSession();
  const here = useLocation();
  const go = useNavigate();
  const [later, setLater] = useState(() => tabStore.get(VERIFY_LATER) !== null);
  if (state.status !== 'in') return <Navigate to="/login" replace state={{ from: here.pathname + here.search }} />;
  const { user } = state;
  if (user.emailVerified === false && (user.emailRequired || !later || here.pathname === '/verify')) {
    const skip = () => {
      tabStore.set(VERIFY_LATER, '1');
      setLater(true);
      if (here.pathname === '/verify') void go('/settings');
    };
    return <AuthLayout><VerifyEmail onSkip={user.emailRequired ? null : skip} /></AuthLayout>;
  }
  if (user.role === 'student' && user.level === null) return <AuthLayout><ChooseClass /></AuthLayout>;
  return <Shell><Outlet /></Shell>;
}

/** Pages for some roles. Anyone else goes to their own first page; the server refuses them too. */
function Only({ roles }: { roles: readonly Role[] }) {
  return roles.includes(useUser().role) ? <Outlet /> : <Navigate to="/dashboard" replace />;
}

function FirstPage() {
  const { role } = useUser();
  if (role === 'student') return <Dashboard />;
  return role === 'teacher' ? <Teacher /> : <Admin />;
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
      <Route path="paid/:reference" element={<AuthLayout><Paid /></AuthLayout>} />
      <Route element={<SignedIn />}>
        <Route path="settings" element={<Settings />} />
        <Route path="dashboard" element={<FirstPage />} />
        <Route element={<Only roles={['teacher', 'admin']} />}>
          <Route path="questions" element={<QuestionBank />} />
        </Route>
        <Route element={<Only roles={['student', 'teacher']} />}>
          <Route path="billing" element={<Billing />} />
          <Route path="community" element={<Community />} />
          <Route path="community/:id" element={<CommunityPost />} />
        </Route>
        <Route element={<Only roles={['student']} />}>
          <Route path="classes" element={<Classes />} />
          <Route path="quiz" element={<QuizPage />} />
          <Route path="flashcards/:deckId/browse" element={<BrowseDeck />} />
          <Route path="path" element={<Guidance />} />
          <Route path="path/finder" element={<Exam key="path" mode="path" />} />
          <Route path="exam-year" element={<ExamYear />} />
          <Route path="waec" element={<Exam key="waec" mode="waec" />} />
          <Route path="jamb" element={<Exam key="jamb" mode="jamb" />} />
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
