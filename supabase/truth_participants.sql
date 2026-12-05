begin;

create table public.santa_truth_links (
  issuer text not null,
  subject text not null,
  nosis text not null unique references public.santa_v2_people(nosis) on delete cascade,
  enabled boolean not null default true,
  first_sign_in_at timestamptz,
  primary key (issuer, subject)
);
create table public.santa_truth_sessions (
  token_hash text primary key,
  issuer text not null,
  subject text not null,
  expires_at timestamptz not null,
  foreign key (issuer, subject) references public.santa_truth_links on delete cascade
);
create index santa_truth_sessions_expiry on public.santa_truth_sessions(expires_at);
alter table public.santa_truth_links enable row level security;
alter table public.santa_truth_sessions enable row level security;
revoke all on public.santa_truth_links, public.santa_truth_sessions from public, anon, authenticated;
grant select, insert, update, delete on public.santa_truth_links, public.santa_truth_sessions to service_role;

create function public.santa_truth_session_open(
  identity_issuer text, identity_subject text, session_hash text
) returns boolean language plpgsql set search_path = '' as $$
begin
  update public.santa_truth_links set first_sign_in_at = coalesce(first_sign_in_at, now())
    where issuer = identity_issuer and subject = identity_subject and enabled;
  if not found then return false; end if;

  delete from public.santa_truth_sessions where expires_at <= now();
  insert into public.santa_truth_sessions (token_hash, issuer, subject, expires_at)
    values (session_hash, identity_issuer, identity_subject, now() + interval '2 hours');
  return true;
end;
$$;

create function public.santa_truth_participant(
  operation text, session_hash text, retry_hash text default null
) returns jsonb language plpgsql set search_path = '' as $$
declare
  participant public.santa_v2_people%rowtype;
  settings public.santa_v2_settings%rowtype;
  own_nosis text;
  can_reveal boolean;
  assigned_number text;
begin
  if operation = 'logout' then
    delete from public.santa_truth_sessions where token_hash = session_hash;
    return jsonb_build_object('signedOut', true);
  end if;

  if operation = 'reveal' then
    -- Use the same transaction lock as redraws and committee changes.
    perform pg_advisory_xact_lock(3842026);
  end if;

  select l.nosis into own_nosis
    from public.santa_truth_sessions s join public.santa_truth_links l using (issuer, subject)
    where s.token_hash = session_hash and s.expires_at > now() and l.enabled;
  if own_nosis is null then return null; end if;

  select * into participant from public.santa_v2_people where nosis = own_nosis;
  if not found then return null; end if;
  select * into settings from public.santa_v2_settings where id;
  can_reveal := coalesce(settings.locked and settings.released
    and now() >= settings.event_at and participant.recipient is not null, false);

  if operation = 'reveal' then
    if not can_reveal then return jsonb_build_object('error', 'closed'); end if;
    if retry_hash is null or retry_hash !~ '^[a-f0-9]{64}$' then
      raise exception 'Permintaan tidak valid.';
    end if;
    if participant.revealed_at is null then
      update public.santa_v2_people set
        confirmed_at = coalesce(confirmed_at, now()), revealed_at = now(),
        reveal_retry_hash = retry_hash, reveal_retry_until = now() + interval '5 minutes'
        where nosis = own_nosis returning * into participant;
      assigned_number := participant.recipient;
    elsif participant.reveal_retry_hash = retry_hash and participant.reveal_retry_until > now() then
      assigned_number := participant.recipient;
    end if;
  elsif operation is distinct from 'me' then
    raise exception 'Permintaan tidak valid.';
  end if;

  return jsonb_strip_nulls(jsonb_build_object(
    'nosis', participant.nosis, 'revealed', participant.revealed_at is not null,
    'canReveal', can_reveal, 'revealAt', settings.event_at, 'recipientNumber', assigned_number
  ));
end;
$$;

create function public.santa_truth_committee(action text, payload jsonb, actor uuid, actor_email text)
returns jsonb language plpgsql set search_path = '' as $$
declare
  result jsonb;
begin
  if not exists (select 1 from public.santa_admins a where a.user_id = actor and a.active) then
    raise exception 'Akses khusus panitia.';
  end if;
  if action = 'progressReport' then
    select coalesce(jsonb_agg(jsonb_build_object(
      'nosis', p.nosis, 'name', p.name, 'linked', coalesce(l.enabled, false),
      'firstSignIn', l.first_sign_in_at, 'confirmed', p.confirmed_at,
      'revealed', p.revealed_at, 'given', p.given_at
    ) order by p.nosis), '[]'::jsonb) into result
    from public.santa_v2_people p left join public.santa_truth_links l using (nosis);
    insert into public.santa_v2_admin_activity(actor, email, action, detail)
      values (actor, actor_email, action, jsonb_build_object('count', jsonb_array_length(result)));
    return jsonb_build_object('rows', result);
  elsif action = 'adminList' then
    result := public.santa_v2_admin_activity_rpc(action, payload, actor, actor_email);
    insert into public.santa_v2_admin_activity(actor, email, action, detail)
      values (actor, actor_email, 'pairingsViewed', jsonb_build_object('count', jsonb_array_length(result->'rows')));
    return result;
  end if;
  raise exception 'Aksi tidak tersedia.';
end;
$$;

revoke execute on function public.santa_truth_session_open(text,text,text),
  public.santa_truth_participant(text,text,text), public.santa_truth_committee(text,jsonb,uuid,text)
  from public, anon, authenticated;
grant execute on function public.santa_truth_session_open(text,text,text),
  public.santa_truth_participant(text,text,text), public.santa_truth_committee(text,jsonb,uuid,text)
  to service_role;

commit;
