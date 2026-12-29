import { useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { api, ApiError, messageOf } from '../lib/api';
import { count } from '../lib/format';
import { useUser } from '../lib/session';
import type { CommunityHome, Held, PostPage } from '../lib/types';
import { useLoad } from '../lib/useLoad';
import { useTitle } from '../lib/useTitle';
import communityCss from '../styles/community.css?url';
import mathCss from '../styles/math.css?url';
import studykitCss from '../styles/studykit.css?url';
import { Helpful, KindBadge, nameOf, Rules, Safety, since } from '../ui/Community';
import { Icon } from '../ui/Icon';
import { MathText } from '../ui/MathText';
import { Notice } from '../ui/Notice';
import { PageStyles } from '../ui/PageStyles';
import { Main } from '../ui/Shell';
import { useToast } from '../ui/Toasts';
import { STATUS_WORDS } from './Community';

function AnswerForm({ postId, question, onDone }: { postId: string; question: boolean; onDone: () => Promise<void> }) {
  const [body, setBody] = useState('');
  const [problem, setProblem] = useState('');
  const [held, setHeld] = useState('');
  const [busy, setBusy] = useState(false);
  const send = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    if (body.trim().length < 2) return setProblem(question ? 'Write your answer.' : 'Write your comment.');
    setBusy(true);
    try {
      const made = await api<{ id: string } | Held>('POST', `/community/posts/${postId}/answers`, { body: body.trim() });
      if ('held' in made) setHeld(made.message);
      setBody('');
      await onDone();
    } catch (error) {
      setProblem(messageOf(error));
    }
    setBusy(false);
  };
  return (
    <>
      {held && <div className="kind-words" role="alert"><Icon name="i-shield" /><p>{held}</p></div>}
      <form className="answer-form" noValidate onSubmit={(e) => void send(e)}>
        <div className="field">
          <label htmlFor="answer">{question ? 'Your answer' : 'Your comment'}</label>
          <textarea id="answer" rows={4} maxLength={3000} placeholder={question ? 'Explain the steps, not just the answer.' : 'What did you like, or what would make it better?'} value={body} aria-invalid={problem ? true : undefined} aria-describedby="answer-error" onChange={(e) => { setBody(e.target.value); setProblem(''); }} />
          <p className="field__error" id="answer-error" role="alert">{problem}</p>
        </div>
        <button type="submit" className="btn btn--primary" disabled={busy}><Icon name="i-send" /><span className="btn__label">{question ? 'Post answer' : 'Post comment'}</span></button>
      </form>
    </>
  );
}

export function CommunityPost() {
  const { id = '' } = useParams();
  const go = useNavigate();
  const toast = useToast();
  const user = useUser();
  const student = user.role === 'student';
  const home = useLoad<CommunityHome>('/community');
  const { data, error, reload } = useLoad<PostPage>(`/community/posts/${encodeURIComponent(id)}`);
  const [busy, setBusy] = useState(false);
  useTitle(data?.post.title ?? 'Community');

  const act = async (run: () => Promise<void>) => {
    setBusy(true);
    try {
      await run();
    } catch (failure) {
      toast(messageOf(failure));
    }
    setBusy(false);
  };
  const save = () => act(async () => {
    const saved = await api<{ kind: 'note' | 'deck'; id: string }>('POST', `/community/posts/${id}/save`);
    toast(saved.kind === 'note' ? 'Saved to your notes.' : 'Saved to your flashcards.');
    void go(saved.kind === 'note' ? `/notes?id=${saved.id}` : `/flashcards/${saved.id}`);
  });
  const take = () => act(async () => {
    await api('POST', `/community/posts/${id}/take`);
    void go('/quiz');
  });
  const accept = (answer: string) => act(async () => {
    await api('POST', `/community/answers/${answer}/accept`);
    await reload();
  });

  const post = data?.post;
  const challenge = data?.challenge;
  const h = home.data;
  return (
    <PageStyles sheets={[studykitCss, mathCss, communityCss]}>
      <Main className="community community--post" labelledBy="post-title">
        <p className="back"><Link to="/community"><Icon name="i-arrow-left" />Community</Link></p>
        {!post && <h1 id="post-title" className="sr-only">Community post</h1>}
        {error && (error instanceof ApiError && error.status === 404
          ? <section className="acard"><h2>This post is no longer here</h2><p className="empty">It was deleted, or an admin is checking it.</p></section>
          : <Notice onRetry={() => void reload()}>{error.message}</Notice>)}
        {!data && !error && <p className="status" role="status">Loading…</p>}
        {data && post && (
          <div className="community__main">
            <article className="acard full" aria-labelledby="post-title">
              <div className="post__top"><KindBadge kind={post.kind} /><span className="badge">{post.subject}</span>{post.solved && <span className="badge badge--ai"><Icon name="i-check" />Solved</span>}{STATUS_WORDS[post.status] && <span className="badge badge--basic">{STATUS_WORDS[post.status]}</span>}</div>
              <h1 id="post-title" tabIndex={-1}><MathText>{post.title}</MathText></h1>
              <p className="post__meta">{nameOf(post.author)} · {since(post.createdAt)}</p>
              {post.body && <div className="full__body"><MathText>{post.body}</MathText></div>}
              {post.cards && <ol className="cards">{post.cards.map((c, i) => <li key={i}><strong><MathText>{c.front}</MathText></strong><span><MathText>{c.back}</MathText></span></li>)}</ol>}
              {challenge && (
                <div className="versus">
                  <p>{post.author.me ? 'You scored' : `${post.author.name} scored`} <strong>{post.correct} of {post.total}</strong>. {post.author.me ? 'See who beats it below.' : `Take a ${post.total}-question quiz on this topic and see how you do.`}</p>
                  {student && !post.author.me && !challenge.started && h?.agreed && !h.mutedUntil && <button type="button" className="btn btn--primary" disabled={busy} onClick={() => void take()}><Icon name="i-target" /><span className="btn__label">Take the challenge</span></button>}
                  {challenge.started && !challenge.mine && <Link className="btn btn--primary" to="/quiz"><span className="btn__label">Finish your quiz</span></Link>}
                </div>
              )}
              <div className="actions">
                {student && !post.author.me && (post.kind === 'note' || post.kind === 'deck') && <button type="button" className="btn btn--primary btn--sm" disabled={busy} onClick={() => void save()}><Icon name="i-download" /><span className="btn__label">Save to my {post.kind === 'note' ? 'notes' : 'flashcards'}</span></button>}
                {post.status === 'visible' && <Helpful target={{ type: 'post', id: post.id }} helpful={post.helpful} voted={post.voted} mine={post.author.me} />}
                {(post.status === 'visible' || (post.author.me && post.status === 'hidden')) && <Safety target={{ type: 'post', id: post.id }} author={post.author} onGone={() => void go('/community')} />}
              </div>
            </article>
            {h && !h.agreed && <Rules onAgree={() => void home.reload()} />}
            {challenge ? (
              <section className="acard" aria-labelledby="results-title">
                <h2 id="results-title">Results</h2>
                {challenge.results.length === 0 ? <p className="empty">Nobody has finished it yet.</p> : (
                  <ol className="people">{challenge.results.map((r, i) => <li key={`${r.name}-${i}`} className={r.me ? 'is-me' : undefined}><span>{nameOf(r)}</span><strong>{r.correct} of {r.total}{r.correct > (post.correct ?? 0) ? ' · beat it' : ''}</strong></li>)}</ol>
                )}
              </section>
            ) : (
              <section className="acard" aria-labelledby="answers-title">
                <h2 id="answers-title">{post.kind === 'question' ? count(data.answers.length, 'answer') : count(data.answers.length, 'comment')}</h2>
                {data.answers.length > 0 && (
                  <ul className="answers">
                    {data.answers.map((a) => (
                      <li key={a.id} className={a.accepted ? 'answer answer--best' : 'answer'}>
                        {a.accepted && <p className="answer__best"><Icon name="i-check" />{post.author.me ? 'You chose this answer' : `${post.author.name} chose this answer`}</p>}
                        <div className="full__body"><MathText>{a.body}</MathText></div>
                        <p className="post__meta">{nameOf(a.author)} · {since(a.createdAt)}</p>
                        <div className="actions">
                          <Helpful target={{ type: 'answer', id: a.id }} helpful={a.helpful} voted={a.voted} mine={a.author.me} />
                          {post.kind === 'question' && post.author.me && !a.author.me && <button type="button" className="btn btn--ghost btn--sm" aria-pressed={a.accepted} disabled={busy} onClick={() => void accept(a.id)}><Icon name="i-check" /><span className="btn__label">{a.accepted ? 'Undo choice' : 'This solved it'}</span></button>}
                          <Safety target={{ type: 'answer', id: a.id }} author={a.author} onGone={() => void reload()} />
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
                {h?.agreed && !h.mutedUntil && post.status === 'visible' && <AnswerForm postId={post.id} question={post.kind === 'question'} onDone={reload} />}
                {h?.mutedUntil && <p className="muted-note" role="note"><Icon name="i-pause" />You cannot post at the moment. You can still read.</p>}
              </section>
            )}
          </div>
        )}
      </Main>
    </PageStyles>
  );
}
