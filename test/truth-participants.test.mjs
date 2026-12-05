import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import handler from '../api/participant.mjs';

test('production participant endpoint defaults to closed', async () => {
  const previous = process.env.SANTA_PARTICIPANTS_ENABLED;
  delete process.env.SANTA_PARTICIPANTS_ENABLED;
  try {
    const res = { setHeader() {}, end(body) { this.body = JSON.parse(body); } };
    await handler({ method: 'GET', url: '/api/participant', headers: {} }, res);
    assert.equal(res.statusCode, 503);
    assert.deepEqual(res.body, { error: 'closed' });
  } finally {
    if (previous !== undefined) process.env.SANTA_PARTICIPANTS_ENABLED = previous;
  }
});

test('sessions isolate participants, reveal once and keep committee data scoped', async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      create role anon;
      create role authenticated;
      create role service_role;
      create table public.santa_admins(user_id uuid primary key, active boolean not null);
    `);
    await db.exec(await readFile(new URL('../supabase/personal_v2.sql', import.meta.url), 'utf8'));
    await db.exec(`
      alter table public.santa_v2_people add column reveal_retry_hash text, add column reveal_retry_until timestamptz;
      create table public.santa_v2_admin_activity(actor uuid, email text, action text, detail jsonb);
      create function public.santa_v2_admin_activity_rpc(text,jsonb,uuid,text)
      returns jsonb language sql as $$ select '{"rows":[{}]}'::jsonb $$;
    `);
    await db.exec(await readFile(new URL('../supabase/truth_participants.sql', import.meta.url), 'utf8'));
    const value = async (expression, args = []) => (await db.query('select ' + expression + ' as value', args)).rows[0].value;
    const open = (subject, session) => value("public.santa_truth_session_open('issuer', $1, $2)", [subject, session]);
    const participant = (operation, session, retry = null) =>
      value('public.santa_truth_participant($1, $2, $3)', [operation, session, retry]);

    await db.exec(`
      insert into public.santa_v2_people(nosis,name,company,group_name,element_name,class_name)
      values ('001','One','A','1','1','A'), ('002','Two','B','2','2','B');
      update public.santa_v2_people set recipient = case when nosis='001' then '002' else '001' end;
      insert into public.santa_truth_links(issuer,subject,nosis) values ('issuer','one','001'),('issuer','two','002');
    `);
    await db.exec('set role anon');
    await assert.rejects(participant('me', 'fake'), /permission denied/);
    await db.exec('reset role');

    assert.equal(await open('unlinked', 'fake'), false);
    assert.equal(await participant('me', 'fake'), null);
    assert.equal(await open('one', 'session-a'), true);
    assert.equal(await open('one', 'session-a-other-browser'), true);
    assert.equal(await open('two', 'session-b'), true);
    const a = await participant('me', 'session-a');
    assert.equal(a.nosis, '001');
    assert.equal(a.recipientNumber, undefined);
    assert.equal((await participant('me', 'session-b')).nosis, '002');

    const retry = 'a'.repeat(64);
    const anotherRetry = 'b'.repeat(64);
    assert.deepEqual(await participant('reveal', 'session-a', retry), { error: 'closed' });
    await db.exec("update public.santa_v2_settings set locked=true,released=true,event_at=now()+interval '1 hour'");
    assert.deepEqual(await participant('reveal', 'session-a', retry), { error: 'closed' });
    await db.exec("update public.santa_v2_settings set event_at=now()-interval '1 hour'");
    assert.equal((await participant('reveal', 'session-a', retry)).recipientNumber, '002');
    assert.equal((await participant('reveal', 'session-a', retry)).recipientNumber, '002');
    assert.equal((await participant('me', 'session-a')).recipientNumber, undefined);
    assert.equal((await participant('reveal', 'session-a-other-browser', anotherRetry)).recipientNumber, undefined);
    await db.exec("update public.santa_v2_people set reveal_retry_until=now()-interval '1 second' where nosis='001'");
    assert.equal((await participant('reveal', 'session-a', retry)).recipientNumber, undefined);
    assert.equal((await participant('reveal', 'session-b', anotherRetry)).recipientNumber, '001');

    await participant('logout', 'session-a');
    assert.equal(await participant('me', 'session-a'), null);
    await db.exec("update public.santa_truth_links set enabled=false where nosis='002'");
    assert.equal(await participant('me', 'session-b'), null);

    const report = actor => value("public.santa_truth_committee('progressReport', '{}', $1, 'committee@example.com')", [actor]);
    const actor = '00000000-0000-0000-0000-000000000001';
    await assert.rejects(report(actor), /Akses khusus panitia/);
    await db.query('insert into public.santa_admins values ($1,true)', [actor]);
    const row = (await report(actor)).rows[0];
    assert.equal(row.nosis, '001');
    assert.ok(row.firstSignIn);
    assert.ok(row.revealed);
    assert.equal(row.recipient, undefined);
    assert.equal(row.subject, undefined);
    assert.equal(await value("(select action from public.santa_v2_admin_activity)"), 'progressReport');
  } finally {
    await db.close();
  }
});
