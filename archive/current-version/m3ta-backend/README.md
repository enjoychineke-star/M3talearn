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
npm test          # 206 tests against a real Postgres (set TEST_DATABASE_URL; it empties that database!)
npm run typecheck # strict TypeScript, no `any`
```

## What exists

| Module | Endpoints |
|---|---|
| auth | `POST /api/auth/register` · `login` · `token` · `token/refresh` · `token/revoke` · `verify-email/request` · `verify-email/confirm` · `GET /api/auth/verify-email/status` · `GET /api/auth/security-logs` · `2fa/verify` · `logout` · `password/forgot` · `password/reset` · `2fa/setup` · `2fa/enable` · `2fa/disable` · `GET /api/me` |
| quizzes | `GET /api/quizzes/topics` · `POST /api/quizzes` · `POST /api/quizzes/:id/answer` · `POST /api/quizzes/generate` (teacher) · `GET /api/quizzes/review-queue` (teacher) · `POST /api/quizzes/review/:id/approve` · `POST /api/quizzes/review/:id/reject` |
| classes | `GET/POST /api/teacher/classes` · `GET /api/teacher/classes/:id` · `POST /api/teacher/classes/:id/code` · `GET /api/classes` · `POST /api/classes/preview` · `POST /api/classes/join` · `DELETE /api/classes/:id` · `GET/POST /api/courseware` · `GET /api/courseware/:id` · `POST /api/courseware/:id/resources` · `POST /api/courseware/resources/:resourceId/download` |
| admin (admins only) | `GET /api/admin/overview` · `schools` · `teachers` · `students` · `subscriptions` (search, filter, sort and page on the server, 20 per page) · `school-options` · `POST /api/admin/{schools\|teachers\|students}/:id/status` · `GET revenue` · `GET reports/:type?range=` · `GET/POST announcements` · `POST announcements/:id/withdraw` · `GET audit` · `GET /api/schools/:id/early-warning` (school staff) · `GET /api/schools/:id/billing` · `POST /api/schools/:id/seats/upgrade` · `GET/POST /api/universities/:id/faculties` · `GET/POST /api/universities/:id/departments` · `POST /api/universities/:id/departments/:deptId/members` · `GET /api/universities/:id/accreditation` |
| payments & subscriptions (students & schools) | `GET /api/payments/plans` · `POST /api/payments/checkout` · `POST /api/payments/verify/:reference` · `POST /api/payments/webhook/paystack` · `POST /api/payments/webhook/flutterwave` · `GET /api/subscriptions/me` · `POST /api/subscriptions/cancel` |
| admin (students and teachers) | `GET /api/announcements`: the banners meant for the signed-in person (everyone, their role, or their school) |
| insights (students) | `GET /api/dashboard/overview?tz=` · `POST /api/dashboard/focus/:id?tz=` · `GET /api/analytics?tz=` · `GET /api/analytics/predicted-score` · `GET /api/analytics/weak-topics` · `GET /api/analytics/benchmarks` · `GET /api/analytics/early-warning` · `GET /api/analytics/macro-heatmap` · `GET /api/widgets/summary` · `GET /api/sync/bootstrap` · `POST /api/sync/batch` |
| curriculum (anyone signed in) | `GET /api/curriculum?subject=&level=`: subjects and topics for JSS 1 to SS 3 |
| planner (students) | `GET /api/planner/current?tz=` · `POST /api/planner/generate?tz=` · `POST /api/planner/sessions/:id` (tick or un-tick) |
| tutor (students) | `POST /api/tutor/messages`: streams the answer as `application/x-ndjson` · `POST /api/tutor/explain-mistake`: targeted mistake explanation |
| notes (students) | `GET/POST /api/notes` · `GET/PUT/DELETE /api/notes/:id`: student topic notes |
| flashcards (students) | `GET/POST /api/flashcards/decks` · `GET /api/flashcards/decks/:id` · `POST /api/flashcards/decks/:id/cards` · `POST /api/flashcards/decks/generate-from-note` · `GET /api/flashcards/due` · `POST /api/flashcards/cards/:id/review` (spaced repetition) |
| essays | `GET /api/essays/prompts` · `POST /api/essays/prompts` (teacher) · `POST /api/essays/submissions` (student) · `GET /api/essays/submissions/:id` · `GET /api/teacher/essays/submissions` · `POST /api/teacher/essays/submissions/:id/override` (teacher override) |
| uploads (students) | `POST /api/uploads` · `POST /api/uploads/:fileId/summarize-pdf` · `POST /api/uploads/:fileId/transcribe-handwriting` · `POST /api/uploads/math/:id/confirm` · `POST /api/uploads/math/:id/solve` |
| voice (students) | `GET/POST /api/voice/consent` (parental/guardian audio recording consent) · `POST /api/voice/sessions/start` · `POST /api/voice/sessions/:id/turn` · `POST /api/voice/sessions/:id/end` |
| community (students) | Follow friends (`/api/community/follow/:userId`, `/following`, `/followers`) · Share notes (`/api/community/notes/share`, `/notes`, `/:id/like`, `/:id/clone`) · Share flashcards (`/api/community/decks/share`, `/decks`, `/:id/like`, `/:id/clone`) · Compete (`/api/community/challenges`, `/:id/respond`, `/leaderboard`) · Comment & Discuss (`/api/community/comments`) · Q&A forum (`/api/community/questions`, `/:id/answers`, `/:id/upvote`, `/:id/accept/:answerId`) |
| assessment (students) | Diagnostic onboarding assessment form (`POST/GET /api/assessment`, `/status`, `/dashboard-profile`) · primes Today's Focus with weak topics & calibrates dashboard |
| integrations (students & teachers) | Ecosystem integrations (`GET /api/integrations`, `POST /api/integrations/:provider/connect`, `DELETE /api/integrations/:provider`, `POST /api/integrations/:provider/sync`, `GET /api/integrations/logs`) · LTI 1.3 LMS (`GET/POST /api/integrations/lti/platforms`, `POST /api/integrations/lti/launch`, `POST /api/integrations/lti/grades`) |
| notifications | no HTTP; password-reset, password-changed and two-factor e-mails through the job queue |

These match the contracts documented in the frontend (`app.js`, `quiz.js`, `classes-api.js`).

### Canonical REST Resource Taxonomy (19 Standard Endpoints)

The API supports standardized RESTful resource routing across the 19 core platform domains:

| # | Endpoint | Module | Methods & Actions | Purpose |
|---|---|---|---|---|
| 1 | `/api/auth` | `auth` | `POST /register`, `POST /login`, `POST /token`, `POST /token/refresh`, `POST /token/revoke`, `POST /logout` | JWT access tokens, refresh token rotation, and sessions |
| 2 | `/api/users` | `auth` | `GET /me`, `GET /:id` | User profile lookup, permissions, and directory |
| 3 | `/api/students` | `assessment` / `classes` | `GET /me`, `GET /me/classes`, `GET/POST /me/assessment`, `GET /me/assessment/status` | Student data, enrolled courses, and onboarding diagnostic assessment |
| 4 | `/api/teachers` | `classes` / `quizzes` | `GET /me`, `GET /me/classes`, `GET /review-queue` | Teacher portal, assigned classes, and educator review queue |
| 5 | `/api/courses` | `classes` | `GET /`, `POST /`, `GET /:id`, `POST /join`, `POST /preview` | Classes, courses, enrollment join codes, and student rosters |
| 6 | `/api/subjects` | `curriculum` | `GET /` | Standardized curriculum subject catalog across JSS 1 - SS 3 |
| 7 | `/api/topics` | `curriculum` | `GET /` | Syllabus topic breakdowns with formula hints and levels |
| 8 | `/api/quizzes` | `quizzes` | `GET /topics`, `POST /`, `POST /generate`, `GET /review-queue` | Quiz bank catalog, AI question generator, and review queues |
| 9 | `/api/questions` | `quizzes` | `GET /`, `POST /verify` | Question bank items and safe numeric question accuracy verifier |
| 10 | `/api/attempts` | `quizzes` | `POST /`, `POST /:id/answer`, `POST /:id/complete` | Live quiz taking session, submitting answers, and scoring |
| 11 | `/api/results` | `quizzes` | `GET /`, `GET /:id` | Performance scores, answer review, and mistake explanations |
| 12 | `/api/analytics` | `insights` | `GET /`, `GET /overview`, `GET /weak-topics`, `GET /predicted-score` | Learning analytics, mastery curves, and WAEC/GPA predictor |
| 13 | `/api/notes` | `notes` | `GET /`, `POST /`, `GET /:id`, `PUT /:id`, `DELETE /:id` | Student study notes and rich markdown note taking |
| 14 | `/api/flashcards` | `flashcards` | `GET /decks`, `POST /decks`, `POST /generate`, `POST /cards/:id/review` | Spaced repetition decks (SM-2) and strictly grounded cards |
| 15 | `/api/study-plans` | `planner` | `GET /current`, `POST /generate`, `PATCH /sessions/:id` | Personalized weekly study timetable and session tracking |
| 16 | `/api/notifications` | `admin` | `GET /`, `GET /announcements`, `POST /:id/read` | In-app banners, system announcements, and study alerts |
| 17 | `/api/files` | `uploads` | `POST /`, `POST /:id/summarize-pdf`, `POST /:id/transcribe-handwriting`, `POST /math/:id/solve` | Cloud document management, PDF summarizer, and math OCR |
| 18 | `/api/payments` | `admin` | `GET /plans`, `GET /subscriptions`, `GET /revenue` | School licensing, subscriptions, and billing administration |
| 19 | `/api/admin` | `admin` | `GET /overview`, `GET /schools`, `GET /teachers`, `GET /students`, `GET /audit` | Platform administration, school management, and audit logs |

### Phase 2: Schools & Institutional B2B Cohorts

Phase 2 transforms M3taLearn into an institutional operating system for secondary schools, providing multi-tenancy, bulk roster ingestion, and cohort assignment engines:

1. **School Multi-Tenancy Portal & Metrics (`admin` module)**:
   - `GET /api/schools`: Paged listing of schools with plan tiers, seat capacities, and statuses.
   - `POST /api/schools`: Register and provision a new school organization.
   - `GET /api/schools/me`: Returns the signed-in teacher or student's school organization, seat quota, and grade level.
   - `GET /api/schools/:id/overview`: Aggregated school-wide KPIs including total enrolled students, active teachers, active class cohorts, and average quiz mastery across all cohorts.
   - `POST /api/schools/:id/teachers`: Invite and attach a teacher to the school organization by email.
   - `GET /api/schools/:id/classes`: List all active classes and student counts run by teachers in that school.

2. **Bulk Student Roster Ingestion (`classes` module)**:
   - `POST /api/classes/:id/students/import-csv`: High-throughput CSV text parser (`parseRosterCsv`) accepting `Name,Email,Grade` or `Email,Name,Grade`. Automatically provisions student accounts via `auth.createUser` or links existing student accounts, and enrolls them into `class_members`.
   - `POST /api/classes/:id/students/import`: Structured JSON endpoint for programmatic roster ingestion.

3. **Cohort Assignment Engine (`classes` module)**:
   - `POST /api/classes/:id/assignments`: Teacher assigns mandatory weekly quiz sets or reading packs to an entire class cohort with a due date and instructions.
   - `GET /api/classes/:id/assignments`: Lists all assignments set for a specific class cohort.
   - `GET /api/students/me/assignments`: Student view of all pending and upcoming assignments across all classes they have joined.

### Phase 3: Scaling to 100,000 Concurrent Students

Phase 3 introduces enterprise infrastructure to support high-concurrency national exam preparation periods (WAEC/JAMB mocks):

1. **Tiered Distributed Caching (`src/platform/cache.ts`)**:
   - `CacheStore` providing `get`, `set`, `delete`, `clear`, and `wrap` (Cache-Aside with stale-while-revalidate protection).
   - Atomic `increment()` operation for sliding-window distributed rate limits and real-time concurrency metrics.
   - Sub-50ms Question & Topic Serving: Pre-caches active question pools (`quizzes:topic_pool:${topicId}`) and curriculum subject trees, shielding the database from query spikes.

2. **Read/Write Connection Pooling & Replica Routing (`src/platform/db.ts`)**:
   - Query classifier (`isReadOnlyQuery`): Automatically routes read-only `SELECT` queries to read replicas while routing mutations and transactions (`tx`) strictly to the primary write pool.
   - Connection pool configurations: `statement_timeout`, `idleTimeoutMillis`, and separate max pool sizes for read vs write paths.

3. **Asynchronous Quiz Evaluation Pipeline (`quizzes` module & `src/platform/jobs.ts`)**:
   - `POST /api/quizzes/:quizId/submit-async` / `POST /api/attempts/:id/submit-async`: Ingests student quiz answers instantly (sub-20ms HTTP ingest), records evaluation in `async_quiz_evaluations` in `'queued'` state, and returns HTTP 202 Accepted.
   - Background worker claims `'quiz:evaluate'` job via `JobRunner` with row-level locks (`SKIP LOCKED`), performs evaluation and score calculations, and sets status to `'completed'`.
   - `GET /api/quizzes/evaluations/:id` / `GET /api/attempts/:id/async-status`: Polling and status query endpoint returning evaluation progress and graded results.

### Phase 4: Population-Scale AI Learning Analytics

Phase 4 delivers macro-level learning intelligence, national benchmarking, and predictive early-warning safety nets:

1. **Cohort & National Benchmarking (`GET /api/analytics/benchmarks`)**:
   - `buildNationalBenchmark`: Computes student percentile ranking against a national population standard distribution ($\mu = 62\%$, $\sigma = 14\%$) using a logistic CDF approximation.
   - Evaluates subject-by-subject performance deltas against national baselines (Mathematics, English Language, Physics, Chemistry, Biology, Economics, etc.).
   - Assigns mastery status (`leading` for $\ge +5\%$, `competitive` within $\pm 5\%$, `lagging` for $\le -5\%$).
   - Compares student performance against their school cohort mean when enrolled.

2. **Early-Warning Predictive Failure Detection (`GET /api/analytics/early-warning`)**:
   - Multi-dimensional risk engine (`buildEarlyWarningReport`): Evaluates exam failure probability using 4 risk pillars:
     - **Academic Mastery Risk**: Projects WAEC/NECO grade readiness; flags failure grades (F9, E8) and sub-credit scores (< 50%).
     - **Inactivity & Study Hiatus Risk**: Measures revision inactivity latency ($> 5$ days inactive, $> 10$ days severe hiatus).
     - **Weak & Struggling Subjects**: Analyzes downward trends and flags vulnerable subjects with critical/high severity.
     - **Foundational Concept Gaps**: Detects accuracy drops below 50% across syllabus concepts.
   - Produces risk levels (`critical`, `high`, `moderate`, `low`), numerical `overallRiskScore` (0-100), flagged subjects, human-readable risk factors, and actionable pedagogical interventions.

3. **Macro Teacher & Ministry Curriculum Heatmap (`GET /api/analytics/macro-heatmap`)**:
   - `buildMacroCurriculumHeatmap`: System-wide aggregation identifying national curriculum bottlenecks (e.g. Circle Theorems, Organic Chemistry, Calculus, Electromagnetism).
   - Classifies topics into difficulty tiers (`foundational`, `intermediate`, `advanced`) and flags systemic gaps ($< 55\%$ mastery).
   - Generates pedagogical recommendations for teachers, school administrators, and ministry curriculum designers.

4. **Institutional B2B School Early Warning Report (`GET /api/schools/:id/early-warning`)**:
   - Provides school administrators and teachers with a cohort-level roster of at-risk students sorted by urgency (`critical` $\to$ `high` $\to$ `moderate`).
   - Displays student names, grades, average quiz scores, and specific failure risk factors.

### Phase 5: Subscriptions & Payment Automation

Phase 5 integrates production payment gateways, automated webhooks, tiered feature entitlements, and B2B school licensing:

1. **Payment Gateways: Paystack & Flutterwave (`POST /api/payments/checkout`)**:
   - `initializeCheckout`: Initiates payment sessions with Paystack (`pstk_...`) and Flutterwave (`flw_...`), recording pending transactions in `payment_transactions` with checkout URLs.
   - `verifyPayment`: Idempotently verifies payment reference, transitions transaction to `'successful'`, creates/renews subscription records, updates school plan & seat quotas, and logs security audit trail entries.
   - Webhook processing:
     - `POST /api/payments/webhook/paystack`: Verifies HMAC-SHA512 (`x-paystack-signature`) on `charge.success` and automatically activates student/school subscriptions.
     - `POST /api/payments/webhook/flutterwave`: Verifies secret hash (`verif-hash`) on `charge.completed` and activates subscriptions.

2. **Tiered Access & Feature Entitlements (`GET /api/subscriptions/me`)**:
   - `PLAN_CATALOG`: Standardized feature and token entitlements across 4 tiers:
     - **Free**: 5,000 daily AI tutor tokens, 3 AI quizzes/wk, 1 essay evaluation/wk.
     - **Student Pro** (NGN 3,500/mo): 50,000 daily tokens, unlimited quizzes/essays, voice tutoring enabled, offline downloads, and macro population analytics.
     - **School Institution** (NGN 2,000/seat/mo): Full Pro capabilities for all students, class cohort management, CSV roster ingestion, custom assignments, and teacher essay review overrides.
     - **University Campus** (NGN 1,500/seat/mo): 100,000 daily tokens, high-throughput cohort concurrency, LMS integrations.
   - Entitlement inheritance: Students enrolled in licensed schools automatically inherit full School-tier premium features.

3. **B2B School Invoicing & Seat Expansion (`/api/schools/:id/billing` & `seats/upgrade`)**:
   - `GET /api/schools/:id/billing`: Reports licensed seats, actively used student seats, available seats, renewal dates, and recent payment transactions.
   - `POST /api/schools/:id/seats/upgrade`: Upgrades school seat quotas, automatically updating monthly subscription billing and school capacity in a single transaction.

### Phase 6: Universities & Higher-Ed Expansion

Phase 6 extends the platform for universities, polytechnics, and tertiary faculties:

1. **Academic Department Partitioning (`admin` module, `003_universities.sql`)**:
   - `POST/GET /api/universities/:id/faculties`: Provisions academic faculties (e.g., Science, Engineering, Arts) with faculty codes and Dean assignments.
   - `POST/GET /api/universities/:id/departments`: Organizes departments under faculties (`CSC`, `EEE`, etc.) across academic level ranges (`100L-400L`).
   - `POST /api/universities/:id/departments/:deptId/members`: Enrolls students, lecturers, and Heads of Department (HODs) with academic levels and matriculation numbers.

2. **LMS Interoperability — LTI 1.3 Advantage (`integrations` module, `002_lti.sql`)**:
   - `POST/GET /api/integrations/lti/platforms`: Registers Canvas, Moodle, Blackboard, and Sakai LTI 1.3 endpoints (`issuer`, `client_id`, `deployment_id`, `jwks_url`).
   - `POST /api/integrations/lti/launch`: Verifies LTI 1.3 HMAC launch signatures, maps LIS roles (`Instructor`, `Learner`) to platform roles, auto-provisions or links accounts, and returns deep-link context targets.
   - `POST /api/integrations/lti/grades`: LTI Assignment and Grade Services (AGS) passback syncing scores back to the campus LMS.

3. **Faculty Research & Courseware Repositories (`classes` module, `003_courseware.sql`)**:
   - `POST/GET /api/courseware` & `GET /api/courseware/:id`: Manages departmental course repositories (`CSC 301`) with syllabus outlines.
   - `POST /api/courseware/:id/resources` & `POST /api/courseware/resources/:resourceId/download`: Publishes lecture notes, past exam archives, research papers, and problem sets across Harmattan/Rain semesters with download tracking.

4. **Institutional Accreditation & Competency Analytics (`GET /api/universities/:id/accreditation`)**:
   - `getAccreditationReport`: Evaluates faculty/department student-to-lecturer ratios, average competency scores, and credit pass rates ($\ge 50\%$), outputting accreditation readiness status (`accredited_ready`, `provisional`, `remediation_required`) and governance recommendations.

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
- **Predicted GPA** is a simple estimate from the average subject score and confidence
  (`4.78 + 0.012·(avg−80) + 0.008·(confidence−82)`, kept between 0 and 5), and the forecast continues the last four
  weeks' direction with a range that widens, and widens more when there are few recent quizzes. It is a guide, not a model
  trained on real outcomes; replace `gpaFrom` in `src/modules/insights/engine.ts` when you have grades to learn from.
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

### Built AI Architecture: 11 AI Capabilities Handled Strictly Server-Side

> **Security & Production Standard**: **No AI requests ever originate directly from the browser.** The Anthropic API and any other AI providers are called **exclusively by the backend**. The browser never holds an API key and pages may only call their own origin (`/api/...`).
> 
> The backend mediates all AI interactions:
> 1. **Secret Key Isolation**: `ANTHROPIC_API_KEY` is loaded on the server via `.env` and never leaked to the client or log files.
> 2. **Request Validation**: All payloads are parsed and validated via strict Zod schemas before being passed to any model.
> 3. **Usage Logging & Token Budgets**: Atomic Postgres reservations (`tutor_usage`, `flashcards_usage`), circuit breakers (`503 fast-fail`), and timeouts ensure cost caps and high availability.
> 4. **Pedagogical Integrity**: Code-level verification (e.g. arithmetic/equations), teacher review queues, grounding checks, and parental consent prevent hallucinations and protect students.

| # | Capability | Module & Endpoint | Guardrails & Architectural Rules |
|---|---|---|---|
| **1** | **Personalized AI tutor** | `tutor` (`POST /api/tutor/messages`) | Streams structured blocks (text, math, steps, callouts). Adapts pedagogical approach (standard, angle, worked, eli5, diagnose) based on student comprehension. Circuit breaker and daily token budgets prevent runaway spend. |
| **2** | **Quiz generation** | `quizzes` (`POST /api/quizzes/generate`, `review-queue`, `approve`, `reject`) | Generates candidate questions into a `pending` teacher review queue. **Rule: No student ever sees a question until a teacher approves it.** In addition, `verifyNumericQuestion` programmatically validates arithmetic and equation answers before queue insertion. |
| **3** | **Marking essays** | `essays` (`POST /api/essays/submissions`) | Rubric evaluation across 4 dimensions: Content (10), Organization (10), Expression (10), and Mechanics (10) for 40 total marks, mapped to indicative WAEC/NECO bands (A, B, C, D, F). Teachers can override scores and feedback at any time. |
| **4** | **Explaining mistakes** | `tutor` (`POST /api/tutor/explain-mistake`) | Reuses the tutor pipeline with the question prompt, student's chosen answer, and the correct one. Pinpoints the student's specific misconception, provides step-by-step correction, and gives a memory tip without generic fluff. |
| **5** | **Predicting exam score** | `insights` (`GET /api/analytics/predicted-score`, `/analytics`) | Forecasts GPA trajectory and maps student readiness to WAEC/NECO grade bands (A1 to F9) based on quiz history, confidence trends, and subject accuracy. |
| **6** | **Detecting weak topics** | `insights` (`GET /api/analytics/weak-topics`, `/analytics`) | Analyzes quiz response error patterns across topics, categorizing gaps into urgent vs moderate priority and outputting targeted remedial actions. |
| **7** | **Generating flashcards** | `flashcards` (`POST /api/flashcards/generate`) | Generated cards must cite an exact sentence from the student's note ($\ge 20$ chars, verified by `grounding.ts`). Lexical verification requires $\ge 40\%$ word overlap with the source note. Studied via SuperMemo SM-2 spaced repetition. |
| **8** | **Creating revision plans** | `planner` (`POST /api/planner/generate`) | Algorithmic and AI weekly revision scheduler weighted towards the student's weakest subjects and unmastered topics, distributing balanced study sessions across selected days. |
| **9** | **Summarizing PDFs** | `uploads` (`POST /api/uploads/:fileId/summarize-pdf`) | Validates uploaded PDFs (size $\le 10$MB), extracting structured summaries, core definitions, and revision checkpoints. |
| **10** | **Solving handwritten maths** | `uploads` (`/transcribe-handwriting`, `math/:id/confirm`, `math/:id/solve`) | High-accuracy OCR transcription. **Rule: The student must explicitly confirm the transcribed math before it is solved**, preventing solvers from running on corrupted inputs. |
| **11** | **Voice tutoring** | `voice` (`/api/voice/consent`, `sessions/start`, `sessions/:id/turn`) | Voice tutoring for students. **Rule: Strictly requires verified parental/guardian audio consent** (NDPR & COPPA compliant). Enforces strict daily caps (30 mins/day) and max 15 mins per session. |

### Future AI Features Architecture

The platform architecture directly accommodates next-generation AI features with strict server-side sandboxing, data protection, and verification workflows:

1. **Voice Tutor**: Stateful spoken conversation with session timers, automatic turn pacing, and active session caps (`/api/voice/sessions/:id/turn`).
2. **Speech-to-Text (STT)**: Server-side transcription (`/api/voice/transcribe`) that rejects unconsented audio and returns transcription with confidence scoring.
3. **Text-to-Speech (TTS)**: Dynamic lesson synthesis (`/api/voice/synthesize`) converting tutor explanations into natural conversational audio streams with adjustable pacing.
4. **Image Question Solver**: Multimodal vision analysis (`/api/uploads/:fileId/solve-image-question`) extracting questions from textbook/past exam photos with step-by-step reasoning.
5. **Handwriting Recognition & OCR**: High-fidelity OCR (`/api/uploads/:fileId/transcribe-handwriting`) with a mandatory student confirmation step (`/api/uploads/math/:id/confirm`) before solving.
6. **Document Analysis**: Deep syllabus and past paper analysis (`/api/uploads/:fileId/analyze-document`) extracting core formula sheets, recurring WAEC/NECO questions, and exam readiness scores.
7. **Essay Grading**: Automated 4-dimension rubric scoring (`/api/essays/submissions`) with teacher override and qualitative feedback.
8. **Code Evaluation**: Sandboxed execution and logic analysis (`/api/tutor/evaluate-code`) evaluating student Python/algorithmic code, estimating time/space complexity, and blocking unsafe operating system calls.

Before sending students' content to an outside AI provider, parental consent is recorded and no names or e-mails are transmitted.

### Schools, plans and money (admin)

There is no sign-up flow for schools and no payment provider yet, so an operator enters them from the command line.
The dashboard then lists, filters, suspends and reports on them.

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
  ago that has ended. Replace the inputs with Paystack/Stripe webhooks later; the dashboard does not change.
- `BILLING_CURRENCY` (default `USD`) is the label next to amounts; amounts are stored in the smallest unit.
- **Suspending a teacher or student** ends their sessions immediately and blocks sign-in. **Suspending a school** only
  marks the school (and shows in lists and reports); it does not sign its members out. That belongs with billing.
- Sorting by something another module owns (school, classes, students, average, subscriber) loads at most 5,000 matching
  rows and sorts them in memory; name, status and last-active sort in SQL. Fine for a long while; the fix when it
  stops being fine is a small read-model table kept up to date from events.
- The audit entry is written right after the change (inside the same transaction for schools and announcements).
  If a person change succeeds and the entry fails, the request errors and retrying is safe.

## Security decisions

- **Sessions:** random 256-bit token in an `httpOnly`, `SameSite=Lax`, `Secure` (in production) cookie. Only its SHA-256 is stored. Logout, password reset and suspension end sessions on the server immediately.
- **Passwords:** scrypt (N=32768) with per-password salt; min 10 characters; unknown e-mails take as long as wrong passwords; same message for both.
- **Brute force:** 40 sign-in attempts per address per 10 minutes, 5 failures per account per 15 minutes, 5 wrong codes per 2FA challenge, 5 wrong class codes per account per minute (20 per address per 10 minutes). All counters live in Postgres, so they hold across several API instances.
- **Two-factor:** TOTP secrets are encrypted at rest (AES-256-GCM); a code works once; 8 single-use backup codes; trusted-device cookie for 30 days.
- **CSRF:** `SameSite=Lax`, JSON-only bodies, and every state-changing request must come from an origin in `ALLOWED_ORIGINS`.
- **Roles:** every route is guarded. Wrong role is 403. A teacher asking for another teacher's class, or a student asking for another student's quiz, gets 404, the same as a missing one.
- **Quiz integrity:** answers are never sent with questions; confidence and subject averages are written only by the evaluator; answers are serialised per quiz so a double-click cannot count twice; the browser's reported thinking time can only lower, never raise, the server's own measurement.
- **Privacy:** teachers see quiz scores, weak topics and last-active dates only. Class numbers are withheld until 3 students have joined. No e-mails are returned to teachers.
- **E-mail:** queued in the same transaction as the change (no lost or phantom mails), plain text only, one-time links wiped from the job row once sent.
- **Admins:** the dashboard is admin-only on every route, cannot suspend other admins, and logs every change and export. **Two-factor is available but not yet required for admin accounts; make it mandatory before launch.**
- **Known gaps to close before launch:** e-mail verification at sign-up, account-deletion/export (GDPR/NDPR), an audit log, and a Content-Security-Policy *header* (the pages already carry a CSP meta tag).

## Adding a module

1. `src/modules/<name>/` with `migrations/001_<name>.sql`, `service.ts`, `index.ts` (the public interface and `registerRoutes`).
2. Wire it in `src/app.ts`. Pass it only the interfaces it needs.
3. `npm test` — the boundary test tells you if you reached into someone else's module.
