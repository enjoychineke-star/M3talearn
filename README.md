# M3taLearn

Learning app for Nigerian secondary school, JSS1 to SS3, with WAEC practice for SS1 to SS3 and timed JAMB practice for SS3.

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

To send them for real, put `SMTP_URL` and `MAIL_FROM` in `apps/api/.env`. From then on a new account has to enter its code
before it can use anything. Without `SMTP_URL`, that step can be skipped.

The tutor answers from the built-in syllabus notes until it has a key. To let it answer anything, put `TUTOR_PROVIDER=anthropic` and `ANTHROPIC_API_KEY=...` in
`apps/api/.env`. That file is never committed. Sending the tutor a photo of a question also needs the key: without one, the
photo buttons stay hidden. Photos are shrunk in the browser, shown to the AI once and never stored.

Asking by voice and reading answers aloud use the browser's own speech features and need no key. Voice questions work in
browsers with speech recognition (such as Chrome, Edge and Safari); elsewhere the microphone button is hidden.

## The syllabus, questions and course rules

The notes for every topic are in `apps/api/src/modules/curriculum/notes`. Quiz and JAMB questions are built from them and
loaded when the server starts. Course and stream rules are in `apps/api/src/modules/guidance/data.ts`. All of it was written
for this project, not copied from past papers, and needs a check by teachers and against the current JAMB brochure before launch.
Teachers can confirm or withdraw questions on the Question bank page.

## Make a teacher account

The website only makes student accounts. While `npm run dev` is running, open a second terminal and run:

    npm run account

It asks for the role, name, email and password. On a server, use `apps/api/scripts/create-user.ts` instead.

## Check it

    npm run typecheck
    npm test
    npm run build
