import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import * as oidc from 'openid-client';

const flowCookie = '__Host-santa-flow';
const sessionCookie = '__Host-santa-session';
const page = '/participant.html';
const tokenPattern = /^[a-f0-9]{64}$/;
const hash = value => createHash('sha256').update(value).digest('hex');
const cookie = (name, value, age) =>
  name + '=' + value + '; Max-Age=' + age + '; Path=/; Secure; HttpOnly; SameSite=Lax';

let discovery;
function provider(issuer, id, secret) {
  discovery ??= oidc.discovery(issuer, id, secret).then(config => {
    oidc.enableNonRepudiationChecks(config);
    return config;
  }).catch(error => {
    discovery = undefined;
    throw error;
  });
  return discovery;
}

function readFlow(value, secret) {
  const [encoded, signature, extra] = (value ?? '').split('.');
  if (extra !== undefined || !encoded || !tokenPattern.test(signature ?? '')) return null;
  const expected = createHmac('sha256', secret).update(encoded).digest();
  if (!timingSafeEqual(expected, Buffer.from(signature, 'hex'))) return null;
  const flow = JSON.parse(Buffer.from(encoded, 'base64url').toString());
  return flow.expires > Date.now() ? flow : null;
}

async function rpc(name, args) {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const response = await fetch(new URL('/rest/v1/rpc/' + name, process.env.SUPABASE_URL), {
    method: 'POST',
    headers: { apikey: key, Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
    body: JSON.stringify(args),
    signal: AbortSignal.timeout(10000)
  });
  if (!response.ok) throw new Error('Participant storage unavailable');
  return response.json();
}

export async function participantHandler(req, res, forcedOperation) {
  const send = (status, body) => {
    res.statusCode = status;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify(body));
  };
  const redirect = location => {
    res.statusCode = 303;
    res.setHeader('Location', location);
    res.end();
  };
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('Referrer-Policy', 'no-referrer');
  if (process.env.SANTA_PARTICIPANTS_ENABLED !== 'true') return send(503, { error: 'closed' });

  let operation;
  try {
    const origin = new URL(process.env.SANTA_ORIGIN).origin;
    const issuer = new URL(process.env.TRUTH_ISSUER);
    const { TRUTH_CLIENT_ID: id, TRUTH_CLIENT_SECRET: secret, SANTA_FLOW_SECRET: flowSecret } = process.env;
    if (!origin.startsWith('https://') || issuer.protocol !== 'https:' || !id || !secret ||
        !tokenPattern.test(flowSecret ?? '') || !process.env.SUPABASE_SERVICE_ROLE_KEY) {
      throw new Error('Missing participant configuration');
    }
    const url = new URL(req.url, origin);
    operation = forcedOperation ?? url.searchParams.get('action') ?? 'me';
    const post = operation === 'reveal' || operation === 'logout';
    if (req.method !== (post ? 'POST' : 'GET')) return send(405, { error: 'method' });
    if (post && req.headers.origin !== origin) return send(403, { error: 'origin' });

    const cookies = new Map((req.headers.cookie ?? '').split(/;\s*/).map(part => part.split('=')));
    const session = cookies.get(sessionCookie);
    const callback = origin + '/api/truth-callback';
    if (operation === 'login') {
      const config = await provider(issuer, id, secret);
      const flow = {
        verifier: oidc.randomPKCECodeVerifier(),
        state: oidc.randomState(),
        nonce: oidc.randomNonce(),
        expires: Date.now() + 600000
      };
      const encoded = Buffer.from(JSON.stringify(flow)).toString('base64url');
      const signature = createHmac('sha256', flowSecret).update(encoded).digest('hex');
      res.setHeader('Set-Cookie', cookie(flowCookie, encoded + '.' + signature, 600));
      return redirect(oidc.buildAuthorizationUrl(config, {
        redirect_uri: callback, scope: 'openid', state: flow.state, nonce: flow.nonce,
        code_challenge: await oidc.calculatePKCECodeChallenge(flow.verifier),
        code_challenge_method: 'S256'
      }).href);
    }
    if (operation === 'callback' && forcedOperation) {
      res.setHeader('Set-Cookie', cookie(flowCookie, '', 0));
      const flow = readFlow(cookies.get(flowCookie), flowSecret);
      if (!flow) return redirect(page + '?error=signin');
      const config = await provider(issuer, id, secret);
      const tokens = await oidc.authorizationCodeGrant(config, new URL(callback + url.search), {
        pkceCodeVerifier: flow.verifier, expectedState: flow.state, expectedNonce: flow.nonce,
        idTokenExpected: true
      });
      const claims = tokens.claims();
      if (!claims?.sub) return redirect(page + '?error=signin');
      const newSession = randomBytes(32).toString('hex');
      if (tokenPattern.test(session ?? '')) {
        await rpc('santa_truth_participant', { operation: 'logout', session_hash: hash(session) });
      }
      const linked = await rpc('santa_truth_session_open', {
        identity_issuer: claims.iss, identity_subject: claims.sub, session_hash: hash(newSession)
      });
      res.setHeader('Set-Cookie', [cookie(flowCookie, '', 0), cookie(sessionCookie, linked ? newSession : '', linked ? 7200 : 0)]);
      return redirect(page + (linked ? '' : '?error=unlinked'));
    }
    if (!['me', 'reveal', 'logout'].includes(operation)) return send(404, { error: 'unknown' });
    if (!tokenPattern.test(session ?? '')) return send(401, { error: 'signin' });
    const args = { operation, session_hash: hash(session) };
    if (operation === 'reveal') {
      const retryKey = req.headers['x-reveal-key'];
      if (typeof retryKey !== 'string' || !tokenPattern.test(retryKey)) return send(400, { error: 'invalid' });
      args.retry_hash = hash(session + ':' + retryKey);
    }
    const result = await rpc('santa_truth_participant', args);
    if (!result) return send(401, { error: 'signin' });
    if (operation === 'logout') res.setHeader('Set-Cookie', cookie(sessionCookie, '', 0));
    return send(result.error === 'closed' ? 409 : 200, result);
  } catch {
    if (operation === 'callback') return redirect(page + '?error=signin');
    return send(503, { error: 'unavailable' });
  }
}

export default function handler(req, res) { return participantHandler(req, res); }
