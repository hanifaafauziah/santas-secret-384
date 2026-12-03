
alter table public.santa_v2_people add column gift_category text not null default 'reguler' check(gift_category in ('reguler','kepompong')), add column manual_request boolean not null default false;
create table public.santa_v2_adjust_log (
 id bigint generated always as identity primary key, actor uuid not null, action text not null, changes jsonb not null, created_at timestamptz not null default now()
);
alter table public.santa_v2_adjust_log enable row level security;
revoke all on public.santa_v2_adjust_log from public,anon,authenticated;
grant select,insert on public.santa_v2_adjust_log to service_role;
grant usage on sequence public.santa_v2_adjust_log_id_seq to service_role;
create function public.santa_v2_adjust(action text,payload jsonb,actor uuid) returns jsonb language plpgsql security invoker set search_path='' as $$
declare n int; i int; j int; l int; rr int; prev_r int; pos int; k int;
 ids text[]; cats text[]; old_cats text[]; old_ids text[]; fixed_ids text[]; old_indices int[]; edges jsonb[]; match_l int[]; match_r int[]; prev int[]; queue int[];
 g text:=trim(payload->>'giver'); t text:=trim(payload->>'recipient'); members text[]; a public.santa_v2_people%rowtype; b public.santa_v2_people%rowtype;
 changes jsonb; cat_changes jsonb; signature text; is_category boolean; is_apply boolean; fixed_bad int; actual int; changed_count int; category_count int; locked_count int;
begin
 if actor is null or not exists(select 1 from public.santa_admins ad where ad.user_id=actor and ad.active) then raise exception 'Akses khusus panitia.';end if;
 if action not in ('requestPreview','requestApply','categoryPreview','categoryApply') or jsonb_typeof(payload)<>'object' then raise exception 'Permintaan tidak valid.';end if;
 is_category:=action in ('categoryPreview','categoryApply'); is_apply:=action in ('requestApply','categoryApply');
 perform pg_advisory_xact_lock(3842026);
 if not exists(select 1 from public.santa_v2_settings where id and locked) then raise exception 'Randomisasi belum tersedia.';end if;
 select count(*) into n from public.santa_v2_people;
 if n<>384 or (select count(distinct recipient) from public.santa_v2_people)<>n then raise exception 'Pasangan master belum lengkap.';end if;
 if is_category then
   if jsonb_typeof(payload->'members') is distinct from 'array' or jsonb_array_length(payload->'members')>n then raise exception 'Daftar kategori tidak valid.';end if;
   select coalesce(array_agg(distinct trim(value)),'{}'::text[]) into members from jsonb_array_elements_text(payload->'members');
   if exists(select 1 from unnest(members) m where m is null or m !~ '^[0-9]{1,12}$' or not exists(select 1 from public.santa_v2_people p where p.nosis=m)) then raise exception 'Ada nomor serdik Kepompong yang tidak ditemukan.';end if;
   if cardinality(members)=1 or n-cardinality(members)=1 then raise exception 'Satu kategori tidak boleh hanya berisi satu peserta.';end if;
 else
   if g is null or t is null or g !~ '^[0-9]{1,12}$' or t !~ '^[0-9]{1,12}$' or g=t then raise exception 'Pilih dua peserta yang berbeda.';end if;
   select * into a from public.santa_v2_people where nosis=g;
   select * into b from public.santa_v2_people where nosis=t;
   if a.nosis is null or b.nosis is null then raise exception 'Peserta tidak ditemukan.';end if;
   if a.revealed_at is not null or a.given_at is not null then raise exception 'Pemberi sudah scratch. Penerima tidak boleh diubah.';end if;
   if a.gift_category<>b.gift_category then raise exception 'Request ditolak: kategori harus sama.';end if;
   if a.element_name=b.element_name then raise exception 'Request ditolak: satu elemen.';end if;
   if a.company_match=b.company_match then raise exception 'Request ditolak: satu perusahaan atau grup perusahaan.';end if;
   if a.class_name=b.class_name then raise exception 'Request ditolak: satu kelas.';end if;
   if string_to_array(a.syndicate_match,'-') && string_to_array(b.syndicate_match,'-') then raise exception 'Request ditolak: syndicate tumpang tindih.';end if;
   if a.company_match is null or b.company_match is null or a.syndicate_match is null or b.syndicate_match is null then raise exception 'Data pencocokan belum lengkap.';end if;
   if exists(select 1 from public.santa_v2_people where recipient=t and nosis<>g and (revealed_at is not null or given_at is not null or manual_request)) then raise exception 'Penerima pilihan sudah terikat pada peserta yang scratch atau memiliki request terkunci.';end if;
 end if;
 with roster as materialized (
 select p.*,row_number() over(order by p.nosis)::int as idx,
 case when is_category then case when p.nosis=any(members) then 'kepompong' else 'reguler' end else p.gift_category end as new_cat,
 case when not is_category and p.nosis=g then t when p.revealed_at is not null or p.given_at is not null or p.manual_request then p.recipient else null end as fixed
 from public.santa_v2_people p
 ), adjacency as (
 select a.idx,a.nosis,a.new_cat,a.gift_category,a.recipient,a.fixed,
 (select b.idx from roster b where b.nosis=a.recipient) as old_idx,
 coalesce((select jsonb_agg(b.idx order by (b.nosis=a.recipient) desc,b.idx) from roster b
 where a.nosis<>b.nosis and a.new_cat=b.new_cat and a.element_name<>b.element_name and a.company_match<>b.company_match and a.class_name<>b.class_name
 and not(string_to_array(a.syndicate_match,'-') && string_to_array(b.syndicate_match,'-'))
 and (a.fixed is null or b.nosis=a.fixed)
 and not exists(select 1 from roster z where z.fixed=b.nosis and z.nosis<>a.nosis)),'[]'::jsonb) as candidates
 from roster a
 )
 select array_agg(nosis order by idx),array_agg(new_cat order by idx),array_agg(gift_category order by idx),array_agg(recipient order by idx),array_agg(fixed order by idx),array_agg(old_idx order by idx),array_agg(candidates order by idx)
 into ids,cats,old_cats,old_ids,fixed_ids,old_indices,edges from adjacency;
 for i in 1..n loop
  if fixed_ids[i] is not null and jsonb_array_length(edges[i])=0 then raise exception 'Ada pasangan yang sudah scratch atau memiliki request terkunci dan bertentangan dengan pengaturan baru. Tidak ada perubahan.';end if;
 end loop;
 match_l:=array_fill(0,array[n]);match_r:=array_fill(0,array[n]);
 -- Seed the existing valid pairs, then augment only unmatched givers.
 for i in 1..n loop
   j:=old_indices[i];
   if j is not null and match_r[j]=0 and edges[i] @> jsonb_build_array(j) then match_l[i]:=j;match_r[j]:=i;end if;
 end loop;
 for i in 1..n loop
  if match_l[i]<>0 then continue;end if;
  prev:=array_fill(0,array[n]);queue:=array[i];pos:=1;rr:=0;
  while pos<=cardinality(queue) and rr=0 loop
   l:=queue[pos];pos:=pos+1;
   for j in select value::int from jsonb_array_elements_text(edges[l]) loop
    if prev[j]=0 then
     prev[j]:=l;
     if match_r[j]=0 then rr:=j;exit;else queue:=array_append(queue,match_r[j]);end if;
    end if;
   end loop;
  end loop;
  if rr=0 then raise exception 'Tidak ada pasangan lengkap yang memenuhi kategori dan seluruh aturan. Tidak ada perubahan.';end if;
  while rr<>0 loop l:=prev[rr];prev_r:=match_l[l];match_l[l]:=rr;match_r[rr]:=l;rr:=prev_r;end loop;
 end loop;
 changes:='[]'::jsonb;cat_changes:='[]'::jsonb;
 for i in 1..n loop
  if old_ids[i] is distinct from ids[match_l[i]] then
   changes:=changes||jsonb_build_array(jsonb_build_object('giver',ids[i],'before',old_ids[i],'after',ids[match_l[i]]));
  end if;
  if old_cats[i]<>cats[i] then cat_changes:=cat_changes||jsonb_build_array(jsonb_build_object('nosis',ids[i],'before',old_cats[i],'after',cats[i]));end if;
 end loop;
 signature:=md5(jsonb_build_object('changes',changes,'categories',cat_changes,'giver',case when is_category then null else g end,'recipient',case when is_category then null else t end,'fixed',to_jsonb(fixed_ids),'old',to_jsonb(old_ids),'old_categories',to_jsonb(old_cats))::text);
 changed_count:=jsonb_array_length(changes);category_count:=cardinality(array_positions(cats,'kepompong'));
 if is_apply then
  if payload->>'signature' is distinct from signature then raise exception 'Data berubah sejak preview. Periksa ulang sebelum menyimpan.';end if;
  -- A single transaction, only the givers affected by the matching are changed.
  update public.santa_v2_people p set recipient=null,confirmed_at=null,revealed_at=null,given_at=null
  where p.nosis in (select value->>'giver' from jsonb_array_elements(changes));
  update public.santa_v2_people p set recipient=v.value->>'after' from jsonb_array_elements(changes) v where p.nosis=v.value->>'giver';
  update public.santa_v2_people p set gift_category=v.value->>'after' from jsonb_array_elements(cat_changes) v where p.nosis=v.value->>'nosis';
  if not is_category then update public.santa_v2_people set manual_request=true where nosis=g;end if;
  if (select count(distinct recipient) from public.santa_v2_people)<>n or exists(
    select 1 from public.santa_v2_people p join public.santa_v2_people q on q.nosis=p.recipient
    where p.nosis=q.nosis or p.gift_category<>q.gift_category or p.element_name=q.element_name or p.company_match=q.company_match or p.class_name=q.class_name or string_to_array(p.syndicate_match,'-') && string_to_array(q.syndicate_match,'-')
  ) then raise exception 'Validasi akhir gagal. Tidak ada perubahan.';end if;
  insert into public.santa_v2_adjust_log(actor,action,changes) values(actor,action,jsonb_build_object('giver',g,'requested',t,'pairs',changes,'categories',cat_changes));
 end if;
 return jsonb_build_object('signature',signature,'changes',changes,'category_changes',cat_changes,'affected',changed_count,'kepompong',category_count,'reguler',n-category_count,'applied',is_apply);
end $$;
revoke execute on function public.santa_v2_adjust(text,jsonb,uuid) from public,anon,authenticated;
grant execute on function public.santa_v2_adjust(text,jsonb,uuid) to service_role;
