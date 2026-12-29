import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router';
import { App } from './App';
import { startLook } from './lib/look';
import { SessionProvider } from './lib/session';
import { fetchEarly } from './ui/PageStyles';
import { Background } from './ui/Scene';
import { ToastProvider } from './ui/Toasts';
import adminCss from './styles/admin.css?url';
import analyticsCss from './styles/analytics.css?url';
import authCss from './styles/styles.css?url';
import assignmentsCss from './styles/assignments.css?url';
import billingCss from './styles/billing.css?url';
import classesCss from './styles/classes.css?url';
import communityCss from './styles/community.css?url';
import dashboardCss from './styles/dashboard.css?url';
import flashcardsCss from './styles/flashcards.css?url';
import examCss from './styles/exam.css?url';
import guidanceCss from './styles/guidance.css?url';
import settingsCss from './styles/settings.css?url';
import mathCss from './styles/math.css?url';
import notesCss from './styles/notes.css?url';
import plannerCss from './styles/planner.css?url';
import questionsCss from './styles/questions.css?url';
import quizCss from './styles/quiz.css?url';
import shellCss from './styles/shell.css?url';
import studykitCss from './styles/studykit.css?url';
import teacherCss from './styles/teacher.css?url';
import tutorCss from './styles/tutor.css?url';
import './styles/tokens.css';
import './styles/base.css';
import './styles/scene.css';
import './styles/web.css';

// Together these are about 45 kB. Having them ready means no page waits for its styles on a slow connection.
fetchEarly([authCss, shellCss, dashboardCss, quizCss, mathCss, tutorCss, plannerCss, studykitCss, notesCss, flashcardsCss, analyticsCss, classesCss, teacherCss, questionsCss, assignmentsCss, adminCss, examCss, guidanceCss, settingsCss, billingCss, communityCss]);

startLook();

const root = document.getElementById('root');
if (!root) throw new Error('index.html must contain #root');

createRoot(root).render(
  <StrictMode>
    <BrowserRouter>
      <SessionProvider>
        <ToastProvider>
          <a className="skip-link" href="#main">Skip to content</a>
          <Background />
          <App />
        </ToastProvider>
      </SessionProvider>
    </BrowserRouter>
  </StrictMode>,
);
