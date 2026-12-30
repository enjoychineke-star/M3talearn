# M3taLearn

Learning app for Nigerian secondary school, JSS1 to SS3, with a Path Finder that helps JSS3
choose between Science, Arts and Commercial, and timed WAEC and JAMB papers for SS3.

| Folder | What it is |
|---|---|
| `apps/web` | The website: React and TypeScript |
| `apps/api` | The server: Fastify, TypeScript and Postgres. See its own README for how it is put together |
| `docs` | Design decisions and the order of work |

## Run it on your computer

Needs Node.js 22.12 or newer. No Docker, no separate database.

    npm install
    npm run dev

Open http://localhost:5173. The first start prepares a database and takes longer. Data stays in `.pgdata/dev`.
E-mails (password resets and the 6-digit code that confirms a new account) are printed in the terminal instead of being sent.

To send them for real, run `npm run email`. It asks for a mail account (for Gmail, an
[app password](https://myaccount.google.com/apppasswords), not your normal one), sends you a test message and only then saves
`SMTP_URL` and `MAIL_FROM` in `apps/api/.env`. Restart `npm run dev` afterwards. From then on a new account has to enter its code
before it can use anything. Without `SMTP_URL`, that step can be skipped.

The tutor answers from the built-in syllabus notes until it has a key. To let it answer anything, run `npm run tutor` and paste an
API key from [platform.claude.com](https://platform.claude.com) (nothing shows while you paste). It tries the key first, then saves it in
`apps/api/.env`, which is never committed, and offers to give it to the live site too. The same key also switches on AI flashcards and AI
question writing. Daily limits in `apps/api/.env.example` cap what each student, and everyone together, can use.

A message that sounds like a child in danger never goes to the AI. The student gets a fixed answer with people who can help
(`apps/api/src/modules/tutor/care.ts`), even after their free days. Check its phone numbers now and then. Students can report any
answer; admins see reports on the Community tab.

Sending the tutor a photo of a question also needs the key: without one, the
photo buttons stay hidden. Photos are shrunk in the browser, shown to the AI once and never stored.

Asking by voice and reading answers aloud use the browser's own speech features and need no key. Voice questions work in
browsers with speech recognition (such as Chrome, Edge and Safari); elsewhere the microphone button is hidden.

## The syllabus, questions and course rules

The notes for every topic are in `apps/api/src/modules/curriculum/notes`. Quiz and JAMB questions are built from them and
loaded when the server starts. Course and stream rules are in `apps/api/src/modules/guidance/data.ts`. All of it was written
for this project, not copied from past papers, and needs a check by teachers and against the current JAMB brochure before launch.
Teachers can confirm or withdraw questions on the Question bank page.

Questions written by hand, by class, are in `apps/api/src/modules/quizzes/written`. In each line the right answer comes first; the
app shuffles them. Keep the wrong answers about as long as the right one, or its length gives it away.

- **JSS 3, My path:** `guidance/advice.ts` puts the student's marks (quizzes and the Path Finder) next to their dream and says whether
  they point the same way, what to raise and by how much. It never chooses for them.
- **SS 3, My exam year:** `guidance/exam-year.ts` shows days left, practice grades and whether they are enough for the chosen courses.
  The grade marks in `exams/grades.ts` are the ones usually quoted. WAEC sets its own each year.

## Selling plans

Everything is free until `PAYSTACK_SECRET_KEY` is set in `apps/api/.env`. Then each student gets 14 free days, counted from
the first time they open the app, and after that some things need a plan (`apps/api/src/paid-routes.ts` is the list). Prices are
`PRICE_STUDENT_NAIRA` and `PRICE_SCHOOL_SEAT_NAIRA`, for 30 days. Nobody is charged again by itself.

1. Make a business account at Paystack. Start with its **test** secret key (`sk_test_...`): no real money moves.
2. Once the site is online, set the webhook address in Paystack's settings to `https://your-domain/api/payments/paystack`.
   Payments are found without it too, just some minutes later.
3. Swap in the live key (`sk_live_...`) when Paystack has approved the business.

To refund someone, do it in Paystack. Their plan then ends by itself, or at once with **Check** on the admin Payments tab.

## The community

Students see each other's first name and class, never more, and there are no private messages. Phone numbers, links and abuse are
refused, but no filter catches everything: **an admin must look at the Community tab every day.** Text that may mean a child is in
danger is held back and admins are e-mailed, so `SMTP_URL` must work before launch.

## Make a teacher account

The website only makes student accounts. While `npm run dev` is running, open a second terminal and run:

    npm run account

It asks for the role, name, email and password. On a server, use `apps/api/scripts/create-user.ts` instead.

## Check it

    npm run typecheck
    npm test
    npm run build

## Put it online with Vercel

The website and the server run in one Vercel project, so they share one address. `vercel.json` describes it.

    vercel login
    vercel link              # choose the project behind m3ta-learn.vercel.app
    npm run vercel:env       # hands over the mail account and makes the secrets; prints none of them
    vercel deploy --prod

Before the first deployment, open the project's Storage tab and connect Neon (Postgres) in Frankfurt, next to where the server runs.
Each deployment prepares the database first (tables, syllabus, questions). If that fails, the version already online stays.

There is no worker process on Vercel. E-mails go out right after the request that caused them, and a timer does the clean-up and the
"plan ends soon" e-mails once a day. Links in e-mails use the project's main address, or `PUBLIC_URL` when that is set.
