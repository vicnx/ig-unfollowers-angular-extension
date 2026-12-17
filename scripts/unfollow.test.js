const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const script = fs.readFileSync(path.join(__dirname, '../public/content.js'), 'utf8');

async function simulate(body, status = 200, userId = '123', token = true) {
  let receive, reply;
  const calls = [];
  const frame = { postMessage: value => { reply = value; } };
  const origin = 'chrome-extension://test';
  vm.runInNewContext(script, {
    document: {
      cookie: 'ds_user_id=42; csrftoken=test',
      documentElement: { innerHTML: token ? '"DTSGInitialData",[],{"token":"ab"}' : '' },
      getElementById: () => null,
      createElement: () => ({ contentWindow: frame, addEventListener() {} }),
      body: { appendChild() {} },
    },
    chrome: { runtime: { getURL: name => origin + '/' + name } },
    window: { addEventListener: (_, listener) => { receive = listener; } },
    sessionStorage: { getItem: () => null },
    URLSearchParams, AbortSignal,
    fetch: async (url, options) => {
      calls.push({ url, options });
      return new Response(body, { status });
    },
  });
  const data = { type: 'IU_API_REQUEST', action: 'IU_UNFOLLOW_USER', payload: { userId }, requestId: 1 };
  await receive({ source: frame, origin, data });
  return { calls, reply };
}

test('single authenticated POST, prefixed JSON', async () => {
  const { calls, reply } = await simulate('for (;;);{"status":"ok","friendship_status":{"following":false}}');
  assert.equal(reply.success, true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://www.instagram.com/api/v1/friendships/destroy/123/');
  const { options } = calls[0];
  assert.equal(options.method, 'POST');
  assert.equal(options.headers['X-CSRFToken'], 'test');
  const body = new URLSearchParams(options.body);
  assert.equal(body.get('user_id'), '123');
  assert.equal(body.get('jazoest'), '2195');
});

for (const [status, body, expected] of [
  [200, '<html>', /HTTP 200/],
  [200, '{"status":"fail","message":"feedback_required"}', /limitado/],
  [200, '{"status":"ok","friendship_status":{"following":true}}', /perfil/],
  [403, '{}', /HTTP 403/],
  [404, '', /HTTP 404/],
  [429, '', /limitado/],
]) {
  test('reject ' + status + ' ' + body, async () => {
    const { reply, calls } = await simulate(body, status);
    assert.equal(reply.success, false);
    assert.match(reply.error, expected);
    assert.equal(calls.length, 1);
  });
}

test('no POST with invalid ID or missing session data', async () => {
  for (const id of ['../', '123']) {
    const { reply, calls } = await simulate('', 200, id, false);
    assert.equal(reply.success, false);
    assert.ok(calls.every(call => call.options.method !== 'POST'));
  }
});

