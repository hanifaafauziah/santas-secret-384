const base=Deno.env.get("SUPABASE_URL")!,key=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const userActions=new Set(["status"]),adminActions=new Set(["markScratch","adminList","progressReport","import","randomize","release","resetIndividual","resetProgress","resetRandomization","requestPreview","requestApply","categoryPreview","categoryApply","requestCancel","activityList","adminLogin","adminLogout","exportAll","exportFiltered","copyPending","masterExport"]);
Deno.serve(async req=>{
 const headers={"Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"authorization, apikey, content-type","Access-Control-Allow-Methods":"POST, OPTIONS, GET","Cache-Control":"no-store","Content-Type":"application/json","X-Content-Type-Options":"nosniff"};
 const send=(x:unknown,status=200)=>new Response(JSON.stringify(x),{status,headers});
 if(req.method==="OPTIONS")return new Response(null,{status:204,headers});
 if(req.method==="GET")return send({status:"ok",version:9});
 if(req.method!=="POST")return send({error:"Metode tidak tersedia."},405);
 try{
 const raw=await req.text();if(raw.length>300000)return send({error:"Data terlalu besar."},413);
 const {action,payload={}}=JSON.parse(raw);if(!userActions.has(action)&&!adminActions.has(action))return send({error:"Aksi tidak tersedia."},400);
 let actor=null,actor_email=null;
 if(adminActions.has(action)){
 const auth=req.headers.get("authorization");if(!auth?.startsWith("Bearer "))return send({error:"Akses khusus panitia."},401);
 const u=await fetch(base+"/auth/v1/user",{headers:{apikey:key,Authorization:auth}});if(!u.ok)return send({error:"Sesi berakhir."},401);const verified=await u.json();actor=verified.id;actor_email=verified.email;if(!actor||!actor_email)return send({error:"Akses khusus panitia."},403);
 }
 const isAdmin=adminActions.has(action);const response=await fetch(base+"/rest/v1/rpc/"+(action==="masterExport"?"santa_v2_master_export":["adminList","progressReport"].includes(action)?"santa_truth_committee":isAdmin?"santa_v2_admin_activity_rpc":"santa_v2_rpc"),{method:"POST",headers:{apikey:key,Authorization:"Bearer "+key,"Content-Type":"application/json"},body:JSON.stringify(isAdmin?{action,payload,actor,actor_email}:{action,payload,actor})});const data=await response.json();
 if(!response.ok)return send({error:data.code==="P0001"?String(data.message).slice(0,250):"Data tidak valid atau permintaan gagal."},400);
 return send({data});
 }catch{return send({error:"Koneksi belum berhasil."},400)}
});