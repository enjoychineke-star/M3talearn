# M3taLearn rebuild: design

## What we are building and why
A study platform for Nigerian secondary schools, JSS1 to SS3. A student picks their class, practises topics for that
class, sees where they are weak, and gets each mistake explained. SS1 to SS3 students are prepared for WAEC.

## Decisions made by the owner
- Audience is JSS1 to SS3 only. No university content and no GPA prediction.
- The rebuild starts from the older, clean version. The newer version stays untouched and is mined for its good parts.
- The website is rebuilt in React + TypeScript and keeps the current look.
- Voice, photo solving, essays, community and integrations will be included, working for real.

## Approaches considered
1. **Repair the newer version.** Most features, but 134 type errors, about 130 routes no page uses, and several results that are made up.
2. **Start from nothing.** Clean, but throws away a tested backend.
3. **Older backend + new website (chosen).** The older backend has no type errors and all 289 of its tests pass.

## Shape
- `apps/api`: Fastify + Postgres, split into modules. Each module owns its tables; others use its interface.
- `apps/web`: React + TypeScript + Vite. The original style sheets are reused, loaded one page at a time.
- `apps/mobile`: later.
- The website and `/api` share one address, so sign-in cookies stay HTTP-only and same-site.

## Rules
- **Class level.** Every student who signs up has one. They see their own year and earlier years of the same stage (JSS or SS), because WAEC covers all three senior years.
- **Exam practice replaces GPA.** Average score over recent quizzes, and how many topics have been practised. No average is shown until 5 quizzes are finished. It is a record of practice, never a predicted grade.
- **No invented results.** A feature with no real service behind it is not shown.
- **Questions.** Starter questions were written for this project, are not WAEC past questions, and need a teacher's review.

## Order of work
1. Backend proven, GPA removed, class levels added.
2. Website core: welcome, sign-up, sign-in, reset, two-factor, dashboard, quiz, explain my mistake, tutor.
3. Study plan, notes, flashcards, analytics, classes, settings, teacher and admin pages.
4. From the newer version: e-mail verification, class assignments, push, payments with real verification.
5. Photo solving, voice, essays, community, integrations. Each needs an outside service, a cost limit and safety rules for under-18s.
6. Hosting, then the mobile app.

## Not decided yet
Prices, which payment company, which voice service, and who reviews the questions.
