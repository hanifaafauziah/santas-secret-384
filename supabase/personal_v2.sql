create table public.santa_v2_people(
 nosis text primary key check(nosis ~ '^[0-9]{1,12}$'),
 name text not null check(length(trim(name)) between 1 and 150),
 company text not null check(length(trim(company)) between 1 and 150),
 group_name text not null check(length(trim(group_name)) between 1 and 40),
 element_name text not null check(length(trim(element_name)) between 1 and 40),
 class_name text not null check(length(trim(class_name)) between 1 and 40),
 recipient text unique references public.santa_v2_people(nosis),
 confirmed_at timestamptz, revealed_at timestamptz, given_at timestamptz,
 check(recipient is null or recipient<>nosis),
 check(revealed_at is null or (recipient is not null and confirmed_at is not null)),
 check(given_at is null or revealed_at is not null)
);
create table public.santa_v2_settings(id boolean primary key default true check(id), event_at timestamptz not null default '2026-12-16 10:00:00+07', locked boolean not null default false, released boolean not null default false, check(not released or locked));
insert into public.santa_v2_settings(id) values(true);
alter table public.santa_v2_people enable row level security;
alter table public.santa_v2_settings enable row level security;
revoke all on public.santa_v2_people,public.santa_v2_settings from public,anon,authenticated;
grant select,insert,update,delete on public.santa_v2_people,public.santa_v2_settings to service_role;
create function public.santa_v2_profile(p public.santa_v2_people) returns jsonb language sql stable security invoker set search_path='' as $$select jsonb_build_object('nosis',p.nosis,'name',p.name,'company',p.company,'group',p.group_name,'element',p.element_name,'class',p.class_name)$$;
create function public.santa_v2_rpc(action text, payload jsonb default '{}', actor uuid default null) returns jsonb language plpgsql security invoker set search_path='' as $$
declare s public.santa_v2_settings%rowtype; p public.santa_v2_people%rowtype; r public.santa_v2_people%rowtype; n int; ids text[]; shuffled text[]; item jsonb; ids_import text[]:='{}'; idx int; who text; output jsonb;
begin
 if jsonb_typeof(payload)<>'object' then raise exception 'Permintaan tidak valid.';end if;
 if action not in ('lookup','status','adminList') then perform pg_advisory_xact_lock(3842026);end if;
 select * into s from public.santa_v2_settings where id;
 if action='status' then return jsonb_build_object('released',s.released,'event',s.event_at,'server',now());end if;
 if action in ('lookup','confirm','reveal','given') then
   if not s.released then raise exception 'Undian belum dibuka panitia.';end if;
   select * into p from public.santa_v2_people where nosis=trim(payload->>'nosis');
   if p.nosis is null then raise exception 'Nomor serdik tidak ditemukan.';end if;
   if action='confirm' then update public.santa_v2_people set confirmed_at=coalesce(confirmed_at,now()) where nosis=p.nosis returning * into p;
   elsif action='reveal' then
     if p.confirmed_at is null or p.recipient is null then raise exception 'Konfirmasi data terlebih dahulu.';end if;
     update public.santa_v2_people set revealed_at=coalesce(revealed_at,now()) where nosis=p.nosis returning * into p;
   elsif action='given' then
     if now()<s.event_at or p.revealed_at is null then raise exception 'Belum waktunya pemberian kado.';end if;
     update public.santa_v2_people set given_at=coalesce(given_at,now()) where nosis=p.nosis returning * into p;
   end if;
   if p.revealed_at is not null then select * into r from public.santa_v2_people where nosis=p.recipient;end if;
   return jsonb_build_object('self',public.santa_v2_profile(p),'recipient',case when r.nosis is not null then public.santa_v2_profile(r) else null end,'confirmed',p.confirmed_at is not null,'revealed',p.revealed_at is not null,'given',p.given_at is not null,'event',s.event_at,'server',now());
 end if;
 if actor is null or not exists(select 1 from public.santa_admins where user_id=actor and active) then raise exception 'Akses khusus panitia.';end if;
 if action='import' then
   if s.locked then raise exception 'Data terkunci setelah randomisasi.';end if;
   if jsonb_typeof(payload->'rows')<>'array' or jsonb_array_length(payload->'rows') not between 1 and 384 then raise exception 'Jumlah peserta harus 1–384.';end if;
   for item in select value from jsonb_array_elements(payload->'rows') loop
     who:=trim(item->>'nosis');
     if who is null or who !~ '^[0-9]{1,12}$' or who=any(ids_import) or exists(select 1 from public.santa_v2_people where nosis=who) then raise exception 'NOSIS tidak valid atau duplikat: %',coalesce(who,'kosong');end if;
     ids_import:=array_append(ids_import,who);
     insert into public.santa_v2_people(nosis,name,company,group_name,element_name,class_name) values(who,trim(item->>'name'),trim(item->>'company'),trim(item->>'group'),trim(item->>'element'),trim(item->>'class'));
   end loop;
   if (select count(*) from public.santa_v2_people)>384 then raise exception 'Maksimal 384 peserta.';end if;
   return jsonb_build_object('imported',cardinality(ids_import));
 elsif action='randomize' then
   if s.locked then raise exception 'Pasangan sudah permanen.';end if;
   select array_agg(nosis order by nosis),count(*) into ids,n from public.santa_v2_people;
   if n<>384 then raise exception 'Harus tepat 384 peserta sebelum randomisasi.';end if;
   for idx in 1..1000 loop
      select array_agg(v order by random()) into shuffled from unnest(ids) v;
      exit when not exists(select 1 from generate_subscripts(ids,1) j where ids[j]=shuffled[j]);
   end loop;
   if exists(select 1 from generate_subscripts(ids,1) j where ids[j]=shuffled[j]) then raise exception 'Randomisasi belum berhasil.';end if;
   for idx in 1..n loop update public.santa_v2_people set recipient=shuffled[idx] where nosis=ids[idx];end loop;
   update public.santa_v2_settings set locked=true where id;
   return jsonb_build_object('assigned',n);
 elsif action='release' then
   if not s.locked then raise exception 'Randomisasi terlebih dahulu.';end if;
   update public.santa_v2_settings set released=true where id;
   return jsonb_build_object('released',true);
 elsif action='adminList' then
   return jsonb_build_object('locked',s.locked,'released',s.released,'event',s.event_at,'rows',(select coalesce(jsonb_agg(jsonb_build_object('giver',public.santa_v2_profile(a),'recipient',case when b.nosis is not null then public.santa_v2_profile(b) else null end,'confirmed',a.confirmed_at,'revealed',a.revealed_at,'given',a.given_at) order by a.nosis),'[]') from public.santa_v2_people a left join public.santa_v2_people b on b.nosis=a.recipient));
 else raise exception 'Aksi tidak tersedia.';end if;
end$$;
revoke execute on function public.santa_v2_profile(public.santa_v2_people),public.santa_v2_rpc(text,jsonb,uuid) from public,anon,authenticated;
grant execute on function public.santa_v2_profile(public.santa_v2_people),public.santa_v2_rpc(text,jsonb,uuid) to service_role;