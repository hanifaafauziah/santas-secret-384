import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { normalizeEmail, parseSerdikClaim, parseSerdikFromName } from '../api/participant.mjs';

const sha256 = value => createHash('sha256').update(value).digest('hex');

test('parseSerdikFromName extracts digits from Serdik <number> and rejects invalid values', () => {
  assert.equal(parseSerdikFromName('Serdik 322'), '322');
  assert.equal(parseSerdikFromName('Serdik 008'), '008');
  assert.equal(parseSerdikFromName('  serdik   062  '), '062');
  assert.equal(parseSerdikFromName('Admin'), null);
  assert.equal(parseSerdikFromName('Serdik'), null);
  assert.equal(parseSerdikFromName(''), null);
  assert.equal(parseSerdikFromName(null), null);
});

test('normalizeEmail and parseSerdikClaim trim valid values and reject invalid values', () => {
  assert.equal(normalizeEmail('  arvy_muhammad@p3md.sbm-itb.ac.id  '), 'arvy_muhammad@p3md.sbm-itb.ac.id');
  assert.equal(normalizeEmail('   '), null);
  assert.equal(normalizeEmail('not-an-email'), null);
  assert.equal(normalizeEmail(null), null);

  assert.equal(parseSerdikClaim('131'), '131');
  assert.equal(parseSerdikClaim(' 008 '), '008');
  assert.equal(parseSerdikClaim(294), '294');
  assert.equal(parseSerdikClaim('Serdik 294'), null);
  assert.equal(parseSerdikClaim(''), null);
  assert.equal(parseSerdikClaim(null), null);
});

test('truth_serdik_session_binding binds production sessions to own nosis and supports hybrid demo', async () => {
  const db = new PGlite();
  const loadSql = async file => db.exec(await readFile(new URL(`../supabase/${file}`, import.meta.url), 'utf8'));
  const value = async (expr, params = []) => (await db.query(`select ${expr} as v`, params)).rows[0].v;

  await db.exec(`
    create role anon;
    create role authenticated;
    create role service_role;
    create table public.santa_admins(user_id uuid primary key, active boolean not null default true);
    create table public.santa_v2_admin_activity(
      id bigint generated always as identity primary key,
      actor uuid,
      email text,
      action text,
      detail jsonb,
      created_at timestamptz default now(),
      source text
    );
  `);

  for (const file of [
    'personal_v2.sql',
    'one_time_reveal.sql',
    'truth_identity_audit.sql',
    'truth_sso_demo.sql',
    'truth_demo_account_identity.sql',
    'truth_registered_email.sql',
    'truth_multi_serdik_audit.sql',
    'truth_serdik_session_binding.sql'
  ]) {
    if (file === 'one_time_reveal.sql') {
      await db.exec('alter table public.santa_v2_people add column if not exists reveal_retry_hash text, add column if not exists reveal_retry_until timestamptz;');
    }
    await loadSql(file);
  }

  await db.exec(`
    insert into public.santa_v2_people(nosis, name, company, group_name, element_name, class_name)
    values
      ('001', 'Peserta Satu', 'PT A', '1', 'Api', 'A'),
      ('002', 'Peserta Dua', 'PT B', '2', 'Air', 'B'),
      ('8', 'Peserta Delapan', 'PT C', '3', 'Tanah', 'C');
    update public.santa_v2_people
    set recipient = case nosis when '001' then '002' when '002' then '8' else '001' end;
    update public.santa_v2_settings set locked = true, released = true;
  `);

  const sess1 = sha256('session-1');
  const sess8 = sha256('session-8');
  const retry1 = 'a'.repeat(64);

  // Production login rejects missing/invalid nosis
  assert.equal(
    await value('public.santa_truth_audit_login($1, $2, $3, $4, $5)', ['https://auth.example', 'sub-bad', 'bad@example.com', sha256('bad'), null]),
    false
  );
  assert.equal(
    await value('public.santa_truth_audit_login($1, $2, $3, $4, $5)', ['https://auth.example', 'sub-1', 'satu@example.com', sess1, '001']),
    true
  );

  const me1 = await value("public.santa_truth_audit_participant('me', $1)", [sess1]);
  assert.equal(me1.nosis, '001');
  assert.equal(me1.self.name, 'Peserta Satu');
  assert.equal(me1.canReveal, true);
  assert.equal(me1.alreadyOpened, false);
  assert.equal(me1.notFound, false);

  // Attempt to pass another participant's target_nosis ('002') is ignored; reveals only own '001' -> '002'
  const rev1 = await value("public.santa_truth_audit_participant('reveal', $1, '002', $2)", [sess1, sha256('session-1:' + retry1)]);
  assert.equal(rev1.self.nosis, '001');
  assert.equal(rev1.recipient.nosis, '002');

  const me1After = await value("public.santa_truth_audit_participant('me', $1)", [sess1]);
  assert.equal(me1After.alreadyOpened, true);

  // Zero-padded '008' from Authentik matches unpadded '8' in roster
  assert.equal(
    await value('public.santa_truth_audit_login($1, $2, $3, $4, $5)', ['https://auth.example', 'sub-8', 'delapan@example.com', sess8, '008']),
    true
  );
  const me8 = await value("public.santa_truth_audit_participant('me', $1)", [sess8]);
  assert.equal(me8.nosis, '8');
  assert.equal(me8.self.name, 'Peserta Delapan');

  // Demo hybrid: login with nosis auto-loads self in me, and still allows overriding with target_nosis
  const demoSess = sha256('demo-1');
  assert.equal(
    await value('public.santa_truth_demo_login($1, $2, $3, $4, $5)', ['https://auth.example', 'sub-d', 'demo@example.com', demoSess, '322']),
    true
  );
  const demoMe = await value("public.santa_truth_demo_participant('me', $1)", [demoSess]);
  assert.equal(demoMe.nosis, '322');
  assert.equal(demoMe.self.name, 'Peserta Demo 322');

  const demoOverride = await value("public.santa_truth_demo_participant('lookup', $1, '127')", [demoSess]);
  assert.equal(demoOverride.self.nosis, '127');
});
