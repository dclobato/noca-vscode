const { test } = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { ArenaClient, ArenaError } = require('../out/api-client');
const { TOKEN, SUBMISSION_ID, mockArena, source } = require('./mock-arena.cjs');
const server = 'https://arena.example/training';
const credential = { server, token: TOKEN, expiresAt: null };
const filename = 'submission-3fafeb4a.c';
const fallback = 'submission-3fafeb4a.txt';
const headers = { 'Content-Type': 'text/plain; charset=utf-8', 'Content-Disposition': `attachment; filename="${filename}"` };
const response = (value, override = {}) => new Response(value, { headers: { ...headers, ...override } });
const OPEN = 'Open as unsaved document';
const SAVE = 'Save original source to a new file';

test('original UTF-8 source is independent of profile and verdict capabilities', async () => {
  const mock = mockArena({ prefix: '/training', capabilities: ['submissions:source'] });
  const client = new ArenaClient(server, async () => credential, mock.transport);
  const result = await client.getSubmissionSource(SUBMISSION_ID.toUpperCase());
  assert.equal(result.text, source);
  assert.deepEqual(Buffer.from(result.bytes), Buffer.from(source));
  assert.equal(result.filename, filename);
  assert.equal(mock.calls[0].url, server + '/api/v1/submissions/' + SUBMISSION_ID + '/source');
  assert.equal(mock.calls[0].options.headers.Authorization, 'Bearer ' + TOKEN);
  await assert.rejects(client.getSubmission(SUBMISSION_ID), error => error.status === 403);
  await assert.rejects(client.getProfile(), error => error.status === 403);
  const verdictOnly = mockArena({ prefix: '/training', capabilities: ['submissions:verdict'] });
  const restricted = new ArenaClient(server, async () => credential, verdictOnly.transport);
  await assert.rejects(restricted.getSubmissionSource(SUBMISSION_ID), error => error.status === 403);
  await restricted.getSubmission(SUBMISSION_ID);
  assert.equal(verdictOnly.calls.length, 2);
});

test('preserves BOM, CRLF, mixed and trailing line endings, empty text and UTF-8 exactly', async () => {
  for (const text of ['', '\uFEFFá😀\r\n\nfoo\r', 'a\n\n', 'x\r\ny', 'no final newline']) {
    const client = new ArenaClient(server, async () => credential, async () => response(Buffer.from(text)));
    const result = await client.getSubmissionSource(SUBMISSION_ID);
    assert.equal(result.text, text);
    assert.deepEqual(Buffer.from(result.bytes), Buffer.from(text));
  }
});

test('rejects unsafe or noncanonical attachment names using the UUID-bound .txt fallback', async () => {
  for (const name of ['../a.c', '/tmp/x.c', 'C:\\code.c', 'submission-3fafeb4a.c/other', 'submission-3fafeb4a.c.exe',
    'submission-0badface.c', 'submission-3fafeb4a.%2f', 'submission-3fafeb4a.ç', 'submission-3fafeb4a.exe\"; filename="x',
    'submission-3fafeb4a.exe', 'submission-3fafeb4a.BAT', 'submission-3fafeb4a.ps1', 'submission-3fafeb4a.vbs']) {
    const client = new ArenaClient(server, async () => credential, async () => response('x', {
      'Content-Disposition': `attachment; filename="${name}"`
    }));
    assert.equal((await client.getSubmissionSource(SUBMISSION_ID)).filename, fallback);
  }
  const missing = new ArenaClient(server, async () => credential, async () => new Response('x', { headers: { 'Content-Type': headers['Content-Type'] } }));
  assert.equal((await missing.getSubmissionSource(SUBMISSION_ID)).filename, fallback);
  const uppercase = new ArenaClient(server, async () => credential, async () => response('x', { 'Content-Disposition': 'attachment; filename="submission-3fafeb4a.C"' }));
  assert.equal((await uppercase.getSubmissionSource(SUBMISSION_ID)).filename, 'submission-3fafeb4a.C');
  const canonical = new ArenaClient(server, async () => credential, async () => response('x', { 'Content-Disposition': 'attachment; filename="submission-3fafeb4a.f90"' }));
  assert.equal((await canonical.getSubmissionSource(SUBMISSION_ID)).filename, 'submission-3fafeb4a.f90');
});

test('rejects invalid UUID, unsafe response formats and HTTP errors without echoing private bodies', async () => {
  for (const status of [401,403,404,422,429,503]) {
    let calls = 0;
    const client = new ArenaClient(server, async () => credential, async () => {
      calls++; return new Response(TOKEN, { status, headers: { 'Retry-After': '13' } });
    });
    await assert.rejects(client.getSubmissionSource(SUBMISSION_ID), error => error instanceof ArenaError &&
      error.status === status && error.retryAfter === '13' && !error.message.includes(TOKEN));
    await assert.rejects(client.getSubmissionSource('../users/me'), ArenaError);
    assert.equal(calls, 1);
  }
  for (const make of [() => Response.json({ source }), () => response(Buffer.from([0xc3, 0x28])),
    () => response(source, { 'Content-Type': 'text/plain; charset=latin1' }),
    () => response(source, { 'Content-Type': 'text/plain' }),
    () => response(source, { 'Content-Length': String(20 * 1024 * 1024) }),
    () => new Response(source, { status: 206, headers }),
    () => new Response(new Uint8Array(16 * 1024 * 1024 + 1), { headers })]) {
    const client = new ArenaClient(server, async () => credential, async () => make());
    await assert.rejects(client.getSubmissionSource(SUBMISSION_ID), ArenaError);
  }
  const upper = new ArenaClient(server, async () => credential, async () => response(source, { 'Content-Type': 'text/plain; charset=UTF-8' }));
  assert.equal((await upper.getSubmissionSource(SUBMISSION_ID)).text, source);
  const broken = new ArenaClient(server, async () => credential, async () =>
    new Response(new ReadableStream({ start(controller) { controller.error(new Error(TOKEN)); } }), { headers }));
  await assert.rejects(broken.getSubmissionSource(SUBMISSION_ID), error =>
    /download.*connection or timeout/.test(error.message) && !error.message.includes(TOKEN));
  const malformed = new ArenaClient(server, async () => credential, async () => response(Buffer.from([0xff])));
  await assert.rejects(malformed.getSubmissionSource(SUBMISSION_ID), /UTF-8/);
});

test('source flow opens exact untitled text, writes exact bytes only to a chosen new path, and honors cancellation and credential changes', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'noca-source-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  let current = credential;
  let configured = server;
  let choice = OPEN, target, input = SUBMISSION_ID, cancel = false, warningChoice;
  let content = source, existing = false, duringSave, duringResponse, duringOpen;
  let shown = [], warnings = [], notices = [], calls = [], saveNames = [], opened = 0;
  let clock = Date.now();
  const fake = {
    ProgressLocation: { Notification: 1 },
    Uri: { file: fsPath => ({ scheme: 'file', fsPath }), joinPath: (uri, part) => ({ scheme: 'file', fsPath: path.join(uri.fsPath, part) }) },
    window: {
      showInputBox: async options => { assert.equal(options.validateInput(SUBMISSION_ID), undefined); return input; },
      showQuickPick: async () => choice,
      withProgress: async (options, operation) => {
        assert.equal(options.cancellable, true);
        return operation({}, { isCancellationRequested: cancel, onCancellationRequested: () => ({ dispose() {} }) });
      },
      showTextDocument: async doc => { shown.push(doc.getText()); },
      showSaveDialog: async opts => { saveNames.push(path.basename(opts.defaultUri.fsPath)); await duringSave?.(); return target; },
      showWarningMessage: async (message, ...choices) => {
        warnings.push(message);
        if (choices.length) { assert.equal(choices[0].modal, true); assert.equal(choices[1], SAVE); return warningChoice; }
      },
      showInformationMessage: async message => { notices.push(message); }
    },
    workspace: { openTextDocument: async options => {
      opened++; await duringOpen?.();
      return { getText: () => existing ? options.content.replace(/\r\n/g, '\n') : options.content };
    } }
  };
  const load = Module._load;
  let SubmissionSources;
  try {
    Module._load = function(name, ...args) { return name === 'vscode' ? fake : load.call(this, name, ...args); };
    ({ SubmissionSources } = require('../out/submission-source'));
  } finally { Module._load = load; }
  const flow = new SubmissionSources(() => configured, async () => current, () => clock);
  const fetch = global.fetch;
  global.fetch = async (url, options) => {
    calls.push(url); assert.equal(options.headers.Authorization, 'Bearer ' + TOKEN);
    const result = await duringResponse?.(options);
    return result ?? response(Buffer.from(content));
  };
  try {
    await flow.retrieve();
    assert.deepEqual(shown, [source]);
    assert.equal(calls.length, 1);
    assert.equal(opened, 1);
    assert.equal(saveNames.length, 0);
    choice = SAVE;
    const dest = path.join(dir, 'own.c');
    target = fake.Uri.file(dest);
    content = '\uFEFFá\n\r\nno final newline';
    await flow.retrieve(SUBMISSION_ID, credential);
    assert.deepEqual(await fs.readFile(dest), Buffer.from(content));
    assert.equal(saveNames.at(-1), filename);
    assert.equal(notices.length, 1);
    content = 'do not replace';
    await flow.retrieve(SUBMISSION_ID);
    assert.equal(notices.length, 1);
    assert.match(warnings.at(-1), /not overwritten/);
    assert.deepEqual(await fs.readFile(dest), Buffer.from('\uFEFFá\n\r\nno final newline'));
    const linked = path.join(dir, 'link.c');
    let linkedCreated = false;
    try { await fs.symlink(dest, linked); linkedCreated = true; }
    catch (error) {
      if (process.platform !== 'win32' || error.code !== 'EPERM') throw error;
      t.diagnostic('Skipping symlink assertion: Windows does not grant symlink privilege.');
    }
    if (linkedCreated) {
      target = fake.Uri.file(linked);
      await flow.retrieve(SUBMISSION_ID);
      assert.match(warnings.at(-1), /not overwritten/);
    }
    assert.deepEqual(await fs.readFile(dest), Buffer.from('\uFEFFá\n\r\nno final newline'));
    // Simulate ENOSPC after the destination has been created and partly written.
    const originalOpen = fs.open;
    target = fake.Uri.file(path.join(dir, 'partial.c'));
    fs.open = async (...args) => {
      const handle = await originalOpen(...args);
      const originalWrite = handle.writeFile.bind(handle);
      handle.writeFile = async bytes => { await originalWrite(bytes.subarray(0, 2)); throw Object.assign(new Error('disk full'), { code: 'ENOSPC' }); };
      return handle;
    };
    try { await flow.retrieve(SUBMISSION_ID); }
    finally { fs.open = originalOpen; }
    await assert.rejects(fs.stat(target.fsPath), { code: 'ENOENT' });
    assert.match(warnings.at(-1), /Could not save the source/);
    choice = OPEN;
    warningChoice = SAVE;
    for (const [i, raw] of ['a\r\nb\n', 'a\rb', '\uFEFFa'].entries()) {
      target = fake.Uri.file(path.join(dir, 'exact-' + i + '.c'));
      content = raw;
      await flow.retrieve(SUBMISSION_ID);
      assert.equal(opened, 1); // skip the editor for mixed endings, bare CR and BOM
      assert.deepEqual(await fs.readFile(target.fsPath), Buffer.from(content));
    }
    content = 'uniform\r\n'; existing = true;
    target = fake.Uri.file(path.join(dir, 'normalized.c'));
    await flow.retrieve(SUBMISSION_ID);
    assert.equal(opened, 2);
    assert.deepEqual(shown, [source, 'uniform\n']); // no invisible dirty model
    assert.deepEqual(await fs.readFile(target.fsPath), Buffer.from(content));
    existing = false;
    // After final credential validation, native editor creation is the explicit
    // handoff. A reset inside that operation must not leave an invisible model.
    content = 'explicit handoff';
    duringOpen = () => { current = undefined; flow.reset(); };
    await flow.retrieve(SUBMISSION_ID);
    assert.equal(shown.at(-1), content);
    current = credential;
    duringOpen = undefined;
    const shownBeforeCancellation = shown.slice();
    const before = calls.length;
    cancel = true;
    await flow.retrieve(SUBMISSION_ID);
    cancel = false;
    input = 'bad uuid';
    await flow.retrieve();
    input = SUBMISSION_ID;
    choice = undefined;
    await flow.retrieve();
    choice = OPEN;
    configured = 'https://other.example';
    await flow.retrieve(SUBMISSION_ID, credential);
    configured = server;
    assert.equal(calls.length, before);
    duringResponse = options => { flow.reset(); assert.equal(options.signal.aborted, true); };
    await flow.retrieve(SUBMISSION_ID);
    assert.deepEqual(shown, shownBeforeCancellation);
    duringResponse = undefined;
    choice = SAVE;
    target = fake.Uri.file(path.join(dir, 'stale.c'));
    duringSave = () => { current = undefined; flow.reset(); };
    await flow.retrieve(SUBMISSION_ID);
    await assert.rejects(fs.stat(target.fsPath), { code: 'ENOENT' });
    current = credential;
    duringSave = undefined;
    choice = OPEN;
    for (const [status, message] of [[401, /Token rejected/], [404, /not found or not accessible/], [422, /rejected the request/]]) {
      duringResponse = () => new Response(TOKEN, { status });
      await flow.retrieve(SUBMISSION_ID);
      assert.match(warnings.at(-1), message);
      assert.ok(!warnings.at(-1).includes(TOKEN));
    }
    duringResponse = () => new Response(TOKEN, { status: 403 });
    await flow.retrieve(SUBMISSION_ID);
    assert.match(warnings.at(-1), /submissions:source/);
    assert.ok(!warnings.at(-1).includes(TOKEN));
    duringResponse = () => new Response(TOKEN, { status: 429, headers: { 'Retry-After': '17' } });
    await flow.retrieve(SUBMISSION_ID);
    assert.match(warnings.at(-1), /17 seconds/);
    const rateCount = calls.length;
    await flow.retrieve(SUBMISSION_ID);
    assert.equal(calls.length, rateCount);
    clock += 17000;
    duringResponse = () => new Response(TOKEN, { status: 503, headers: { 'Retry-After': '999999999999' } });
    await flow.retrieve(SUBMISSION_ID);
    assert.match(warnings.at(-1), /3600 seconds/);
    clock += 3600000;
    duringResponse = () => new Response(TOKEN, { status: 503, headers: { 'Retry-After': new Date(clock + 20000).toUTCString() } });
    await flow.retrieve(SUBMISSION_ID);
    assert.match(warnings.at(-1), /20 seconds/);
    clock += 20000;
    // Requests cannot pile up; a second invocation gives immediate feedback.
    let release, started;
    const ready = new Promise(resolve => { started = resolve; });
    duringResponse = () => new Promise(resolve => { release = resolve; started(); });
    const pending = flow.retrieve(SUBMISSION_ID);
    await ready;
    await flow.retrieve(SUBMISSION_ID);
    assert.match(warnings.at(-1), /already in progress/);
    release(response('previous pending'));
    await pending;
    assert.equal(shown.at(-1), 'previous pending');
    // A finite local retention timer aborts an in-flight transport.
    current = { ...credential, expiresAt: clock + 25 };
    duringResponse = async options => {
      await new Promise(resolve => { options.signal.addEventListener('abort', resolve, { once: true }); });
      assert.equal(options.signal.aborted, true);
      return response('expired response');
    };
    await flow.retrieve(SUBMISSION_ID);
    assert.equal(shown.at(-1), 'previous pending');
    current = credential;
    duringResponse = undefined;
    choice = OPEN;
    content = 'x';
    await flow.retrieve(SUBMISSION_ID);
    assert.equal(shown.at(-1), 'x');
  } finally { flow.dispose(); global.fetch = fetch; }
});
