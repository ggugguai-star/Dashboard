import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {newOAuthState, parseGoogleClient, chooseGoogleClient} from './js/google-client.js';
import {getAuthUrl, exchangeCodeForTokens, getValidAccessToken} from './google-api.js';

// Generated stand-ins only. No OS account, token file or network.
const client = {
  client_id: newOAuthState() + '.apps.googleusercontent.com',
  client_secret: newOAuthState()
};
const file = JSON.stringify({installed: {...client, token_uri: 'https://invalid.example/'}});

test('desktop JSON accepts only the required pair and never overrides OAuth destinations', async () => {
  assert.deepEqual(parseGoogleClient('\ufeff' + file), client);
  for (const bad of ['{', '{}', JSON.stringify({web: client}), JSON.stringify({installed: {...client, client_id: 'wrong'}})]) {
    assert.throws(() => parseGoogleClient(bad), /데스크톱 앱/);
  }
  const state = newOAuthState();
  assert.match(state, /^[a-f0-9]{64}$/);
  assert.notEqual(state, newOAuthState());
  const url = new URL(getAuthUrl(client, state));
  assert.equal(url.origin, 'https://accounts.google.com');
  assert.equal(url.searchParams.get('state'), state);
  assert.equal(url.searchParams.get('redirect_uri'), 'http://127.0.0.1:59123');
  assert.equal(url.href.includes(client.client_secret), false);
  const source = await readFile(new URL('google-api.js', import.meta.url), 'utf8');
  assert.equal(/\bOAUTH\.client|[a-z0-9-]+\.apps\.googleusercontent\.com/i.test(source), false);
});

test('first setup, token exchange, refresh and legacy token compatibility', async t => {
  let savedClient, tokens, lastForm, loads = 0;
  const original = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = original;
    delete globalThis.window;
    delete globalThis.document;
  });
  globalThis.window = {__TAURI__: {core: {invoke: async (cmd,args) => {
    if (cmd === 'google_client_save') { savedClient = args.client; return; }
    if (cmd === 'google_client_load') { loads++; return savedClient; }
    if (cmd === 'token_secure_save') { tokens = JSON.parse(args.payload); return args.payload; }
    if (cmd === 'token_secure_load') return JSON.stringify(tokens);
    throw Error('Unexpected IPC');
  }}}};
  globalThis.document = {createElement() {
    const picker = new EventTarget();
    picker.files = [new File([file], '데스크톱.json')];
    picker.showPicker = () => picker.dispatchEvent(new Event('change'));
    return picker;
  }};
  globalThis.fetch = async (url, {body}) => {
    assert.equal(url, 'https://oauth2.googleapis.com/token');
    lastForm = body;
    return Response.json({access_token: 'synthetic', refresh_token: 'synthetic-refresh'});
  };
  assert.deepEqual(await chooseGoogleClient(), client);
  assert.deepEqual(savedClient, client);
  assert.deepEqual(await exchangeCodeForTokens('synthetic-code', client), {success:true});
  assert.equal(lastForm.get('client_secret'), client.client_secret);
  assert.equal('client_secret' in tokens, false);
  assert.equal('client_id' in tokens, false);
  tokens.expiry_date = 1;
  assert.equal(await getValidAccessToken(), 'synthetic');
  assert.equal(lastForm.get('grant_type'), 'refresh_token');
  assert.equal(loads, 1);
  const previous = newOAuthState();
  tokens = {...tokens, ...client, client_secret: previous, expiry_date: 1};
  assert.equal(await getValidAccessToken(), 'synthetic');
  assert.equal(lastForm.get('client_secret'), previous);
  assert.equal(loads, 1);
  globalThis.fetch = async () => { throw Error(previous); };
  const failure = await exchangeCodeForTokens('synthetic-code', client);
  assert.ok(failure.error && !failure.error.includes(previous));
});
