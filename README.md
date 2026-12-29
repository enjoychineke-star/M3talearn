# M3taLearn

Learning app for Nigerian secondary school, JSS1 to SS3, with WAEC practice for SS1 to SS3.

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
Password-reset e-mails are printed in the terminal instead of being sent.

The tutor answers from built-in rules until it has a key: put `TUTOR_PROVIDER=anthropic` and `ANTHROPIC_API_KEY=...` in
`apps/api/.env`. That file is never committed. Sending the tutor a photo of a question also needs the key: without one, the
photo buttons stay hidden. Photos are shrunk in the browser, shown to the AI once and never stored.

Asking by voice and reading answers aloud use the browser's own speech features and need no key. Voice questions work in
browsers with speech recognition (such as Chrome, Edge and Safari); elsewhere the microphone button is hidden.

## Make a teacher account

The website only makes student accounts. While `npm run dev` is running, open a second terminal and run:

    npm run account

It asks for the role, name, email and password. On a server, use `apps/api/scripts/create-user.ts` instead.

## Check it

    npm run typecheck
    npm test
    npm run build
