create extension if not exists pgcrypto with schema extensions;
create table public.santa_settings (
 id boolean primary key default true check(id), event_at timestamptz not null default '2026-12-16 10:00:00+07',
 registration_open boolean not null default true, number_open boolean not null default true,
 draw_status text not null default 'NOT_STARTED' check(draw_status in ('NOT_STARTED','DRAFT','FINAL')),
 scratch_open boolean not null default false, claim_open boolean not null default false,
 announcement text not null default '' check(length(announcement)<=500)
);
insert into public.santa_settings(id) values(true);
create table public.santa_participants (
 id text primary key check(length(id) between 1 and 40), name text not null check(length(name) between 1 and 100),
 class_name text not null check(length(class_name) between 1 and 60), active boolean not null default true,
 code_hash text, gift smallint unique check(gift between 1 and 384), gift_at timestamptz,
 submitted_at timestamptz, received smallint unique check(received between 1 and 384), revealed_at timestamptz, claimed_at timestamptz,
 created_at timestamptz not null default now(),
 check(received is null or (gift is not null and received<>gift)),
 check(submitted_at is null or gift is not null),
 check(revealed_at is null or received is not null),
 check(claimed_at is null or revealed_at is not null)
);
create table public.santa_admins (user_id uuid primary key, active boolean not null default true);
create table public.santa_sessions (token_hash text primary key, participant_id text not null references public.santa_participants(id) on delete cascade, expires_at timestamptz not null);
create index santa_sessions_participant on public.santa_sessions(participant_id);
create table public.santa_login_attempts (participant_id text primary key, tries integer not null, until_at timestamptz not null);
create table public.santa_stations (id uuid primary key default gen_random_uuid(), name text not null, first_number smallint not null, last_number smallint not null, location text not null, officer text not null, active boolean not null default true, check(first_number between 1 and 384 and last_number between first_number and 384));
create table public.santa_audit (id bigint generated always as identity primary key, at timestamptz not null default now(), actor text not null, action text not null, target text);
alter table public.santa_settings enable row level security;
alter table public.santa_participants enable row level security;
alter table public.santa_admins enable row level security;
alter table public.santa_sessions enable row level security;
alter table public.santa_login_attempts enable row level security;
alter table public.santa_stations enable row level security;
alter table public.santa_audit enable row level security;
revoke all on public.santa_settings,public.santa_participants,public.santa_admins,public.santa_sessions,public.santa_login_attempts,public.santa_stations,public.santa_audit from anon,authenticated,public;
grant select,insert,update,delete on public.santa_settings,public.santa_participants,public.santa_admins,public.santa_sessions,public.santa_login_attempts,public.santa_stations,public.santa_audit to service_role;
grant usage,select on sequence public.santa_audit_id_seq to service_role;
create function public.santa_pad(n integer) returns text language sql immutable security invoker set search_path='' as $$select coalesce(lpad(n::text,3,'0'),'')$$;
create function public.santa_yes(v boolean) returns text language sql immutable security invoker set search_path='' as $$select case when v then 'YES' else 'NO' end$$;
create function public.santa_report() returns jsonb language sql stable security invoker set search_path='' as $$
 with a as (select * from public.santa_participants where active), x as (
 select count(*)::int as active,count(*) filter(where submitted_at is not null and gift is not null)::int as valid,count(*) filter(where received is null)::int as unassigned,count(*) filter(where gift=received)::int as self,
 count(*) filter(where gift is null or not exists(select 1 from a b where b.received=a.gift))::int as undistributed from a)
 select jsonb_build_object('active',active,'valid',valid,'duplicate',0,'duplicateReceived',0,'self',self,'unassigned',unassigned,'undistributed',undistributed,'ready',active>=2 and valid=active,'complete',active>=2 and valid=active and self=0 and unassigned=0 and undistributed=0) from x
$$;
create function public.santa_view(p public.santa_participants,s public.santa_settings) returns jsonb language sql stable security invoker set search_path='' as $$
 select jsonb_build_object('id',p.id,'name',p.name,'group',p.class_name,'gift',public.santa_pad(p.gift),'submitted',p.submitted_at is not null,'received',case when p.revealed_at is not null then public.santa_pad(p.received) else '' end,'claimed',p.claimed_at is not null,'station',coalesce((select name||' · '||location from public.santa_stations where active and p.revealed_at is not null and p.received between first_number and last_number limit 1),''),'ready',now()>=s.event_at and s.draw_status='FINAL' and s.scratch_open and p.active and p.submitted_at is not null and p.received is not null,'event',to_char(s.event_at at time zone 'Asia/Jakarta','YYYY-MM-DD"T"HH24:MI:SS')||'+07:00','server',floor(extract(epoch from now())*1000),'announcement',s.announcement,'claimOpen',s.claim_open)
$$;
create function public.santa_rpc(method text,args jsonb default '[]',actor uuid default null) returns jsonb language plpgsql security invoker set search_path='' as $$
declare s public.santa_settings%rowtype; p public.santa_participants%rowtype; attempt public.santa_login_attempts%rowtype; token text; code text; pid text; item jsonb; outdata jsonb:='[]'; rep jsonb; nums smallint[]; n smallint; k text; v text; f int; t int; st uuid; q jsonb; cnt int; pg int; pages int; selected jsonb; sort_col int; is_admin boolean; valid_ids text[];
begin
 if jsonb_typeof(args)<>'array' then raise exception 'Permintaan tidak valid.'; end if;
 is_admin:=actor is not null and exists(select 1 from public.santa_admins where user_id=actor and active);
 -- serialize all state changes; dashboard reads do not take the global lock
 if method not in ('getParticipantDashboard','validateSession','getGiftResult','getEventStatus','getAdminDashboard','validateRandomization','exportData') then perform pg_advisory_xact_lock(3841607); end if;
 select * into s from public.santa_settings where id=true;
 if method='authenticateParticipant' then
   pid:=btrim(args->>0); code:=btrim(args->>1);
   if coalesce(length(pid),0) not between 1 and 40 or coalesce(length(code),0) not between 1 and 100 then return jsonb_build_object('error','Periksa nomor dan kode akses.'); end if;
   select * into attempt from public.santa_login_attempts where participant_id=pid;
   if attempt.until_at>now() and attempt.tries>=7 then return jsonb_build_object('error','Terlalu banyak percobaan. Coba lagi dalam 10 menit.'); end if;
   select * into p from public.santa_participants where id=pid and active;
   if p.id is null or p.code_hash is null or extensions.crypt(code,p.code_hash)<>p.code_hash then
     -- track only registered IDs, preventing unbounded storage from random IDs
     if p.id is not null then insert into public.santa_login_attempts values(pid,1,now()+interval '10 minutes') on conflict(participant_id) do update set tries=case when santa_login_attempts.until_at<=now() then 1 else santa_login_attempts.tries+1 end,until_at=case when santa_login_attempts.until_at<=now() then now()+interval '10 minutes' else santa_login_attempts.until_at end; end if;
     return jsonb_build_object('error','Nomor serdik atau kode belum cocok, atau kepesertaan belum aktif.');
   end if;
   delete from public.santa_login_attempts where participant_id=pid;
   delete from public.santa_sessions where participant_id=pid and expires_at<=now();
   token:=encode(extensions.gen_random_bytes(32),'hex');
   insert into public.santa_sessions values(encode(extensions.digest(token,'sha256'),'hex'),pid,now()+interval '4 hours');
   return jsonb_build_object('token',token,'data',public.santa_view(p,s));
 end if;
 if method in ('getParticipantDashboard','validateSession','getGiftResult','getEventStatus','assignGiftNumber','revealMysteryGift','logout') then
   token:=args->>0;
   if coalesce(length(token),0)<>64 then return jsonb_build_object('error','Sesi berakhir. Silakan masuk kembali.'); end if;
   select a.* into p from public.santa_participants a join public.santa_sessions b on b.participant_id=a.id where a.active and b.expires_at>now() and b.token_hash=encode(extensions.digest(token,'sha256'),'hex');
   if p.id is null then return jsonb_build_object('error','Sesi berakhir. Silakan masuk kembali.'); end if;
   if method='logout' then delete from public.santa_sessions where token_hash=encode(extensions.digest(token,'sha256'),'hex');return 'true'; end if;
   if method='assignGiftNumber' and p.gift is null then
     if s.draw_status='FINAL' or not s.number_open then raise exception 'Pembagian nomor belum dibuka.'; end if;
     select g into n from generate_series(1,384) g where not exists(select 1 from public.santa_participants where gift=g) order by random() limit 1;
     if n is null then raise exception 'Semua nomor sudah terpakai.'; end if;
     update public.santa_participants set gift=n,gift_at=now() where id=p.id returning * into p;
     insert into public.santa_audit(actor,action,target) values(p.id,'NUMBER',p.id);
   elsif method='revealMysteryGift' and p.revealed_at is null then
     if not (now()>=s.event_at and s.draw_status='FINAL' and s.scratch_open and p.submitted_at is not null and p.received is not null) then raise exception 'Kartu masih terkunci. Cek jadwal dan status pengumpulanmu.'; end if;
     update public.santa_participants set revealed_at=now() where id=p.id returning * into p;
     insert into public.santa_audit(actor,action,target) values(p.id,'REVEAL',p.id);
   end if;
   return public.santa_view(p,s);
 end if;
 if not is_admin then return jsonb_build_object('error','Akses khusus panitia.'); end if;
 pid:=args->>0;
 if method in ('importParticipants','setParticipation','verifyGiftSubmission','generateGiftAssignments') and s.draw_status='FINAL' then raise exception 'Undian sudah final. Data terkunci.';end if;
 if method='importParticipants' then
   if not s.registration_open or jsonb_typeof(args->0)<>'array' or jsonb_array_length(args->0) not between 1 and 384 then raise exception 'Periksa jumlah baris dan status pendaftaran.';end if;
   valid_ids:='{}';
   for item in select value from jsonb_array_elements(args->0) loop
     pid:=btrim(item->>'id');
     if coalesce(length(pid),0) not between 1 and 40 or coalesce(length(btrim(item->>'name')),0) not between 1 and 100 or coalesce(length(btrim(item->>'group')),0) not between 1 and 60 or pid=any(valid_ids) then raise exception 'Periksa teks atau nomor serdik ganda.';end if;
     valid_ids:=array_append(valid_ids,pid);
     insert into public.santa_participants(id,name,class_name) values(pid,btrim(item->>'name'),btrim(item->>'group')) on conflict(id) do update set name=excluded.name,class_name=excluded.class_name;
   end loop;
   if (select count(*) from public.santa_participants)>384 then raise exception 'Maksimal 384 peserta terdaftar.';end if;
   update public.santa_settings set draw_status='NOT_STARTED' where id;
   outdata:=to_jsonb(cardinality(valid_ids));
 elsif method='generateAccessCodes' then
   for p in select * from public.santa_participants where (coalesce(pid,'')='' and code_hash is null) or id=pid loop
     code:=encode(extensions.gen_random_bytes(12),'hex');
     update public.santa_participants set code_hash=extensions.crypt(code,extensions.gen_salt('bf',8)) where id=p.id;
     delete from public.santa_sessions where participant_id=p.id;
     delete from public.santa_login_attempts where participant_id=p.id;
     outdata:=outdata||jsonb_build_array(jsonb_build_array(p.id,code));
   end loop;
 elsif method in ('setParticipation','verifyGiftSubmission','verifyGiftClaim') then
   select * into p from public.santa_participants where id=pid;
   if p.id is null then raise exception 'Peserta tidak ditemukan.';end if;
   if method='setParticipation' then
     update public.santa_participants set active=(args->>1)::boolean where id=pid;
     if not (args->>1)::boolean then delete from public.santa_sessions where participant_id=pid;end if;
     update public.santa_settings set draw_status='NOT_STARTED' where id;
   elsif method='verifyGiftSubmission' then
     if not p.active or p.gift is null then raise exception 'Peserta harus aktif dan punya nomor.';end if;
     update public.santa_participants set submitted_at=case when (args->>1)::boolean then coalesce(submitted_at,now()) else null end where id=pid;
     update public.santa_settings set draw_status='NOT_STARTED' where id;
   else
     if not p.active or p.revealed_at is null or p.claimed_at is not null or public.santa_pad(p.received)<>args->>1 or not s.claim_open then raise exception 'Periksa identitas, nomor hasil, dan status pengambilan.';end if;
     update public.santa_participants set claimed_at=now() where id=pid;
   end if;
   outdata:='true';
 elsif method='validateRandomization' then return public.santa_report();
 elsif method='generateGiftAssignments' then
   rep:=public.santa_report();
   if not (rep->>'ready')::boolean then raise exception 'Minimal dua peserta aktif. Seluruh kado aktif harus unik dan terkumpul.';end if;
   if s.draw_status='DRAFT' and (rep->>'complete')::boolean then return rep;end if;
   -- uniformly shuffled derangement; clear obsolete assignments before unique-constrained updates
   select array_agg(gift order by id) into nums from public.santa_participants where active;
   for f in 1..1000 loop
     select array_agg(g order by random()) into valid_ids from unnest(nums) g;
     exit when not exists(select 1 from generate_subscripts(nums,1) i where nums[i]=valid_ids[i]::smallint);
   end loop;
   if exists(select 1 from generate_subscripts(nums,1) i where nums[i]=valid_ids[i]::smallint) then raise exception 'Ulangi proses randomisasi.';end if;
   update public.santa_participants set received=null;
   with ranked as (select id,row_number() over(order by id)::int i from public.santa_participants where active)
   update public.santa_participants a set received=valid_ids[b.i]::smallint from ranked b where a.id=b.id;
   rep:=public.santa_report();
   if not (rep->>'complete')::boolean then raise exception 'Hasil belum valid.';end if;
   update public.santa_settings set draw_status='DRAFT' where id;
   outdata:=rep;
 elsif method='finalizeGiftAssignments' then
   rep:=public.santa_report();
   if s.draw_status='FINAL' then return rep;end if;
   if s.draw_status<>'DRAFT' or not (rep->>'complete')::boolean then raise exception 'Buat draft undian valid terlebih dahulu.';end if;
   update public.santa_settings set draw_status='FINAL' where id;outdata:=rep;
 elsif method in ('controlEvent','unlockScratchCards') then
   k:=case when method='unlockScratchCards' then 'SCRATCH_UNLOCK_STATUS' else args->>0 end;v:=case when method='unlockScratchCards' then 'OPEN' else args->>1 end;
   if k='EVENT_ANNOUNCEMENT' and length(v)<=500 then update public.santa_settings set announcement=v where id;
   elsif k in ('SCRATCH_UNLOCK_STATUS','GIFT_CLAIM_STATUS') and ((k='SCRATCH_UNLOCK_STATUS' and v in ('OPEN','LOCKED')) or (k='GIFT_CLAIM_STATUS' and v in ('OPEN','CLOSED'))) then
     if v='OPEN' and (now()<s.event_at or s.draw_status<>'FINAL') then raise exception 'Tunggu waktu acara dan finalisasi undian.';end if;
     if k='SCRATCH_UNLOCK_STATUS' then update public.santa_settings set scratch_open=(v='OPEN') where id;else update public.santa_settings set claim_open=(v='OPEN') where id;end if;
   else raise exception 'Pilihan tidak tersedia.';end if;outdata:='true';
 elsif method='saveStation' then
   item:=args->0;f:=(item->>'from')::int;t:=(item->>'to')::int;st:=nullif(item->>'id','')::uuid;
   if f not between 1 and 384 or t not between f and 384 or (item->>'active')::boolean and exists(select 1 from public.santa_stations where active and id is distinct from st and first_number<=t and last_number>=f) then raise exception 'Rentang pos tidak valid atau bertabrakan.';end if;
   if st is not null and not exists(select 1 from public.santa_stations where id=st) then raise exception 'Pos tidak ditemukan.';end if;
   insert into public.santa_stations values(coalesce(st,gen_random_uuid()),left(btrim(item->>'name'),70),f,t,left(btrim(item->>'location'),100),left(btrim(item->>'officer'),100),(item->>'active')::boolean) on conflict(id) do update set name=excluded.name,first_number=excluded.first_number,last_number=excluded.last_number,location=excluded.location,officer=excluded.officer,active=excluded.active;outdata:='true';
 elsif method='getAdminDashboard' then
   q:=coalesce(args->0,'{}');sort_col:=case when (q->>'sort') in ('0','1','2','4','6') then (q->>'sort')::int else 0 end;
   with filtered as (select jsonb_build_array(id,name,class_name,case when active then 'ACTIVE' else 'INACTIVE' end,public.santa_pad(gift),public.santa_yes(submitted_at is not null),case when s.draw_status='NOT_STARTED' then '' else public.santa_pad(received) end,public.santa_yes(revealed_at is not null),public.santa_yes(claimed_at is not null),coalesce(submitted_at::text,''),coalesce(claimed_at::text,'')) as r from public.santa_participants where concat_ws(' ',id,name,class_name,public.santa_pad(gift),case when s.draw_status<>'NOT_STARTED' then public.santa_pad(received) else '' end) ilike '%'||coalesce(q->>'search','')||'%' and (coalesce(q->>'filter','')='' or (q->>'filter'='active' and active) or(q->>'filter'='missing' and active and submitted_at is null) or(q->>'filter'='unclaimed' and active and claimed_at is null) or(q->>'filter'='revealed' and revealed_at is not null)))
   select coalesce(jsonb_agg(r order by case when coalesce(q->>'desc','false')='false' then r->>sort_col end asc,case when q->>'desc'='true' then r->>sort_col end desc,r->>0),'[]'),count(*) into selected,cnt from filtered;
   pages:=greatest(1,ceil(cnt/20.0)::int);pg:=greatest(1,least(pages,coalesce((q->>'page')::int,1)));
   select coalesce(jsonb_agg(value order by ordinality),'[]') into selected from jsonb_array_elements(selected) with ordinality where ordinality between (pg-1)*20+1 and pg*20;
   return (select jsonb_build_object('admin',actor::text,'total',count(*),'active',count(*) filter(where active),'counts',jsonb_build_array(count(*) filter(where active and gift is not null),count(*) filter(where active and submitted_at is not null),count(*) filter(where active and revealed_at is not null),count(*) filter(where active and claimed_at is not null)),'s',jsonb_build_object('EVENT_TIMESTAMP',to_char(s.event_at at time zone 'Asia/Jakarta','YYYY-MM-DD"T"HH24:MI:SS')||'+07:00','RANDOMIZATION_STATUS',s.draw_status,'SCRATCH_UNLOCK_STATUS',case when s.scratch_open then 'OPEN' else 'LOCKED' end,'GIFT_CLAIM_STATUS',case when s.claim_open then 'OPEN' else 'CLOSED' end,'EVENT_ANNOUNCEMENT',s.announcement),'stations',(select coalesce(jsonb_agg(jsonb_build_array(id,name,public.santa_pad(first_number),public.santa_pad(last_number),location,officer,case when active then 'ACTIVE' else 'INACTIVE' end)),'[]') from public.santa_stations),'page',pg,'pages',pages,'matched',cnt,'rows',selected,'server',floor(extract(epoch from now())*1000)) from public.santa_participants);
 elsif method='exportData' then
   if pid not in ('collection','claims') then raise exception 'Pilih jenis laporan.';end if;
   return jsonb_build_array(jsonb_build_array('Nomor_Serdik','Nama_Lengkap','Kelas','Status','Nomor_Kado','Verifikasi','Timestamp'))||(select coalesce(jsonb_agg(jsonb_build_array(id,name,class_name,case when active then 'ACTIVE' else 'INACTIVE' end,case when pid='collection' then public.santa_pad(gift) when revealed_at is not null then public.santa_pad(received) else '' end,public.santa_yes(case when pid='collection' then submitted_at is not null else claimed_at is not null end),coalesce(case when pid='collection' then submitted_at else claimed_at end::text,'')) order by id),'[]') from public.santa_participants);
 else raise exception 'Metode tidak tersedia.';end if;
 insert into public.santa_audit(actor,action,target) values(actor::text,method,left(coalesce(case when method in ('setParticipation','verifyGiftSubmission','verifyGiftClaim','generateAccessCodes') then pid else '' end,''),40));
 return outdata;
end$$;
revoke execute on function public.santa_pad(integer),public.santa_yes(boolean),public.santa_report(),public.santa_view(public.santa_participants,public.santa_settings),public.santa_rpc(text,jsonb,uuid) from public,anon,authenticated;
grant execute on function public.santa_pad(integer),public.santa_yes(boolean),public.santa_report(),public.santa_view(public.santa_participants,public.santa_settings),public.santa_rpc(text,jsonb,uuid) to service_role;