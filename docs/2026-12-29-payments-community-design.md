# Payments and community: design

Decided by the owner on 2026-12-29: Paystack; ₦3,500 a month for a student and ₦2,000 per student a month for a school;
a 14-day free trial, then most features need a plan; a community open to every student, with safety rules.

## Payments
- **Nothing is locked until payments are switched on** (`PAYSTACK_SECRET_KEY`). There must be a way to pay before anyone is asked to.
- The 14 days start the first time a student opens the app after that, so nobody who joined earlier is locked out on the first day.
- One payment buys 30 days. Nothing is charged again by itself: families often pay by transfer or USSD, and a child's
  account must not keep taking money. Paying early adds to the end. A reminder goes out three days before the end.
- A school's teacher pays for a number of students. The students who joined the school first get the places.
- **Paid is only what Paystack says is paid.** The order is written first, then the app asks Paystack about that
  reference and checks amount and currency. The browser's return and the webhook only make it ask sooner; a
  background check asks anyway. Card details never reach this server.
- A full refund made in Paystack ends the plan (webhook, or "Check with Paystack" on the admin page).
- **After the trial, without a plan:** dashboard, analytics, My path, classes and quizzes a teacher set, everything already
  made (notes, decks, results), reading and writing in the community. **Needs a plan:** new quizzes, tutor, JAMB practice,
  new study plans, new notes and new flashcards. The list is `PAID_ROUTES` in `apps/api/src/paid-routes.ts`.

## Community
- Questions and answers, shared notes, shared card decks, quiz challenges, and the week's most helpful students.
- **First name and class only.** No private messages, no following, no profiles, no photos.
- Phone numbers, e-mails, links, handles, "add me on WhatsApp" and abuse are refused before anything is saved.
- Words about self-harm or abuse are not published: the writer is told where to get help and admins are e-mailed.
- Anyone can report or block. One "unsafe" report, or three others, hides a post until an admin decides. Admins can keep,
  remove, and stop someone posting for a time.
- A shared note or deck is a copy taken at that moment. A challenge uses a quiz really finished; scores cannot be typed in.
- Deleted and removed posts are wiped after 30 days.

## Considered and left out
- Automatic monthly card charges (cards only, and risky on a child's account). Following people and direct messages (the main
  route for harm between strangers). Copying the older modules: that payment code marked every order paid without asking.
