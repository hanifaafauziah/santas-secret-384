import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import * as oidc from 'openid-client';

const flowCookie = '__Host-santa-flow';
const productionSessionCookie = '__Host-santa-session';
const demoSessionCookie = '__Host-santa-demo-session';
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
  const headers = { apikey: key, 'Content-Type': 'application/json' };
  if (!key.startsWith('sb_secret_')) headers.Authorization = 'Bearer ' + key;
  const response = await fetch(new URL('/rest/v1/rpc/' + name, process.env.SUPABASE_URL), {
    method: 'POST',
    headers,
    body: JSON.stringify(args),
    signal: AbortSignal.timeout(10000)
  });
  if (!response.ok) {
    const error = new Error('Participant storage unavailable');
    error.safeStatus = response.status;
    throw error;
  }
  return response.json();
}

const validEmail = value => typeof value === 'string' && value.length <= 254 && /^[^\s@]+@[^\s@.]+(?:\.[^\s@.]+)+$/.test(value);

export function normalizeEmail(value) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return validEmail(trimmed) ? trimmed : null;
}

export function parseSerdikFromName(value) {
  if (typeof value !== 'string') return null;
  const match = value.trim().match(/^serdik\s+([0-9]{1,12})$/i);
  return match ? parseSerdikClaim(match[1]) : null;
}

export function parseSerdikClaim(value) {
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  const normalized = String(value).trim();
  return /^[0-9]{1,12}$/.test(normalized) ? normalized.replace(/^0+(?=[0-9])/, '') : null;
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
  let operation, demo = false, page = '/participant.html', stage = 'configuration';
  function diagnostic(reason, error) {
    const allowed = ['invalid_client','invalid_grant','invalid_request','access_denied','unauthorized_client','unsupported_grant_type','server_error','temporarily_unavailable','OAUTH_INVALID_RESPONSE','OAUTH_JWT_CLAIM_COMPARISON','OAUTH_JWT_TIMESTAMP_CHECK','OAUTH_UNSUPPORTED_OPERATION','OAUTH_JWT_INVALID','OAUTH_RESPONSE_IS_NOT_CONFORM','OAUTH_AUTHORIZATION_RESPONSE_ERROR','OAUTH_RESPONSE_BODY_ERROR','ERR_JOSE_ALG_NOT_ALLOWED','ERR_JWS_SIGNATURE_VERIFICATION_FAILED','ERR_JWKS_NO_MATCHING_KEY'];
    const code = [error?.error,error?.code,error?.cause?.code].find(v=>allowed.includes(v)) || 'unspecified';
    console.warn(JSON.stringify({event:'truth_sso_failure',mode:demo?'demo':'production',stage,reason,code,httpStatus:Number.isInteger(error?.safeStatus)?error.safeStatus:undefined}));
  }
  const enabled = isDemo => isDemo ? process.env.SANTA_DEMO_ENABLED === 'true' : process.env.SANTA_PARTICIPANTS_ENABLED === 'true';
  try {
    const origin = new URL(process.env.SANTA_ORIGIN).origin;
    const url = new URL(req.url, origin);
    operation = forcedOperation ?? url.searchParams.get('action') ?? 'me';
    demo = url.searchParams.get('mode') === 'demo';
    const cookies = new Map((req.headers.cookie ?? '').split(/;\s*/).map(part => part.split('=')));
    let flow;
    if (operation === 'callback' && forcedOperation) {
      stage = 'flow_cookie';
      flow = readFlow(cookies.get(flowCookie), process.env.SANTA_FLOW_SECRET ?? '');
      if (!flow || !['demo','production'].includes(flow.mode)) {
        diagnostic(cookies.has(flowCookie)?'invalid_or_expired':'missing');
        return redirect(process.env.SANTA_PARTICIPANTS_ENABLED !== 'true' && process.env.SANTA_DEMO_ENABLED === 'true' ? '/truth-demo.html?error=flow_expired' : '/participant.html?error=flow_expired');
      }
      demo = flow.mode === 'demo';
    }
    page = demo ? '/truth-demo.html' : '/participant.html';
    if (!enabled(demo)) return send(503, { error: 'closed' });
    const sessionCookie = demo ? demoSessionCookie : productionSessionCookie;
    const participantRpc = demo ? 'santa_truth_demo_participant' : 'santa_truth_audit_participant';
    const loginRpc = demo ? 'santa_truth_demo_login' : 'santa_truth_audit_login';
    const issuer = new URL(process.env.TRUTH_ISSUER);
    const { TRUTH_CLIENT_ID: id, TRUTH_CLIENT_SECRET: secret, SANTA_FLOW_SECRET: flowSecret } = process.env;
    const storage = new URL(process.env.SUPABASE_URL);
    if (!origin.startsWith('https://') || issuer.protocol !== 'https:' || storage.protocol !== 'https:' || !id || !secret ||
        !tokenPattern.test(flowSecret ?? '') || !process.env.SUPABASE_SERVICE_ROLE_KEY) {
      throw new Error('Missing participant configuration');
    }
    const post = ['lookup', 'reveal', 'logout'].includes(operation);
    if (req.method !== (post ? 'POST' : 'GET')) return send(405, { error: 'method' });
    if (post && req.headers.origin !== origin) return send(403, { error: 'origin' });

    const session = cookies.get(sessionCookie);
    const callback = origin + '/api/truth-callback';
    if (operation === 'login') {
      if (demo) {
        stage = 'storage_probe';
        await rpc(participantRpc, { operation: 'me', session_hash: hash(randomBytes(32).toString('hex')) });
      }
      stage = 'discovery';
      const config = await provider(issuer, id, secret);
      const flow = {
        mode: demo ? 'demo' : 'production',
        verifier: oidc.randomPKCECodeVerifier(),
        state: oidc.randomState(),
        nonce: oidc.randomNonce(),
        expires: Date.now() + 600000
      };
      const encoded = Buffer.from(JSON.stringify(flow)).toString('base64url');
      const signature = createHmac('sha256', flowSecret).update(encoded).digest('hex');
      res.setHeader('Set-Cookie', cookie(flowCookie, encoded + '.' + signature, 600));
      return redirect(oidc.buildAuthorizationUrl(config, {
        redirect_uri: callback, scope: 'openid profile email', state: flow.state, nonce: flow.nonce,
        code_challenge: await oidc.calculatePKCECodeChallenge(flow.verifier),
        code_challenge_method: 'S256'
      }).href);
    }
    if (operation === 'callback' && forcedOperation) {
      res.setHeader('Set-Cookie', cookie(flowCookie, '', 0));
      if (!flow) return redirect(page + '?error=signin');
      stage = 'discovery';
      const config = await provider(issuer, id, secret);
      stage = 'token_exchange';
      const tokens = await oidc.authorizationCodeGrant(config, new URL(callback + url.search), {
        pkceCodeVerifier: flow.verifier, expectedState: flow.state, expectedNonce: flow.nonce,
        idTokenExpected: true
      });
      const claims = tokens.claims();
      stage = 'identity_claims';
      if (!claims?.sub || !claims.iss) { diagnostic('missing_subject_or_issuer'); return redirect(page + '?error=identity'); }
      // The signed ID token or subject-bound UserInfo supplies the registered email and profile name/serdik.
      let email = normalizeEmail(claims.email);
      let nosis = parseSerdikFromName(claims.name ?? claims.given_name) ?? parseSerdikClaim(claims.no_serdik);
      if (!email || !nosis) {
        try {
          const info = await oidc.fetchUserInfo(config, tokens.access_token, claims.sub);
          email ??= normalizeEmail(info.email);
          nosis ??= parseSerdikFromName(info.name ?? info.given_name) ?? parseSerdikClaim(info.no_serdik);
        } catch (error) { diagnostic('userinfo_failed',error); return redirect(page + '?error=identity'); }
      }
      if (!email) {
        diagnostic('registered_email_missing_or_invalid');
        return redirect(page + '?error=identity');
      }
      if (!demo && !nosis) {
        diagnostic('serdik_claim_missing_or_invalid');
        return redirect(page + '?error=serdik_missing');
      }
      stage = 'session_storage';
      const newSession = randomBytes(32).toString('hex');
      if (tokenPattern.test(session ?? '')) {
        await rpc(participantRpc, { operation: 'logout', session_hash: hash(session) });
      }
      const linked = await rpc(loginRpc, {
        identity_issuer: claims.iss, identity_subject: claims.sub, identity_email: email.toLowerCase(), session_hash: hash(newSession), identity_nosis: nosis
      });
      res.setHeader('Set-Cookie', [cookie(flowCookie, '', 0), cookie(sessionCookie, linked ? newSession : '', linked ? 7200 : 0)]);
      return redirect(page + (linked ? '' : '?error=identity'));
    }
    if (!['me', 'lookup', 'reveal', 'logout'].includes(operation)) return send(404, { error: 'unknown' });
    if (!tokenPattern.test(session ?? '')) return send(401, { error: 'signin' });
    const args = { operation, session_hash: hash(session) };
    if (demo && (operation === 'lookup' || operation === 'reveal')) {
      const target = req.headers['x-serdik'];
      if (target !== undefined) {
        if (typeof target !== 'string' || !/^[0-9]{1,12}$/.test(target)) return send(400, { error: 'invalid' });
        args.target_nosis = target;
      }
    }
    if (operation === 'reveal') {
      const retryKey = req.headers['x-reveal-key'];
      if (typeof retryKey !== 'string' || !tokenPattern.test(retryKey)) return send(400, { error: 'invalid' });
      args.retry_key = hash(session + ':' + retryKey);
    }
    const result = await rpc(participantRpc, args);
    if (!result) return send(401, { error: 'signin' });
    if (operation === 'logout') res.setHeader('Set-Cookie', cookie(sessionCookie, '', 0));
    return send(result.error ? (['closed','account_used','already_opened','pairing_invalid'].includes(result.error) ? 409 : 400) : 200, result);
  } catch (error) {
    diagnostic('exception',error);
    const reason = stage === 'storage_probe' || stage === 'session_storage' ? 'storage_error' : stage === 'token_exchange' ? 'token_error' : stage === 'flow_cookie' ? 'flow_expired' : 'unavailable';
    if (operation === 'callback' || operation === 'login') return redirect(page + '?error=' + reason);
    return send(503, { error: 'unavailable' });
  }
}

export default function handler(req, res) { return participantHandler(req, res); }
