# M3taLearn backend

A **modular monolith**: one codebase, one database, one deployable API, plus a worker process built from the same
code. Each business area is a module with a hard boundary, so it can be pulled out into its own service later
without rewriting anything.

```
Browser (the static frontend in ../m3ta-auth)
   │  HTTPS, same origin, httpOnly session cookie
   ▼
┌───────────────────────── API process (src/server.ts) ─────────────────────────┐
│ platform: config · security headers · CSRF · errors · rate limits · migrations │
│                                                                                │
│  auth ──────► notifications        classes ──► auth (names)                    │
│  accounts, sessions, 2FA,          teachers, join codes, ──► quizzes (results) │
│  password reset, directory         class analytics                             │
│                                    quizzes: question bank, adaptive quizzes,   │
│  admin ──► auth, classes, quizzes  the evaluator that owns confidence          │
│  insights ──► quizzes, planner: student dashboard + analytics                  │
│  planner ──► quizzes: weekly study plan       tutor: AI tutor behind an interface│
│  curriculum: JSS1–SS3 topics      authoring ──► quizzes, curriculum: question review│
│  notes ──► flashcards: the student's own notes → cited cards, spaced repetition │
│  schools, plans, revenue, reports, announcements, audit trail                  │
└──────────────────────────────────┬─────────────────────────────────────────────┘
                                   ▼
                            Postgres (one database)
                                   ▲
┌────────────── Worker process (src/worker.ts, same code) ──────────────┐
│ sends e-mail from the job queue (retries with back-off) · clean-up     │
└────────────────────────────────────────────────────────────────────────┘
```

## The rules that make it modular (and a test that enforces them)

`test/boundaries.test.ts` fails the build if any of these is broken:

1. A module imports another module only through that module's `index.ts` (its public interface).
2. Modules never import `app.ts` or open their own database connection.
3. A module reads and writes **only the tables its own migrations create**. `classes` needs student names and quiz
   results, so it asks `auth.userNames()` and `quizzes.performance()`; it never queries `users` or `quiz_attempts`.
4. No foreign keys between modules. Ids from other modules are plain `uuid` columns.

`src/app.ts` is the only file that knows every module. It builds them and hands each one the interfaces it needs.

**Taking a module out later:** give it its own process, replace the in-process interface (`AuthApi`, `QuizzesApi`)
with an HTTP client that has the same type, and move its tables. Nothing else changes. Do that when a module needs
its own scaling or its own team, not before.

## Run it

You need Node 20.11+ and Postgres 16 (`docker compose up -d` starts one).

```bash
cp .env.example .env          # then edit APP_SECRET and DATABASE_URL
npm install
npm run migrate               # also runs automatically when the server starts
npm run user:create -- --role teacher --email ada@school.org --name "Ada Okafor"
npm run dev                   # API on http://localhost:3000, serves ../m3ta-auth at /
npm run dev:worker            # second terminal: sends e-mail, runs clean-up
```

(`.env` is read by your shell or process manager; on Windows PowerShell set the variables with `$env:NAME="value"`,
or use a tool such as `dotenv`. In Docker/hosting, set them as environment variables.)

To use the real backend from the frontend, open `../m3ta-auth/config.js` and set `useMock: false`. The API is
under `/api` on the same origin, which is exactly what the pages' Content-Security-Policy allows.

Production: `npm run build`, then run `npm start` (API) and `npm run worker` (worker). Set `NODE_ENV=production`,
a long random `APP_SECRET`, `ALLOWED_ORIGINS=https://your-domain`, `SMTP_URL`, and `TRUST_PROXY=true` behind a proxy.
The process refuses to start with a missing or weak setting.

```bash
npm test          # 289 tests against a real Postgres (set TEST_DATABASE_URL; it empties that database!)
npm run typecheck # strict TypeScript, no `any`
```

## What exists

| Module | Endpoints |
|---|---|
| auth | `POST /api/auth/register` · `login` · `2fa/verify` · `logout` · `password/forgot` · `password/reset` · `2fa/setup` · `2fa/enable` · `2fa/disable` · `GET /api/me` |
| quizzes | `GET /api/quizzes/topics` · `POST /api/quizzes` · `POST /api/quizzes/:id/answer` |
| classes | `GET/POST /api/teacher/classes` · `GET /api/teacher/classes/:id` · `PUT/DELETE /api/teacher/classes/:id` · `DELETE /api/teacher/classes/:id/students/:studentId` · `POST /api/teacher/classes/:id/code` · `GET /api/classes` · `POST /api/classes/preview` · `POST /api/classes/join` · `DELETE /api/classes/:id` |
| classes (assignments) | `GET /api/teacher/classes/:id/topics` (what can be set) · `GET/POST /api/teacher/classes/:id/assignments` · `GET/PUT/DELETE /api/teacher/assignments/:id` (who has done it, move the due date, remove) · `GET /api/assignments` · `POST /api/assignments/:id/start` (answers like `POST /api/quizzes`). Done is worked out from finished quizzes, never stored |
| admin (admins only) | `GET /api/admin/overview` · `POST schools` · `PUT schools/:id` · `POST teachers` (e-mails a link to choose a password) · `PUT {teachers\|students}/:id/school` · `GET schools` · `teachers` · `students` · `subscriptions` (search, filter, sort and page on the server, 20 per page) · `school-options` · `POST /api/admin/{schools\|teachers\|students}/:id/status` · `GET revenue` · `GET reports/:type?range=` · `GET/POST announcements` · `POST announcements/:id/withdraw` · `GET audit` |
| admin (students and teachers) | `GET /api/announcements`: the banners meant for the signed-in person (everyone, their role, or their school) |
| insights (students) | `GET /api/dashboard/overview?tz=` · `POST /api/dashboard/focus/:id?tz=` · `GET /api/analytics?tz=` |
| curriculum (anyone signed in) | `GET /api/curriculum?subject=&level=`: subjects and topics for JSS 1 to SS 3 |
| planner (students) | `GET /api/planner/current?tz=` · `POST /api/planner/generate?tz=` · `POST /api/planner/sessions/:id` (tick or un-tick) |
| tutor (students) | `POST /api/tutor/messages`: streams the answer as `application/x-ndjson`. Add `mistake: {quizId, position}` to ask "why was my answer wrong?" |
| authoring (teachers and admins) | `POST /api/authoring/generate` (AI writes drafts) · `POST /api/authoring/drafts` (write one yourself) · `GET /api/authoring/drafts?status=&topicId=&page=` · `POST /api/authoring/drafts/:id/review` (approve, with optional edits, or reject) · `POST /api/authoring/drafts/:id/withdraw` · `GET /api/authoring/coverage?subject=&level=` · `GET /api/authoring/bank?topicId=` and `POST /api/authoring/bank/:id` (check or withdraw the questions M3taLearn started with) |
| notes (students) | `GET/POST /api/notes` · `GET/PUT/DELETE /api/notes/:id` |
| flashcards (students) | `GET/POST /api/flashcards/decks` · `GET/PUT/DELETE /api/flashcards/decks/:id` · `POST /api/flashcards/decks/:id/cards` · `PUT/DELETE /api/flashcards/cards/:id` · `POST /api/flashcards/generate` (cards from a note) · `GET /api/flashcards/decks/:id/study?limit=` · `POST /api/flashcards/cards/:id/review` |
| payments (students and teachers) | `GET /api/access` · `GET /api/plan` · `POST /api/payments/checkout` · `POST /api/payments/:reference/confirm` (public) · `POST /api/payments/paystack` (Paystack's signed messages) · `GET /api/admin/payments` · `POST /api/admin/payments/:id/check` |
| community (students and teachers) | `GET /api/community` · `POST agree` · `GET/POST posts` · `GET posts/:id` · `POST posts/:id/{answers\|save\|take}` · `POST answers/:id/accept` · `GET challengeable` · `POST {helpful\|report\|block\|delete}` · `GET blocks` · `DELETE blocks/:key` · `GET /api/admin/community` · `POST /api/admin/community/review` · `POST /api/admin/community/unmute/:id` |
| notifications | no HTTP; sign-up code, welcome, sign-in, password-reset, password-changed, two-factor, invitation, payment and safety e-mails through the job queue |

These match the contracts documented in the frontend (`app.js`, `quiz.js`, `classes-api.js`).

**Not built yet** (the frontend pages for these still need `useMock: true`, or show their error state): social sign-in.

### Dashboard and analytics (insights)

Nothing here is stored except the topics a student ticks off by hand; every number is worked out from the quiz
history in the student's own time zone (the pages send it as `?tz=`; an unknown zone falls back to UTC).

- **Study time** is how long each finished quiz took (1 to 45 minutes) combined with the planner sessions the student ticked
  as done (their planned minutes), counted on the day. For each day the larger of the two is used, so a planned hour that
  included a quiz is not counted twice. Reading and the tutor are not timed.
- **Streak:** consecutive days with a finished quiz. Today may still be empty without breaking it.
- **Confidence and subject scores in the past** (for "since last week", "a month ago", the weekly growth line) are
  rebuilt from the before/after values each quiz recorded. A student with no quizzes sees the starting point
  (confidence 60, subjects 70), the same as the quiz page.
- **Today's focus** comes from the planner when the student has sessions planned today (the topics of those sessions, ticked
  from the plan). With no plan it falls back to three topics: weakest subject first, untried topics before tried ones, chosen from what happened
  *before* today so the list does not reshuffle during the day. A topic is ticked when the student finishes a quiz on
  it or ticks it by hand; whichever happened last wins.
- **Exam practice** is the average of the latest 10 quizzes, hidden until 5 are finished, plus how many of the class's
  topics have been practised. It describes practice done and is never a predicted grade.
- **Class level** decides which topics a student sees: their own year and the earlier years of the same stage
  (`src/platform/levels.ts`).
- 60 requests a minute per student, to keep a script from hammering the history queries.

### Curriculum

Eight subjects (Mathematics, English Language, Physics, Chemistry, Biology, Christian Religious Studies, Literature in
English, Government) across JSS 1 to SS 3, held in `src/modules/curriculum/data.ts` and synced into the database every
time the server starts (added, renamed, or retired; never deleted). Topic ids are stable and readable, such as
`mathematics.ss1.surds`, so other modules can store them.

- **Written from general knowledge of the NERDC and WAEC/NECO syllabuses, not copied from an official document.** A teacher of
  each subject should review it before students rely on it.
- In the national curriculum, Physics, Chemistry, Biology, Literature in English and Government are separate subjects only
  from SS 1. Their JSS 1 to 3 topics are the matching strands of Basic Science and Technology, English Studies and Civic
  Education, and the subject's `note` says so.
- Literature set texts change every year: the SS 3 literature topics point to "the current WAEC/NECO list".
- The quiz bank still has its own four maths topics and is **not** yet linked to this catalogue; topics here have no
  questions until they are written or generated and reviewed.

### Study plan (planner)

A rule-based plan, not a model: easy to explain to a student ("why is this here?") and to change.

- One plan per student per week (Monday to Sunday on their own calendar). Generating again replaces it, but keeps past
  sessions and today's finished ones.
- Sessions are weighted to the weakest subjects; inside a subject, topics blend the subject score with the student's own
  accuracy on that topic once they have answered at least 5 questions. A topic is not planned on two days in a row.
- The student chooses the days, a start time (05:00 to 21:59) and a session length (45, 60 or 90 minutes). Only future
  slots are planned. "Variation" rotates which topics come first.
- Each session has tasks (questions, revision, and a short lesson for untried topics) with minutes that add up.
- 120 requests a minute and 20 plans an hour per student.

### AI tutor (tutor)

The tutor sits behind one interface, `TutorModel` (`src/modules/tutor/types.ts`): give it the recent conversation and
the new message, get back a stream of events. Everything that must not depend on which model answers lives *around* it
in `service.ts`, and is why this module can later move into its own service without changing the frontend.

- **Models.** `TUTOR_PROVIDER=offline` (default) is a built-in tutor that matches questions to written lessons for four
  topics, switches style when the student says they are lost, and costs nothing. It cannot mark practice answers
  (it points to Quizzes). `TUTOR_PROVIDER=anthropic` streams from the Claude API; it needs `ANTHROPIC_API_KEY`. The key is
  only ever sent to `ANTHROPIC_BASE_URL`, never logged, never returned.
- **Cost limits** (only for models that cost money): each question first *reserves* its worst case (estimated input +
  `TUTOR_MAX_OUTPUT_TOKENS`) in Postgres, atomically, then settles to what the API reported. Two daily budgets (UTC day):
  `TUTOR_STUDENT_DAILY_TOKENS` per student and `TUTOR_GLOBAL_DAILY_TOKENS` for everyone, which is your cap on the bill.
  Over budget is `429` with code `quota_exceeded` and nothing is sent to the model. A call that failed before the model
  started is refunded; one that started is charged what was used (or the reservation when unknown).
- **Timeouts.** `TUTOR_FIRST_CHUNK_TIMEOUT_MS` (nothing shown yet) and `TUTOR_TOTAL_TIMEOUT_MS`. They hold even if the
  model ignores its abort signal. Pressing Stop (or closing the tab) aborts the model call.
- **Other guards.** 20 questions a minute and 300 a day per student; one answer at a time per student (a Postgres lease that
  expires on its own after a crash); at most 25 answers at once per instance; a circuit breaker (5 failures in a row opens it
  for 30 s, then one probe) so a down model fails fast with `503 unavailable` instead of making everyone wait.
- **Output is never trusted.** Every event is checked against the same size limits the frontend enforces; answers are cut at
  40 blocks / 24,000 characters; the student's text is sent as a user message and never placed in the system prompt.
- **Memory** is stored on the server per student and conversation id (the id alone gives no access to anyone else's chat).
  The model sees the newest 16 messages (at most 12,000 characters). Conversations are deleted after 30 days.
- Only the final answer is saved: an answer that was stopped or failed leaves no trace, so retrying does not duplicate it.

Limitations: the breaker and the 25-at-once cap are per instance (fine for one or a few instances); the Claude API provider
could not be tested against the real API from the build environment, only against a local fake that speaks the same stream.

### Explaining mistakes (tutor + quizzes)

A student who answers a quiz question wrongly can ask the tutor why. The quiz page links to
`tutor.html?mistake=<quizId>:<position>`; the tutor page sends `mistake: { quizId, position }` with its first message.

- **The browser sends two ids, nothing else.** The server looks the question, the student's answer and the correct answer up
  itself (`QuizzesApi.mistake`) from that student's own answers. A quiz that isn't theirs, a position that isn't in the quiz,
  a question not yet answered, or a *correct* answer is a `404`. A student can't use this to read answers early.
- **Offline tutor:** a fixed walk-through ("Why that answer was wrong": the question, what you chose, the correct answer, the
  working, and how to find the step that went wrong). No cost.
- **Claude provider:** the same facts are added after the student's message inside a `<quiz_mistake>` block, with angle
  brackets replaced so question text cannot close the block or inject instructions. Normal token budget, rate limits and
  timeouts apply.
- Conversation memory works as usual, so "I don't understand" re-explains the same mistake in a different style.

### Question bank (authoring)

Questions come from AI or from a teacher, are checked by code, and wait in a queue. **Nothing reaches a student until a
teacher or admin approves it.** Approving hands the question to the quizzes module (`publishQuestion`, id `q-<draftId>`, so
approving twice cannot add it twice). The page is `/questions` ("Question bank" in the teacher and admin sidebar).

- **Writing.** `POST /api/authoring/generate` asks the writer (behind the `QuestionWriter` interface, like the tutor's model)
  for 1 to 8 questions on one curriculum topic. With no provider configured it answers `503` and teachers can still write
  questions by hand. Uses `TUTOR_PROVIDER=anthropic` and `ANTHROPIC_API_KEY`. 10 generations an hour per person.
- **What code checks before a draft is even queued.** Exactly four different answers, the correct one first, no "all/none of
  the above", sizes within limits. If a question carries a number check (`numeric: { expression, decimalPlaces }`) the
  server recomputes the answer with its own small arithmetic parser (`+ - * / ^`, `sqrt`, brackets; no `eval`) and compares
  it with the marked answer. A mismatch is stored as `rejected` / `failed` and can never be approved; a teacher's own draft
  with a wrong marked number is refused immediately with the reason.
- **What code cannot check.** Anything that isn't plain arithmetic (algebra, English, science, civic ideas) is labelled
  *Not checked by computer*: a person must verify the working. The review card shows this next to every question.
- **Reviewing.** Approve (optionally with edits, which are validated and number-checked again), reject (a reason is required
  in the UI), or later withdraw an approved question (it stays on record; students stop getting it). Reviewers can't
  approve something already decided (`409`).
- **Quizzable topics.** A topic appears in the student's quiz list only once it has at least 5 active questions
  (`QUIZ_LENGTH`). The coverage endpoint and page show, per topic, approved count, waiting count and whether a quiz is ready.
  Withdrawing can therefore close a topic's quiz.
- **Cost limits.** Its own budget table (`authoring_usage`), separate from the tutor's: `AUTHORING_USER_DAILY_TOKENS`
  (100000), `AUTHORING_GLOBAL_DAILY_TOKENS` (500000; the cap on this feature's bill), `AUTHORING_MAX_OUTPUT_TOKENS` (3000).
  Same reserve-then-settle accounting, a circuit breaker, and the request stops if the browser disconnects.
- **Untrusted output.** Everything the writer returns is parsed and validated; questions that fail are dropped and counted
  (`rejected` in the response), and repeats of an existing question (same wording on the same topic) are skipped.

Limitations: the AI writer was tested against a local fake that speaks the Claude API, not the real one; the number check
only covers arithmetic; the curriculum topics and any AI-written questions need a teacher's eye before exams are built on them.

### Notes and flashcards (notes, flashcards)

Flashcards work the way a notebook assistant such as Google's NotebookLM does: the student adds their own notes as the
*source*, and cards are made **only from that source**, each one pointing at the line it came from.

- **Notes** (`notes` module). Plain-text notes: 200 per student, 20,000 characters each, saved with a title. Text is stored
  and shown as text only. Other modules read a note through `NotesApi`, which only ever returns the student's own.
- **Grounding, checked by code** (`flashcards/grounding.ts`). Every generated card must carry a `quote`. The server looks
  for that quote in the note (ignoring case, spacing, curly quotes and dashes; at least 20 characters) and checks that the
  answer is made of words the note uses (at least 40% of its longer words). A card that fails either check is thrown away
  and counted in `dropped`, so a model that invents a fact cannot put it in front of a student as if it came from their note.
  The student sees the quote under every card ("From your note: ...").
- **Two writers behind one interface** (`flashcards/writer.ts`). With an AI provider configured, the Claude writer is told to
  use only the note and treat it as material, never instructions (the note is wrapped in tags it cannot close, and any `<`
  or `>` in it is replaced). With no key, the **basic writer** builds "What is X?" cards from definitions and
  fill-in-the-blank cards from other sentences, using the note's own words. It is free, instant and cannot make anything up,
  and the page says plainly which mode made the cards.
- **Customising.** `count` (3 to 20) and a short `focus` ("oxygen", "the formulas") steer which sentences are used first.
  Generating again into the same deck adds only questions it does not already have (`duplicates`). No deck is created when
  nothing survives the check, and the note and deck limits are checked before any money is spent.
- **Studying.** Spaced repetition in the SM-2 style (`flashcards/srs.ts`): Again (back in 10 minutes), Hard, Good (1 day,
  3 days, then growing by the card's ease) and Easy. The queue is due cards first (oldest first), then at most 10 new
  cards per sitting. The server decides every schedule; answering a card that is not due is refused (`409`), so a double
  tap counts once. Keyboard: Space flips, 1 to 4 rates.
- **By hand.** Students can also write, edit and delete their own cards (50 decks, 500 cards per deck, one question once per
  deck). A deck outlives its note: delete the note and the deck stays, shown as "its note was deleted".
- **Cost limits.** Own budget table (`flashcards_usage`) on the shared rails in `platform/ai/guarded.ts` (circuit breaker,
  reserve-then-settle token budget, deadline, cancel when the browser leaves): `FLASHCARDS_USER_DAILY_TOKENS` (60000),
  `FLASHCARDS_GLOBAL_DAILY_TOKENS` (1000000), `FLASHCARDS_MAX_OUTPUT_TOKENS` (3000). 10 generations an hour per student.
  The basic writer costs nothing and is not metered.

Limitations: text notes only (PDFs and photos need file upload, which is not built); the Claude writer was tested against a
local fake that speaks the API, not the real one; the basic writer needs notes with full sentences (definitions work best);
cards are not yet linked to XP or the study plan.

### Where AI is allowed to go next

All AI runs through this backend (the browser never holds a key and its pages may only call their own origin). New AI
features should reuse the tutor's rails: a model interface, a token budget, deadlines, validation of whatever the model
returns, and a usage log with no student content.

| Feature | Approach |
|---|---|
| Explaining mistakes | **Built** (see above). Reuses the tutor with the question, the student's answer and the correct one. |
| Quiz generation | **Built** (see "Question bank"). A teacher approves each question before any student sees it; numeric answers are checked by code. |
| Flashcards | **Built** (see "Notes and flashcards"). Made only from the student's own notes; every card quotes its source and the quote is checked by code. |
| Essay marking | Not built. Rubric-based feedback and an indicative band, with teacher override. Needs essay storage and a rubric per task. |
| Summarising PDFs, handwritten maths | Not built. Need file upload (object storage, size and page caps, scanning). Handwriting: show what was read and let the student confirm before solving. |
| Voice conversations | Students can already ask by voice and have answers read aloud, using the browser's own speech features: no audio reaches this server. A live spoken conversation is not built: it needs a paid speech service, and consent for children's audio. |
| Weak topics, revision plans | Already computed by rules from real history (insights, planner). No LLM needed. |
| Exam score prediction | Not an LLM job. Needs real exam outcomes to fit a model; until then it stays a labelled guide. |

Before sending students' content to an outside AI provider, get consent (NDPR) and send no names or e-mails.

### Schools, plans and money (admin)

Admins add schools, invite teachers and move people between schools on the admin dashboard. Plans are
sold on the website through Paystack (see Payments below). Plans agreed directly are entered from the command line, which can also set up schools:

```bash
npm run school -- create --name "Greenfield College" --city Lagos --country Nigeria --plan school --status active --seats 200
npm run school -- add --school "Greenfield College" --email ada@school.org               # a teacher or student joins it
npm run school -- add --school "Greenfield College" --email amara@school.org --grade "Grade 10"
npm run school -- subscribe --school "Greenfield College" --plan school --seats 200 --amount 80000   # cents per month
npm run school -- subscribe --student-email amara@school.org --plan pro --amount 800
npm run school -- cancel --subscription <id>
```

- **Revenue is worked out from those subscription records**, not from payments. Each month shows what was running at
  month-end (trials and past-due are not counted); the current month equals MRR; churn is the share running 30 days
  ago that has ended. The payments module writes the ones bought online (`source = 'online'`).
- `BILLING_CURRENCY` (default `NGN`) is the label next to amounts; amounts are stored in the smallest unit.
- **Suspending a teacher or student** ends their sessions immediately and blocks sign-in. **Suspending a school** only
  marks the school (and shows in lists and reports); it does not sign its members out. That belongs with billing.
- Sorting by something another module owns (school, classes, students, average, subscriber) loads at most 5,000 matching
  rows and sorts them in memory; name, status and last-active sort in SQL. Fine for a long while; the fix when it
  stops being fine is a small read-model table kept up to date from events.
- The audit entry is written right after the change (inside the same transaction for schools and announcements).
  If a person change succeeds and the entry fails, the request errors and retrying is safe.

### Payments

- An order is paid only when Paystack answers, server to server, that this reference succeeded for the exact amount in naira. The
  webhook, the return page and the background check all lead to that one question (`PaymentsService.settle`).
- What was bought is a row in `access_periods`, one per order, so confirming twice cannot buy twice. Access is worked out from
  those rows; nothing has to run on time for a plan to start or end.
- Added school places end with the school's plan and cost only the days left.
- A payment with the wrong amount is never honoured: it goes to `review` and an admin sees "Check this".

### Community safety

- `safety.ts` decides what may be written, before anything is saved: refuse, hold for an admin, or publish.
- People's ids never leave the server except to admins. Blocking and reporting point at a post or an answer.
- Held text, "unsafe" reports, and three reports by different people keep something off the page until an admin decides.

## Security decisions

- **Sessions:** random 256-bit token in an `httpOnly`, `SameSite=Lax`, `Secure` (in production) cookie. Only its SHA-256 is stored. Logout, password reset and suspension end sessions on the server immediately.
- **Passwords:** scrypt (N=32768) with per-password salt; min 10 characters; unknown e-mails take as long as wrong passwords; same message for both.
- **Brute force:** 40 sign-in attempts per address per 10 minutes, 5 failures per account per 15 minutes, 5 wrong codes per 2FA challenge, 5 wrong class codes per account per minute (20 per address per 10 minutes). All counters live in Postgres, so they hold across several API instances.
- **Two-factor:** TOTP secrets are encrypted at rest (AES-256-GCM); a code works once; 8 single-use backup codes; trusted-device cookie for 30 days.
- **CSRF:** `SameSite=Lax`, JSON-only bodies, and every state-changing request must come from an origin in `ALLOWED_ORIGINS`.
- **Roles:** every route is guarded. Wrong role is 403. A teacher asking for another teacher's class, or a student asking for another student's quiz, gets 404, the same as a missing one.
- **Quiz integrity:** answers are never sent with questions; confidence and subject averages are written only by the evaluator; answers are serialised per quiz so a double-click cannot count twice; the browser's reported thinking time can only lower, never raise, the server's own measurement.
- **Privacy:** teachers see quiz scores, weak topics and last-quiz dates, and only for the class's own subject (a class on "All subjects" sees all of them). A class's subject cannot be changed, because students agreed to share that one. Class numbers are withheld until 3 students have joined. No e-mails are returned to teachers.
- **E-mail:** queued in the same transaction as the change (no lost or phantom mails), plain text only, one-time links wiped from the job row once sent.
- **Admins:** the dashboard is admin-only on every route, cannot suspend other admins, and logs every change and export. **Two-factor is available but not yet required for admin accounts; make it mandatory before launch.**
- **Known gaps to close before launch:** e-mail verification at sign-up, account-deletion/export (GDPR/NDPR), an audit log, and a Content-Security-Policy *header* (the pages already carry a CSP meta tag).

## Adding a module

1. `src/modules/<name>/` with `migrations/001_<name>.sql`, `service.ts`, `index.ts` (the public interface and `registerRoutes`).
2. Wire it in `src/app.ts`. Pass it only the interfaces it needs.
3. `npm test` — the boundary test tells you if you reached into someone else's module.
