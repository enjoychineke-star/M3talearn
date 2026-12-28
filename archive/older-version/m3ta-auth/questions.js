// @ts-check
/**
 * M3taLearn — Question bank (teachers and admins).
 *
 * Questions come from AI or from a teacher. Code checks what it can (four different answers, and numeric answers are
 * recomputed), then a person approves each one. Students only ever see approved questions. The server decides who may do
 * what; this page only shows the state it is given and never trusts its own copy.
 *
 * Needs (loaded first): config.js, scene.js, shell.js, math.js.
 * Live only: the demo has no question store, so in demo mode this page says so instead of faking one.
 */
(() => {
  'use strict';

  /**
   * @typedef {'unauthorized' | 'forbidden' | 'network' | 'server' | 'rate' | 'rejected'} ErrorCode
   * @typedef {{ code: ErrorCode, message: string }} ApiError
   * @typedef {'pending' | 'approved' | 'rejected' | 'withdrawn'} Status
   * @typedef {{ expression: string, decimalPlaces: number }} Numeric
   * @typedef {{
   *   id: string, topicId: string, topic: string | null, difficulty: 1 | 2 | 3, prompt: string, options: string[], explanation: string,
   *   numeric: Numeric | null, check: { status: 'passed' | 'unchecked' | 'failed', note: string }, source: 'ai' | 'teacher',
   *   status: Status, createdAt: string, createdByYou: boolean, reviewNote: string
   * }} Draft
   * @typedef {{ topicId: string, name: string, subject: string, level: string, questions: number, pending: number, quizReady: boolean }} Coverage
   * @typedef {{ id: string, name: string }} Named
   * @typedef {{ subjects: Named[], levels: Named[] }} Curriculum
   * @typedef {{ created: Draft[], dropped: number, duplicates: number }} Generated
   *
   * @typedef {{ useMock: boolean, apiBase: string, dashboardUrl: string, requestTimeoutMs: number }} SharedConfig
   * @typedef {{
   *   mount: (o: { current: string }) => void,
   *   loadUser: () => Promise<{ ok: true, data: { name: string, role: 'student' | 'teacher' | 'admin' } } | { ok: false, error: { code: string, message: string } }>,
   *   setUser: (name: string) => void,
   *   toast: (message: string) => void,
   *   redirectToLogin: () => void,
   *   dom: { h: (tag: string, className?: string, text?: string) => HTMLElement, icon: (id: string) => SVGSVGElement }
   * }} ShellApi
   * @typedef {{ inline: (text: string) => DocumentFragment }} MathApi
   * @typedef {{ initParallax: () => void, initBackground: (canvas: HTMLCanvasElement) => unknown }} SceneApi
   */

  /**
   * @template T
   * @typedef {{ ok: true, data: T } | { ok: false, error: ApiError }} Result
   */

  const shared = /** @type {SharedConfig | undefined} */ (Reflect.get(window, 'M3Config'));
  const shell = /** @type {ShellApi | undefined} */ (Reflect.get(window, 'M3Shell'));
  const mathApi = /** @type {MathApi | undefined} */ (Reflect.get(window, 'M3Math'));
  if (!shared || !shell || !mathApi) throw new Error('config.js, shell.js and math.js must load before questions.js');
  const CONFIG = shared;
  const Shell = shell;
  const MathView = mathApi;
  const Scene = /** @type {SceneApi | undefined} */ (Reflect.get(window, 'M3Scene'));
  const { h, icon } = Shell.dom;

  const DIFFICULTY = Object.freeze({ 1: 'Easy', 2: 'Medium', 3: 'Hard' });
  /** @type {readonly Status[]} */
  const STATUSES = Object.freeze(['pending', 'approved', 'rejected', 'withdrawn']);
  const STATUS_LABEL = Object.freeze({ pending: 'Waiting', approved: 'Approved', rejected: 'Rejected', withdrawn: 'Withdrawn' });
  const EMPTY_TEXT = Object.freeze({
    pending: 'Nothing is waiting for a decision on this topic.',
    approved: 'No approved questions on this topic yet.',
    rejected: 'Nothing has been rejected on this topic.',
    withdrawn: 'Nothing has been withdrawn from this topic.',
  });
  const LETTERS = ['A', 'B', 'C', 'D'];
  const QUIZ_LENGTH = 5;

  /* ======================================================================
     DOM helpers
     ====================================================================== */

  /** @param {string} selector @returns {HTMLElement} */
  function $el(selector) {
    const node = document.querySelector(selector);
    if (!(node instanceof HTMLElement)) throw new Error(`Missing element: ${selector}`);
    return node;
  }

  /** @param {string} selector @returns {HTMLButtonElement} */
  function $button(selector) {
    const node = $el(selector);
    if (!(node instanceof HTMLButtonElement)) throw new Error(`Not a button: ${selector}`);
    return node;
  }

  /** @param {string} selector @returns {HTMLSelectElement} */
  function $select(selector) {
    const node = $el(selector);
    if (!(node instanceof HTMLSelectElement)) throw new Error(`Not a select: ${selector}`);
    return node;
  }

  /** @param {string} selector @returns {HTMLInputElement} */
  function $input(selector) {
    const node = $el(selector);
    if (!(node instanceof HTMLInputElement)) throw new Error(`Not an input: ${selector}`);
    return node;
  }

  /** @param {string} selector @returns {HTMLTextAreaElement} */
  function $area(selector) {
    const node = $el(selector);
    if (!(node instanceof HTMLTextAreaElement)) throw new Error(`Not a textarea: ${selector}`);
    return node;
  }

  /** @param {string} selector @returns {HTMLFormElement} */
  function $form(selector) {
    const node = $el(selector);
    if (!(node instanceof HTMLFormElement)) throw new Error(`Not a form: ${selector}`);
    return node;
  }

  /** A button with an optional icon and a visible label. @param {string} label @param {string} className @param {string} [iconId] @returns {HTMLButtonElement} */
  function button(label, className, iconId) {
    const node = document.createElement('button');
    node.type = 'button';
    node.className = `btn ${className}`;
    if (iconId) node.append(icon(iconId));
    node.append(h('span', 'btn__label', label));
    return node;
  }

  /** A labelled form control. @param {string} id @param {string} label @param {HTMLElement} control @returns {HTMLElement} */
  function field(id, label, control) {
    const wrap = h('div', 'field');
    const name = document.createElement('label');
    name.htmlFor = id;
    name.textContent = label;
    control.id = id;
    wrap.append(name, control);
    return wrap;
  }

  /** @param {string} id @param {number} rows @param {number} max @param {string} value @returns {HTMLTextAreaElement} */
  function textarea(id, rows, max, value) {
    const node = document.createElement('textarea');
    node.id = id;
    node.rows = rows;
    node.maxLength = max;
    node.value = value;
    return node;
  }

  /** @param {string} id @param {number} max @param {string} value @returns {HTMLInputElement} */
  function textInput(id, max, value) {
    const node = document.createElement('input');
    node.id = id;
    node.type = 'text';
    node.maxLength = max;
    node.value = value;
    return node;
  }

  /* ======================================================================
     API
     ====================================================================== */

  /** @param {unknown} value @returns {value is Record<string, unknown>} */
  const isRecord = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);

  /** @param {ErrorCode} code @param {string} [message] @returns {{ ok: false, error: ApiError }} */
  function fail(code, message) {
    /** @type {Record<ErrorCode, string>} */
    const defaults = {
      unauthorized: 'Please sign in again.',
      forbidden: 'This area is for teachers.',
      network: 'We could not reach the server. Check your connection and try again.',
      server: 'Something went wrong on our side. Try again in a moment.',
      rate: 'That is too many requests. Wait a little and try again.',
      rejected: 'The server did not accept that.',
    };
    return { ok: false, error: { code, message: message ?? defaults[code] } };
  }

  /** The server's own words for what went wrong, when it gave any. @param {Response} response @returns {Promise<string | undefined>} */
  async function serverMessage(response) {
    try {
      const body = /** @type {unknown} */ (await response.json());
      if (isRecord(body) && isRecord(body.error) && typeof body.error.message === 'string') {
        const fields = isRecord(body.error.fields) ? Object.values(body.error.fields).filter((v) => typeof v === 'string') : [];
        const text = body.error.message.slice(0, 300);
        return fields.length > 0 ? `${text} ${String(fields[0]).slice(0, 200)}` : text;
      }
    } catch {
      /* no JSON body */
    }
    return undefined;
  }

  /**
   * @param {'GET' | 'POST'} method @param {string} path @param {unknown} [body] @param {number} [timeoutMs]
   * @returns {Promise<Result<unknown>>}
   */
  async function request(method, path, body, timeoutMs = CONFIG.requestTimeoutMs) {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), timeoutMs);
    try {
      /** @type {Record<string, string>} */
      const headers = { Accept: 'application/json' };
      if (method === 'POST') {
        headers['Content-Type'] = 'application/json';
        const csrf = document.querySelector('meta[name="csrf-token"]');
        if (csrf instanceof HTMLMetaElement && csrf.content) headers['X-CSRF-Token'] = csrf.content;
      }
      const response = await fetch(`${CONFIG.apiBase}${path}`, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        credentials: 'same-origin',
        cache: 'no-store',
        signal: controller.signal,
      });
      if (response.status === 401) return fail('unauthorized');
      if (response.status === 403) return fail('forbidden');
      if (response.status === 429) return fail('rate', await serverMessage(response));
      if (response.status >= 400 && response.status < 500) return fail('rejected', await serverMessage(response));
      if (response.status === 503) return fail('server', await serverMessage(response));
      if (!response.ok) return fail('server');
      return { ok: true, data: /** @type {unknown} */ (await response.json()) };
    } catch (error) {
      return error instanceof SyntaxError ? fail('server') : fail('network');
    } finally {
      window.clearTimeout(timer);
    }
  }

  /** @param {unknown} raw @param {string} what @returns {string} */
  function str(raw, what) {
    if (typeof raw !== 'string') throw new Error(`${what} is not text`);
    return raw;
  }

  /** @param {unknown} raw @param {string} what @returns {number} */
  function num(raw, what) {
    if (typeof raw !== 'number' || !Number.isFinite(raw)) throw new Error(`${what} is not a number`);
    return raw;
  }

  /** @param {unknown} raw @param {string} what @returns {unknown[]} */
  function list(raw, what) {
    if (!Array.isArray(raw)) throw new Error(`${what} is not a list`);
    return raw;
  }

  /** @param {unknown} raw @returns {Draft} */
  function parseDraft(raw) {
    if (!isRecord(raw)) throw new Error('draft is not an object');
    const difficulty = num(raw.difficulty, 'difficulty');
    if (difficulty !== 1 && difficulty !== 2 && difficulty !== 3) throw new Error('bad difficulty');
    const status = str(raw.status, 'status');
    if (status !== 'pending' && status !== 'approved' && status !== 'rejected' && status !== 'withdrawn') throw new Error('bad status');
    const source = str(raw.source, 'source');
    if (source !== 'ai' && source !== 'teacher') throw new Error('bad source');
    if (!isRecord(raw.check)) throw new Error('bad check');
    const checkStatus = str(raw.check.status, 'check status');
    if (checkStatus !== 'passed' && checkStatus !== 'unchecked' && checkStatus !== 'failed') throw new Error('bad check status');
    const options = list(raw.options, 'options').map((o) => str(o, 'option'));
    if (options.length !== 4) throw new Error('a question needs four answers');
    /** @type {Numeric | null} */
    let numeric = null;
    if (raw.numeric !== null && raw.numeric !== undefined) {
      if (!isRecord(raw.numeric)) throw new Error('bad numeric check');
      numeric = { expression: str(raw.numeric.expression, 'expression'), decimalPlaces: num(raw.numeric.decimalPlaces, 'decimal places') };
    }
    return {
      id: str(raw.id, 'id'),
      topicId: str(raw.topicId, 'topicId'),
      topic: typeof raw.topic === 'string' ? raw.topic : null,
      difficulty,
      prompt: str(raw.prompt, 'prompt'),
      options,
      explanation: str(raw.explanation, 'explanation'),
      numeric,
      check: { status: checkStatus, note: str(raw.check.note, 'check note') },
      source,
      status,
      createdAt: str(raw.createdAt, 'createdAt'),
      createdByYou: raw.createdByYou === true,
      reviewNote: typeof raw.reviewNote === 'string' ? raw.reviewNote : '',
    };
  }

  /** @param {unknown} raw @returns {Named} */
  function parseNamed(raw) {
    if (!isRecord(raw)) throw new Error('not an object');
    return { id: str(raw.id, 'id'), name: str(raw.name, 'name') };
  }

  /** @param {unknown} raw @returns {Curriculum} */
  function parseCurriculum(raw) {
    if (!isRecord(raw)) throw new Error('curriculum is not an object');
    return { subjects: list(raw.subjects, 'subjects').map(parseNamed), levels: list(raw.levels, 'levels').map(parseNamed) };
  }

  /** @param {unknown} raw @returns {Coverage} */
  function parseCoverage(raw) {
    if (!isRecord(raw)) throw new Error('coverage row is not an object');
    return {
      topicId: str(raw.topicId, 'topicId'),
      name: str(raw.name, 'name'),
      subject: str(raw.subject, 'subject'),
      level: str(raw.level, 'level'),
      questions: num(raw.questions, 'questions'),
      pending: num(raw.pending, 'pending'),
      quizReady: raw.quizReady === true,
    };
  }

  /** @template T @param {Result<unknown>} result @param {(raw: unknown) => T} parse @returns {Result<T>} */
  function parsed(result, parse) {
    if (!result.ok) return result;
    try {
      return { ok: true, data: parse(result.data) };
    } catch {
      return fail('server');
    }
  }

  const Api = {
    /** @returns {Promise<Result<Curriculum>>} */
    async curriculum() {
      return parsed(await request('GET', '/curriculum'), parseCurriculum);
    },
    /** @param {string} subject @param {string} level @returns {Promise<Result<Coverage[]>>} */
    async coverage(subject, level) {
      const query = new URLSearchParams({ subject, level });
      return parsed(await request('GET', `/authoring/coverage?${query.toString()}`), (raw) => {
        if (!isRecord(raw)) throw new Error('not an object');
        return list(raw.topics, 'topics').map(parseCoverage);
      });
    },
    /** @param {string} topicId @param {Status} status @param {number} page @returns {Promise<Result<{ drafts: Draft[], page: number, pages: number, total: number }>>} */
    async drafts(topicId, status, page) {
      const query = new URLSearchParams({ topicId, status, page: String(page) });
      return parsed(await request('GET', `/authoring/drafts?${query.toString()}`), (raw) => {
        if (!isRecord(raw)) throw new Error('not an object');
        return { drafts: list(raw.drafts, 'drafts').map(parseDraft), page: num(raw.page, 'page'), pages: num(raw.pages, 'pages'), total: num(raw.total, 'total') };
      });
    },
    /** AI writing can take a while, so it waits longer than other calls. @param {string} topicId @param {'mixed' | 1 | 2 | 3} difficulty @param {number} count @returns {Promise<Result<Generated>>} */
    async generate(topicId, difficulty, count) {
      return parsed(await request('POST', '/authoring/generate', { topicId, difficulty, count }, 90_000), (raw) => {
        if (!isRecord(raw)) throw new Error('not an object');
        return { created: list(raw.created, 'created').map(parseDraft), dropped: list(raw.rejected, 'rejected').length, duplicates: num(raw.duplicates, 'duplicates') };
      });
    },
    /** @param {Record<string, unknown>} body @returns {Promise<Result<Draft>>} */
    async addDraft(body) {
      return parsed(await request('POST', '/authoring/drafts', body), parseDraft);
    },
    /** @param {string} id @param {Record<string, unknown>} body @returns {Promise<Result<Draft>>} */
    async review(id, body) {
      return parsed(await request('POST', `/authoring/drafts/${encodeURIComponent(id)}/review`, body), parseDraft);
    },
    /** @param {string} id @param {string} note @returns {Promise<Result<Draft>>} */
    async withdraw(id, note) {
      return parsed(await request('POST', `/authoring/drafts/${encodeURIComponent(id)}/withdraw`, { note }), parseDraft);
    },
  };

  /* ======================================================================
     State and views
     ====================================================================== */

  const views = { content: $el('#content'), error: $el('#error'), blocked: $el('#blocked') };
  /** @type {() => void} */
  let retry = () => undefined;
  /** True once the page has loaded far enough to show its content again after a failed refresh. */
  let ready = false;

  /** @param {keyof typeof views | null} name */
  function show(name) {
    for (const [key, node] of Object.entries(views)) node.hidden = key !== name;
  }

  /** @param {string} message @param {() => void} again */
  function showError(message, again) {
    $el('#error-text').textContent = message;
    retry = () => {
      if (ready) show('content');
      again();
    };
    show('error');
  }

  /** @param {string} message */
  function say(message) {
    $el('#status').textContent = message;
  }

  /** @param {ApiError} error @param {() => void} again */
  function fatal(error, again) {
    if (error.code === 'unauthorized') Shell.redirectToLogin();
    else if (error.code === 'forbidden') show('blocked');
    else showError(error.message, again);
  }

  /** @type {Coverage[]} */
  let topics = [];
  /** @type {Coverage | null} */
  let current = null;
  /** @type {Status} */
  let tab = 'pending';
  let page = 1;
  let draftsRun = 0;
  let coverageRun = 0;
  let generating = false;

  /* ---------- Topics ---------- */

  /** @param {Coverage} t @returns {string} */
  function readiness(t) {
    if (t.quizReady) return 'Students can take a quiz on this';
    const need = Math.max(1, QUIZ_LENGTH - t.questions);
    return `Needs ${String(need)} more approved ${need === 1 ? 'question' : 'questions'} before students can take it`;
  }

  function renderTopics() {
    const listEl = $el('#topics');
    listEl.replaceChildren();
    if (topics.length === 0) {
      listEl.append(h('li', 'empty', 'There are no topics for this subject and level.'));
      return;
    }
    for (const t of topics) {
      const row = h('li', 'topic');
      if (current?.topicId === t.topicId) row.setAttribute('aria-current', 'true');
      const text = h('div');
      text.append(h('div', 'topic__name', t.name));
      const meta = h('div', 'topic__meta');
      const ready = h('span', `chip ${t.quizReady ? 'chip--ok' : 'chip--warn'}`);
      ready.append(icon(t.quizReady ? 'i-check' : 'i-alert'), document.createTextNode(`${String(t.questions)} approved`));
      meta.append(ready);
      if (t.pending > 0) meta.append(h('span', 'chip', `${String(t.pending)} waiting`));
      meta.append(h('span', '', readiness(t)));
      text.append(meta);
      const pick = button(current?.topicId === t.topicId ? 'Selected' : 'Choose', 'btn--secondary btn--sm');
      pick.setAttribute('aria-label', `Choose ${t.name}`);
      pick.addEventListener('click', () => selectTopic(t));
      row.append(text, pick);
      listEl.append(row);
    }
  }

  async function loadTopics() {
    const subject = $select('#pick-subject').value;
    const level = $select('#pick-level').value;
    if (!subject || !level) return;
    const run = ++coverageRun;
    say('Loading topics…');
    const result = await Api.coverage(subject, level);
    if (run !== coverageRun) return;
    say('');
    if (!result.ok) {
      fatal(result.error, () => void loadTopics());
      return;
    }
    topics = result.data;
    const keep = current ? topics.find((t) => t.topicId === current?.topicId) : undefined;
    current = keep ?? null;
    $el('#add').hidden = current === null;
    renderTopics();
    if (current) void loadDrafts();
    else $el('#drafts').replaceChildren();
  }

  /** @param {Coverage} t */
  function selectTopic(t) {
    current = t;
    tab = t.pending > 0 ? 'pending' : 'approved';
    page = 1;
    $el('#add').hidden = false;
    $el('#add-topic').textContent = `${t.subject} · ${t.level} · ${t.name}`;
    $el('#gen-note').textContent = '';
    renderTopics();
    void loadDrafts();
    $el('#add').scrollIntoView({ behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'nearest' });
  }

  /** Refreshes the counts after a decision, without losing the selected topic. */
  async function refreshCounts() {
    const subject = $select('#pick-subject').value;
    const level = $select('#pick-level').value;
    const result = await Api.coverage(subject, level);
    if (!result.ok) return;
    topics = result.data;
    const keep = current ? topics.find((t) => t.topicId === current?.topicId) : undefined;
    if (keep) current = keep;
    renderTopics();
    renderTabs();
  }

  /* ---------- Tabs and the queue ---------- */

  function renderTabs() {
    const tabs = $el('#tabs');
    tabs.replaceChildren();
    for (const status of STATUSES) {
      const label = status === 'pending' && current && current.pending > 0 ? `${STATUS_LABEL[status]} (${String(current.pending)})` : STATUS_LABEL[status];
      const node = button(label, 'tab');
      node.className = 'tab';
      node.setAttribute('aria-pressed', String(status === tab));
      node.addEventListener('click', () => {
        tab = status;
        page = 1;
        renderTabs();
        void loadDrafts();
      });
      tabs.append(node);
    }
  }

  async function loadDrafts() {
    if (!current) return;
    const topicId = current.topicId;
    const run = ++draftsRun;
    $el('#queue-sub').textContent = `Questions on ${current.name}. Students only see the approved ones.`;
    renderTabs();
    const result = await Api.drafts(topicId, tab, page);
    if (run !== draftsRun) return;
    if (!result.ok) {
      fatal(result.error, () => void loadDrafts());
      return;
    }
    renderDrafts(result.data.drafts);
    const empty = $el('#empty');
    empty.hidden = result.data.drafts.length > 0;
    empty.textContent = EMPTY_TEXT[tab];
    const pager = $el('#pager');
    pager.hidden = result.data.pages <= 1;
    $el('#page-label').textContent = `Page ${String(result.data.page)} of ${String(result.data.pages)}`;
    $button('#prev').disabled = result.data.page <= 1;
    $button('#next').disabled = result.data.page >= result.data.pages;
  }

  /* ---------- A question card ---------- */

  /** @param {Draft} d @returns {HTMLElement} */
  function checkChip(d) {
    const kinds = {
      passed: { cls: 'chip--ok', icon: 'i-check', text: 'Answer checked by computer' },
      unchecked: { cls: 'chip--warn', icon: 'i-eye', text: 'Not checked by computer' },
      failed: { cls: 'chip--bad', icon: 'i-close', text: 'Check failed' },
    };
    const kind = kinds[d.check.status];
    const chip = h('span', `chip ${kind.cls}`);
    chip.append(icon(kind.icon), document.createTextNode(kind.text));
    return chip;
  }

  /** @param {Draft} d @returns {HTMLElement} */
  function card(d) {
    const item = h('li', 'draft');
    const top = h('div', 'draft__top');
    const source = h('span', 'chip');
    source.append(icon(d.source === 'ai' ? 'i-spark' : 'i-notes'), document.createTextNode(d.source === 'ai' ? 'Written by AI' : 'Written by a teacher'));
    top.append(source, h('span', 'chip', DIFFICULTY[d.difficulty]), checkChip(d));
    item.append(top);

    const prompt = h('p', 'draft__prompt');
    prompt.append(MathView.inline(d.prompt));
    const options = h('ol', 'draft__options');
    options.setAttribute('aria-label', 'Answers');
    d.options.forEach((text, index) => {
      const row = h('li', index === 0 ? 'draft__option draft__option--right' : 'draft__option');
      row.append(h('strong', '', LETTERS[index] ?? ''), h('span', ''));
      row.lastElementChild?.append(MathView.inline(text));
      if (index === 0) {
        const tag = h('span', 'draft__tag');
        tag.append(icon('i-check'), document.createTextNode('Marked correct'));
        row.append(tag);
      }
      options.append(row);
    });
    const why = h('p', 'draft__why');
    why.append(h('strong', '', 'Working: '), MathView.inline(d.explanation));
    item.append(prompt, options, why);

    if (d.check.note) item.append(h('p', 'draft__check', d.check.note));
    if (d.numeric) item.append(h('p', 'draft__check', `Computer check: ${d.numeric.expression}, to ${String(d.numeric.decimalPlaces)} decimal places.`));
    if (d.status !== 'pending' && d.reviewNote) item.append(h('p', 'draft__note', `Note: ${d.reviewNote}`));

    if (d.status === 'pending') item.append(pendingActions(d, item));
    else if (d.status === 'approved') item.append(approvedActions(d));
    return item;
  }

  /** @param {Draft} d @param {HTMLElement} item @returns {HTMLElement} */
  function pendingActions(d, item) {
    const box = h('div', 'draft__actions');
    const note = textInput(`note-${d.id}`, 500, '');
    note.placeholder = 'Why? (needed to reject)';
    const noteField = field(note.id, 'Note', note);
    const approve = button('Approve', 'btn--primary btn--sm', 'i-check');
    const edit = button('Edit', 'btn--secondary btn--sm');
    const reject = button('Reject', 'btn--secondary btn--sm', 'i-close');
    const message = h('p', 'field__error');
    message.setAttribute('role', 'alert');

    /** @param {boolean} on */
    const lock = (on) => {
      for (const b of [approve, edit, reject]) b.disabled = on;
    };

    approve.addEventListener('click', () => {
      lock(true);
      void decide(d, { decision: 'approve', note: note.value.trim() }, message, () => lock(false));
    });
    reject.addEventListener('click', () => {
      if (note.value.trim().length < 3) {
        message.textContent = 'Say briefly why you are rejecting it, so the next draft can be better.';
        note.focus();
        return;
      }
      lock(true);
      void decide(d, { decision: 'reject', note: note.value.trim() }, message, () => lock(false));
    });
    edit.addEventListener('click', () => {
      box.hidden = true;
      item.append(editForm(d, () => {
        box.hidden = false;
      }));
    });
    box.append(noteField, approve, edit, reject, message);
    return box;
  }

  /** @param {Draft} d @returns {HTMLElement} */
  function approvedActions(d) {
    const box = h('div', 'draft__actions');
    const note = textInput(`wnote-${d.id}`, 500, '');
    note.placeholder = 'Why? (optional)';
    note.hidden = true;
    const noteField = field(note.id, 'Reason for withdrawing', note);
    noteField.hidden = true;
    const withdraw = button('Withdraw from quizzes', 'btn--secondary btn--sm');
    const cancel = button('Keep it', 'btn--ghost btn--sm');
    cancel.hidden = true;
    const message = h('p', 'field__error');
    message.setAttribute('role', 'alert');
    let confirming = false;
    withdraw.addEventListener('click', () => {
      if (!confirming) {
        confirming = true;
        noteField.hidden = false;
        note.hidden = false;
        cancel.hidden = false;
        withdraw.querySelector('.btn__label')?.replaceChildren(document.createTextNode('Yes, withdraw it'));
        message.textContent = 'Students will stop getting this question straight away. If the topic drops below 5 approved questions, its quiz closes.';
        note.focus();
        return;
      }
      withdraw.disabled = true;
      cancel.disabled = true;
      void (async () => {
        const result = await Api.withdraw(d.id, note.value.trim());
        if (!result.ok) {
          if (result.error.code === 'unauthorized') {
            Shell.redirectToLogin();
            return;
          }
          message.textContent = result.error.message;
          withdraw.disabled = false;
          cancel.disabled = false;
          return;
        }
        Shell.toast('Question withdrawn.');
        await afterChange();
      })();
    });
    cancel.addEventListener('click', () => {
      confirming = false;
      noteField.hidden = true;
      note.hidden = true;
      cancel.hidden = true;
      message.textContent = '';
      withdraw.querySelector('.btn__label')?.replaceChildren(document.createTextNode('Withdraw from quizzes'));
    });
    box.append(noteField, withdraw, cancel, message);
    return box;
  }

  /** @param {Draft} d @param {Record<string, unknown>} body @param {HTMLElement} message @param {() => void} unlock */
  async function decide(d, body, message, unlock) {
    message.textContent = '';
    const result = await Api.review(d.id, body);
    if (!result.ok) {
      if (result.error.code === 'unauthorized') {
        Shell.redirectToLogin();
        return;
      }
      message.textContent = result.error.message;
      unlock();
      return;
    }
    Shell.toast(body.decision === 'approve' ? 'Approved. Students can now get this question.' : 'Rejected.');
    await afterChange();
  }

  async function afterChange() {
    await Promise.all([refreshCounts(), loadDrafts()]);
  }

  /* ---------- Edit before approving ---------- */

  /** @param {Draft} d @param {() => void} close @returns {HTMLElement} */
  function editForm(d, close) {
    const form = document.createElement('form');
    form.className = 'draft__edit';
    form.noValidate = true;
    const prompt = textarea(`e-prompt-${d.id}`, 3, 600, d.prompt);
    const right = textInput(`e-o0-${d.id}`, 200, d.options[0] ?? '');
    const wrong = [1, 2, 3].map((i) => textInput(`e-o${String(i)}-${d.id}`, 200, d.options[i] ?? ''));
    const why = textarea(`e-why-${d.id}`, 3, 2000, d.explanation);
    const level = document.createElement('select');
    for (const value of [1, 2, 3]) {
      const option = document.createElement('option');
      option.value = String(value);
      option.textContent = DIFFICULTY[/** @type {1 | 2 | 3} */ (value)];
      option.selected = value === d.difficulty;
      level.append(option);
    }
    const expr = textInput(`e-expr-${d.id}`, 200, d.numeric?.expression ?? '');
    const dp = document.createElement('input');
    dp.type = 'number';
    dp.min = '0';
    dp.max = '6';
    dp.value = String(d.numeric?.decimalPlaces ?? 0);
    const message = h('p', 'field__error');
    message.setAttribute('role', 'alert');
    const save = button('Approve with changes', 'btn--primary btn--sm', 'i-check');
    save.type = 'submit';
    const cancel = button('Cancel', 'btn--ghost btn--sm');

    form.append(
      field(prompt.id, 'Question', prompt),
      field(right.id, 'Correct answer', right),
      ...wrong.map((w, i) => field(w.id, `Wrong answer ${String(i + 1)}`, w)),
      field(why.id, 'Working', why),
      field(`e-level-${d.id}`, 'Difficulty', level),
      field(expr.id, 'Number check (optional)', expr),
      field(`e-dp-${d.id}`, 'Decimal places', dp),
      message,
    );
    const row = h('div', 'draft__actions');
    row.append(save, cancel);
    form.append(row);

    cancel.addEventListener('click', () => {
      form.remove();
      close();
    });
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      const options = [right.value, ...wrong.map((w) => w.value)].map((o) => o.trim());
      if (prompt.value.trim().length < 10) return void (message.textContent = 'The question needs at least 10 characters.');
      if (options.some((o) => o.length === 0)) return void (message.textContent = 'Fill in all four answers.');
      if (why.value.trim().length < 10) return void (message.textContent = 'Write the working so students can learn from it.');
      const places = Number(dp.value);
      if (!Number.isInteger(places) || places < 0 || places > 6) return void (message.textContent = 'Decimal places must be a whole number from 0 to 6.');
      message.textContent = '';
      save.disabled = true;
      void decide(
        d,
        {
          decision: 'approve',
          note: '',
          edits: {
            difficulty: Number(level.value),
            prompt: prompt.value.trim(),
            options,
            explanation: why.value.trim(),
            numeric: expr.value.trim() ? { expression: expr.value.trim(), decimalPlaces: places } : null,
          },
        },
        message,
        () => {
          save.disabled = false;
        },
      );
    });
    return form;
  }

  /** @param {Draft[]} drafts */
  function renderDrafts(drafts) {
    $el('#drafts').replaceChildren(...drafts.map(card));
  }

  /* ---------- Add questions ---------- */

  async function generate() {
    if (!current || generating) return;
    generating = true;
    const go = $button('#gen-go');
    go.disabled = true;
    const note = $el('#gen-note');
    note.textContent = 'Writing questions… this can take up to a minute.';
    const raw = $select('#gen-difficulty').value;
    const difficulty = raw === '1' ? 1 : raw === '2' ? 2 : raw === '3' ? 3 : 'mixed';
    const result = await Api.generate(current.topicId, difficulty, Number($select('#gen-count').value));
    generating = false;
    go.disabled = false;
    if (!result.ok) {
      if (result.error.code === 'unauthorized') {
        Shell.redirectToLogin();
        return;
      }
      note.textContent = result.error.message;
      return;
    }
    const { created, dropped, duplicates } = result.data;
    const parts = [`${String(created.length)} new ${created.length === 1 ? 'question is' : 'questions are'} waiting for your decision.`];
    if (dropped > 0) parts.push(`${String(dropped)} failed the automatic checks and ${dropped === 1 ? 'was' : 'were'} dropped.`);
    if (duplicates > 0) parts.push(`${String(duplicates)} repeated an existing question.`);
    note.textContent = parts.join(' ');
    tab = 'pending';
    page = 1;
    await afterChange();
  }

  /** @param {string} message */
  function ownError(message) {
    $el('#own-error').textContent = message;
  }

  async function addOwn() {
    if (!current) return;
    const prompt = $area('#own-prompt').value.trim();
    const options = ['#own-o0', '#own-o1', '#own-o2', '#own-o3'].map((id) => $input(id).value.trim());
    const why = $area('#own-why').value.trim();
    const expression = $input('#own-expr').value.trim();
    const places = Number($input('#own-dp').value);
    if (prompt.length < 10) return ownError('The question needs at least 10 characters.');
    if (options.some((o) => o.length === 0)) return ownError('Fill in the correct answer and all three wrong answers.');
    if (new Set(options.map((o) => o.toLowerCase())).size !== 4) return ownError('The four answers must all be different.');
    if (why.length < 10) return ownError('Write the working so students can learn from it.');
    if (!Number.isInteger(places) || places < 0 || places > 6) return ownError('Decimal places must be a whole number from 0 to 6.');
    ownError('');
    const submit = $button('#own-submit');
    submit.disabled = true;
    const result = await Api.addDraft({
      topicId: current.topicId,
      difficulty: Number($select('#own-difficulty').value),
      prompt,
      options,
      explanation: why,
      ...(expression ? { numeric: { expression, decimalPlaces: places } } : {}),
    });
    submit.disabled = false;
    if (!result.ok) {
      if (result.error.code === 'unauthorized') Shell.redirectToLogin();
      else ownError(result.error.message);
      return;
    }
    $form('#own-form').reset();
    Shell.toast('Added. It is waiting for your decision.');
    tab = 'pending';
    page = 1;
    await afterChange();
  }

  /* ======================================================================
     Start
     ====================================================================== */

  /** @param {HTMLSelectElement} select @param {Named[]} items */
  function fill(select, items) {
    select.replaceChildren(...items.map((item) => {
      const option = document.createElement('option');
      option.value = item.id;
      option.textContent = item.name;
      return option;
    }));
  }

  async function start() {
    say('');
    if (CONFIG.useMock) {
      showError('The question bank needs the live server. Set useMock to false in config.js and sign in with a teacher account.', () => undefined);
      $button('#retry').hidden = true;
      return;
    }
    const user = await Shell.loadUser();
    if (!user.ok) {
      fatal(user.error.code === 'unauthorized' ? { code: 'unauthorized', message: user.error.message } : { code: 'server', message: user.error.message }, () => void start());
      return;
    }
    Shell.setUser(user.data.name);
    if (user.data.role === 'student') {
      show('blocked');
      return;
    }
    const curriculum = await Api.curriculum();
    if (!curriculum.ok) {
      fatal(curriculum.error, () => void start());
      return;
    }
    fill($select('#pick-subject'), curriculum.data.subjects);
    fill($select('#pick-level'), curriculum.data.levels);
    ready = true;
    show('content');
    await loadTopics();
  }

  function boot() {
    if (Scene) {
      Scene.initParallax();
      const canvas = $el('#bg-canvas');
      if (canvas instanceof HTMLCanvasElement) Scene.initBackground(canvas);
    }
    Shell.mount({ current: 'questions' });
    $select('#pick-subject').addEventListener('change', () => {
      current = null;
      $el('#add').hidden = true;
      void loadTopics();
    });
    $select('#pick-level').addEventListener('change', () => {
      current = null;
      $el('#add').hidden = true;
      void loadTopics();
    });
    $button('#gen-go').addEventListener('click', () => void generate());
    $form('#own-form').addEventListener('submit', (event) => {
      event.preventDefault();
      void addOwn();
    });
    $button('#prev').addEventListener('click', () => {
      page = Math.max(1, page - 1);
      void loadDrafts();
    });
    $button('#next').addEventListener('click', () => {
      page += 1;
      void loadDrafts();
    });
    $button('#retry').addEventListener('click', () => retry());
    document.body.classList.remove('is-booting');
    void start();
  }

  boot();
})();
