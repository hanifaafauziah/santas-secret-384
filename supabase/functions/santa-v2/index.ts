const base=Deno.env.get("SUPABASE_URL")!,key=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const TRUTH_TOKEN_URL=Deno.env.get("TRUTH_TOKEN_URL")||"https://auth.p3mdi.id/application/o/token/";
const CORE_ME_URL=Deno.env.get("CORE_ME_URL")||"https://core.p3mdi.id/v1/me";
const TRUTH_CLIENT_ID=Deno.env.get("TRUTH_CLIENT_ID")||"eQnOpRgcnP5q6F29_a4Q4BkxOu-naRUaRqUcmQ8iF04";
const ALLOWED_REDIRECT_ORIGINS=new Set((Deno.env.get("TRUTH_ALLOWED_REDIRECT_ORIGINS")||"").split(",").map(s=>s.trim().replace(/\/+$/,"")).filter(Boolean));
const publicActions=new Set(["status","ssoExchange"]),userActions=new Set(["lookup","confirm","reveal","given"]),adminActions=new Set(["adminList","import","randomize","release","resetIndividual","resetProgress","resetRandomization","requestPreview","requestApply","categoryPreview","categoryApply","requestCancel","activityList","adminLogin","adminLogout","exportAll","exportFiltered","copyPending","masterExport"]);

class HttpError extends Error{
 status:number;
 constructor(status:number,message:string){super(message);this.status=status}
}

interface TruthIdentity{
 coreMemberId:string;
 fullName:string;
 rawCode:string;
 normalized:string;
}

function normalizeSourceCode(raw:unknown):{rawCode:string;normalized:string}|null{
 if(typeof raw!=="string")return null;
 const rawCode=raw.trim();
 if(!/^[0-9]{1,12}$/.test(rawCode))return null;
 return {rawCode,normalized:rawCode.replace(/^0+/,"")||"0"};
}

function isAllowedRedirectUri(uri:unknown,requestOrigin:string|null):string|null{
 if(typeof uri!=="string"||uri.length>512)return null;
 let parsed:URL;
 try{parsed=new URL(uri)}catch{return null}
 if(parsed.pathname!=="/"||parsed.search||parsed.hash)return null;
 const origin=parsed.origin;
 if(ALLOWED_REDIRECT_ORIGINS.size>0){
  return ALLOWED_REDIRECT_ORIGINS.has(origin)?parsed.toString():null;
 }
 const isLocal=parsed.protocol==="http:"&&(parsed.hostname==="localhost"||parsed.hostname==="127.0.0.1");
 if(isLocal)return parsed.toString();
 if(parsed.protocol==="https:"&&requestOrigin&&origin===requestOrigin.replace(/\/+$/,""))return parsed.toString();
 return null;
}

async function fetchWithTimeout(url:string,init:RequestInit,ms=10000):Promise<Response>{
 const controller=new AbortController();
 const timer=setTimeout(()=>controller.abort(),ms);
 try{return await fetch(url,{...init,signal:controller.signal})}finally{clearTimeout(timer)}
}

async function verifyTruthParticipant(authHeader:string|null):Promise<TruthIdentity>{
 if(!authHeader||!authHeader.startsWith("Bearer ")||authHeader.slice(7).trim().length===0){
  throw new HttpError(401,"Silakan masuk menggunakan akun P3MDI Truth.");
 }
 let res:Response;
 try{
  res=await fetchWithTimeout(CORE_ME_URL,{headers:{Authorization:authHeader,Accept:"application/json"}});
 }catch{
  throw new HttpError(503,"Layanan verifikasi P3MDI sedang sibuk. Coba lagi sebentar.");
 }
 if(res.status===401)throw new HttpError(401,"Sesi P3MDI Truth berakhir. Silakan masuk kembali.");
 if(res.status===403)throw new HttpError(403,"Akun P3MDI Truth tidak memiliki akses peserta.");
 if(!res.ok)throw new HttpError(503,"Layanan verifikasi P3MDI sedang sibuk. Coba lagi sebentar.");
 const me=await res.json();
 if(me?.is_active!==true)throw new HttpError(403,"Akun P3MDI Truth tidak aktif.");
 const code=normalizeSourceCode(me?.source_code);
 if(!code)throw new HttpError(403,"Nomor serdik pada profil P3MDI Core tidak ditemukan. Hubungi panitia.");
 return {coreMemberId:String(me.id||""),fullName:String(me.full_name||""),rawCode:code.rawCode,normalized:code.normalized};
}

async function callParticipantRpc(action:string,payload:Record<string,unknown>,identity:TruthIdentity){
 const run=async(nosis:string)=>{
  const rpcPayload={...payload,nosis};
  const response=await fetch(base+"/rest/v1/rpc/santa_v2_rpc",{method:"POST",headers:{apikey:key,Authorization:"Bearer "+key,"Content-Type":"application/json"},body:JSON.stringify({action,payload:rpcPayload,actor:null})});
  const data=await response.json();
  return {response,data,usedNosis:nosis};
 };
 const first=await run(identity.normalized);
 if(!first.response.ok&&first.data?.code==="P0001"&&String(first.data?.message||"").includes("Nomor serdik tidak ditemukan")&&identity.normalized!==identity.rawCode){
  return await run(identity.rawCode);
 }
 return first;
}

async function recordSsoAudit(coreMemberId:string,nosis:string,action:string){
 try{
  await fetch(base+"/rest/v1/santa_v2_sso_audit",{method:"POST",headers:{apikey:key,Authorization:"Bearer "+key,"Content-Type":"application/json",Prefer:"return=minimal"},body:JSON.stringify({core_member_id:coreMemberId,nosis,action})});
 }catch{
  // Best-effort audit; never block participant reveal.
 }
}

Deno.serve(async req=>{
 const headers={"Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"authorization, apikey, content-type","Access-Control-Allow-Methods":"POST, OPTIONS, GET","Cache-Control":"no-store","Content-Type":"application/json","X-Content-Type-Options":"nosniff"};
 const send=(x:unknown,status=200)=>new Response(JSON.stringify(x),{status,headers});
 if(req.method==="OPTIONS")return new Response(null,{status:204,headers});
 if(req.method==="GET")return send({status:"ok",version:9});
 if(req.method!=="POST")return send({error:"Metode tidak tersedia."},405);
 try{
  const raw=await req.text();if(raw.length>300000)return send({error:"Data terlalu besar."},413);
  const {action,payload={}}=JSON.parse(raw);
  if(!publicActions.has(action)&&!userActions.has(action)&&!adminActions.has(action))return send({error:"Aksi tidak tersedia."},400);

  if(action==="ssoExchange"){
   const code=typeof payload?.code==="string"?payload.code.trim():"";
   const verifier=typeof payload?.code_verifier==="string"?payload.code_verifier.trim():"";
   const redirectUri=isAllowedRedirectUri(payload?.redirect_uri,req.headers.get("origin"));
   if(!code||code.length>512||!/^[A-Za-z0-9\-._~]{43,128}$/.test(verifier)||!redirectUri){
    return send({error:"Permintaan login P3MDI Truth tidak valid."},400);
   }
   const form=new URLSearchParams({grant_type:"authorization_code",client_id:TRUTH_CLIENT_ID,code,code_verifier:verifier,redirect_uri:redirectUri});
   let tokenRes:Response;
   try{
    tokenRes=await fetchWithTimeout(TRUTH_TOKEN_URL,{method:"POST",headers:{"Content-Type":"application/x-www-form-urlencoded",Accept:"application/json"},body:form.toString()});
   }catch{
    return send({error:"Layanan login P3MDI Truth sedang sibuk. Coba lagi sebentar."},503);
   }
   const tokenJson=await tokenRes.json().catch(()=>null);
   if(!tokenRes.ok||typeof tokenJson?.access_token!=="string"||!tokenJson.access_token){
    return send({error:"Sesi login P3MDI Truth tidak valid atau sudah kedaluwarsa. Silakan masuk kembali."},401);
   }
   const identity=await verifyTruthParticipant("Bearer "+tokenJson.access_token);
   const {response,data}=await callParticipantRpc("lookup",{},identity);
   if(!response.ok)return send({error:data?.code==="P0001"?String(data.message).slice(0,250):"Data tidak valid atau permintaan gagal."},400);
   return send({data:{access_token:tokenJson.access_token,expires_in:tokenJson.expires_in??900,participant:data}});
  }

  if(userActions.has(action)){
   const identity=await verifyTruthParticipant(req.headers.get("authorization"));
   const {response,data,usedNosis}=await callParticipantRpc(action,payload&&typeof payload==="object"?payload:{},identity);
   if(!response.ok)return send({error:data?.code==="P0001"?String(data.message).slice(0,250):"Data tidak valid atau permintaan gagal."},400);
   if(action==="confirm"||action==="reveal"||action==="given"){
    await recordSsoAudit(identity.coreMemberId,usedNosis,action);
   }
   return send({data});
  }

  let actor=null,actor_email=null;
  if(adminActions.has(action)){
   const auth=req.headers.get("authorization");if(!auth?.startsWith("Bearer "))return send({error:"Akses khusus panitia."},401);
   const u=await fetch(base+"/auth/v1/user",{headers:{apikey:key,Authorization:auth}});if(!u.ok)return send({error:"Sesi berakhir."},401);const verified=await u.json();actor=verified.id;actor_email=verified.email;if(!actor||!actor_email)return send({error:"Akses khusus panitia."},403);
  }
  const isAdmin=adminActions.has(action);const response=await fetch(base+"/rest/v1/rpc/"+(action==="masterExport"?"santa_v2_master_export":isAdmin?"santa_v2_admin_activity_rpc":"santa_v2_rpc"),{method:"POST",headers:{apikey:key,Authorization:"Bearer "+key,"Content-Type":"application/json"},body:JSON.stringify(isAdmin?{action,payload,actor,actor_email}:{action,payload,actor})});const data=await response.json();
  if(!response.ok)return send({error:data.code==="P0001"?String(data.message).slice(0,250):"Data tidak valid atau permintaan gagal."},400);
  return send({data});
 }catch(e){
  if(e instanceof HttpError)return send({error:e.message},e.status);
  return send({error:"Koneksi belum berhasil."},400);
 }
});
