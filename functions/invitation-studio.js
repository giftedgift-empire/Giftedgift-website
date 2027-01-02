const HOST='giftedgiftempire.com';
const DB='https://mvoxizdzjmtcvokowhpd.supabase.co';
const TTL=86400, MAX=2*1024*1024;
const headers={'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff','X-Robots-Tag':'noindex, nofollow','Referrer-Policy':'no-referrer'};
const json=(body,status=200)=>new Response(JSON.stringify(body),{status,headers});
const sessionKey='__Host-ggeStudio';
const randomId=()=>crypto.randomUUID().replaceAll('-','');
const cookie=(value,seconds)=>sessionKey+'='+value+'; Secure; HttpOnly; SameSite=Lax; Path=/; Max-Age='+seconds;
const resultCookie=(data,value,seconds)=>new Response(JSON.stringify(data),{headers:{...headers,'Set-Cookie':cookie(value,seconds)}});
function token(req){return req.headers.get('Cookie')?.match(/(?:^|;\s*)__Host-ggeStudio=([a-f0-9]{64})(?:;|$)/)?.[1]}
async function session(req,env){
 const t=token(req);if(!t)return null;
 const raw=await env.INVITATION_SHARES.get('access:'+t);
 if(!raw)return null;const item=JSON.parse(raw);
 return item.until>Date.now()?item:null
}
// Fixed, read-only catalogue queries. No visitor email is used as an identity.
class StudioFailure extends Error {}
async function readRows(env,path){
 const key=String(env.SUPABASE_SERVICE_ROLE_KEY||'').trim();
 const h={apikey:key,Accept:'application/json'};
 if(!key.startsWith('sb_secret_')) h.Authorization='Bearer '+key;
 const part=path.split('?')[0].replace('invitation_','');
 for(let i=0;i<2;i++){
  let r;
  try {
   r=await fetch(DB+'/rest/v1/'+path,{headers:h,redirect:'manual'});
   if(r.ok){
    const rows=await r.json();
    if(Array.isArray(rows))return rows;
   } else {
    const body=await r.json().catch(()=>({}));
    const code=String(body?.code||'');
    const suffix=/^(?:[0-9A-Z]{5}|PGRST[0-9]{3})$/.test(code)?' '+code:'';
    if(i===0&&r.status>=500)continue;
    throw new StudioFailure('Studio '+part+' unavailable ('+r.status+suffix+').');
   }
  } catch(e){if(e instanceof StudioFailure)throw e}
 }
 throw new StudioFailure('Studio '+part+' connection failed.');
}
async function available(env){
 const [s]=await readRows(env,'invitation_settings?select=currency,all_free,enabled&id=eq.1');
 return s?.all_free===true&&s.enabled===true?s:null
}
async function catalog(env,lang){
 if(!['en','fr','es','ar','nl','de','it','pt','zh-CN','zh-TW','ja','ko','hi','tr','ru','ta'].includes(lang))return json({error:'Invalid language'},400);
 const s=await available(env);if(!s)return json({error:'Studio temporarily closed.'},403);
 const suffix='&active=eq.true&order=sort_order.asc';
 const [categories,designs,music,texts]=await Promise.all([
 'invitation_categories?select=id,label,category_group,price,is_free,active'+suffix,
 'invitation_designs?select=id,kind,tier,fixed_price,active'+suffix,
 'invitation_music?select=id,active'+suffix,
 'invitation_sample_messages?select=category_id,message&language_code=eq.'+lang+suffix
 ].map(p=>readRows(env,p)));
 const messages=Object.create(null),ids=new Set(categories.map(c=>c.id));
 for(const row of texts)if(ids.has(row.category_id))(messages[row.category_id]??=[]).push(row.message);
 return json({currency:s.currency,all_free:true,enabled:true,categories,designs,music,messages})
}
async function entry({request:r,env},q){
 let stage='session lookup';
 try{
 if(!env.INVITATION_SHARES||!env.SUPABASE_SERVICE_ROLE_KEY)return json({error:'Studio settings are incomplete.'},503);
 const op=q.get('access');
 if(op==='catalog'&&r.method==='GET'){
  if(!await session(r,env))return json({error:'Enter your email to continue.'},401);
  return await catalog(env,q.get('lang'));
 }
 if(r.method!=='POST'||r.headers.get('Origin')!=='https://'+HOST||!/^application\/json\b/i.test(r.headers.get('content-type')||''))return json({error:'Invalid request.'},403);
 if(op==='leave'){
  const t=token(r);if(t)await env.INVITATION_SHARES.delete('access:'+t);
  return resultCookie({success:true},'',0)
 }
 if(op!=='join')return json({error:'Unavailable'},404);
 stage='request';
 const p=await readLimited(r),email=String(p.email||'').trim();
 if(p.consent!==true||p.website||email.length>254||!/^\S+@[^\s@]+\.[^\s@]+$/.test(email)||typeof p.turnstileToken!=='string'||!p.turnstileToken||p.turnstileToken.length>2048)return json({error:'Check your email address and security check.'},400);
 stage='catalogue';
 const cat=await catalog(env,'en');if(!cat.ok)return cat;
 stage='newsletter connection';
 const response=await fetch(DB+'/functions/v1/newsletter-subscribe',{method:'POST',redirect:'manual',headers:{Origin:'https://'+HOST,'Content-Type':'application/json'},body:JSON.stringify({name:'',email,website:'',consent:true,turnstileToken:p.turnstileToken})});
 stage='newsletter response ('+response.status+')';
 const data=await response.json();
 if(!response.ok||data.success!==true||data.subscribed===false)return json({error:'Subscription was not accepted. Please check the address and retry.'},400);
 stage='session storage';
 const t=randomId()+randomId(),seconds=30*86400;
 await env.INVITATION_SHARES.put('access:'+t,JSON.stringify({until:Date.now()+seconds*1000}),{expirationTtl:seconds});
 stage='session cookie';
 const out=new Headers(headers);
 out.set('Set-Cookie',cookie(t,seconds));
 return new Response(cat.body,{headers:out});
 }catch(e){return json({error:e instanceof StudioFailure?e.message:'Studio could not complete '+stage+'.'},503)}
}

async function readLimited(request){const reader=request.body?.getReader();if(!reader)throw Error('Missing body');let size=0,text='';const decoder=new TextDecoder('utf-8',{fatal:true});try{for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>MAX){await reader.cancel();throw Error('Size limit exceeded');}text+=decoder.decode(value,{stream:true});}return JSON.parse(text+decoder.decode());}finally{reader.releaseLock();}}
function media(s,kind){if(s===''||s===undefined)return '';if(typeof s!=='string')throw Error('Invalid media');const re=kind==='image'? /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/ : /^data:audio\/(?:mpeg|mp3|wav|x-wav|wave|ogg|mp4|aac|webm|x-m4a);base64,[A-Za-z0-9+/]+={0,2}$/;if(!re.test(s)||s.length>(kind==='image'?400000:1500000))throw Error('Unsupported or oversized media');return s;}
function payload(p){if(!p||typeof p!=='object'||Array.isArray(p)||!p.data||typeof p.data!=='object'||Array.isArray(p.data))throw Error('Invalid invitation');const data=Object.create(null),entries=Object.entries(p.data);if(entries.length>110)throw Error('Too many fields');for(const [k,v] of entries){if(!/^[a-zA-Z][a-zA-Z0-9]{0,40}$/.test(k)||['constructor','prototype'].includes(k)||!(typeof v==='boolean'||(typeof v==='string'&&v.length<=1500)))throw Error('Invalid field');data[k]=v;}data.photo='';return {data,uploaded:media(p.uploaded,'image'),customTrack:media(p.customTrack,'audio'),preview:media(p.preview,'image')};}
async function digest(p){const derived=new Set(['sharePreviewTitle','sharePreviewDescription','shareCategoryLabel','shareCategoryGroup']);const sorted=Object.fromEntries(Object.keys(p.data).filter(k=>!derived.has(k)).sort().map(k=>[k,p.data[k]]));const bytes=new TextEncoder().encode(JSON.stringify({data:sorted,uploaded:p.uploaded,customTrack:p.customTrack}));return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('');}
async function shareRequest({request,env}){const url=new URL(request.url);if(url.hostname!==HOST)return json({error:'Not found'},404);if(!env.INVITATION_SHARES)return json({ready:false,error:'KV binding missing'},503);try{
if(request.method==='GET'){const id=url.searchParams.get('id');if(!id)return json({ready:true,mode:'studio-sharing',expirationHours:24,maxBytes:MAX});if(!/^[a-f0-9]{32}$/.test(id))return json({error:'Not found'},404);const raw=await env.INVITATION_SHARES.get('invite:'+id);return raw&&Date.parse(JSON.parse(raw).expiresAt)>Date.now()?new Response(raw,{headers}):json({error:'Invitation expired or not found'},404);}
if(request.method!=='POST')return json({error:'Method not allowed'},405);if(request.headers.get('Origin')!==url.origin||!await session(request,env))return json({error:'Refresh the Studio to restore access.'},403);
if(!await available(env))return json({error:'Studio temporarily closed.'},403);
if(!/^application\/json(?:;|$)/i.test(request.headers.get('Content-Type')||''))return json({error:'JSON required'},415);let p;try{p=payload(await readLimited(request));}catch(e){return json({error:e.message},400);}
if(!p.preview.startsWith('data:image/jpeg;base64,'))return json({error:'Personalized JPEG preview required'},400);
const expiresAt=new Date(Date.now()+TTL*1000).toISOString();const stored=JSON.stringify({...p,expiresAt});if(new TextEncoder().encode(stored).byteLength>MAX)return json({error:'Invitation exceeds size limit'},413);
const id=randomId();
const counter='studio-count:'+new Date().toISOString().slice(0,10);
const count=Number(await env.INVITATION_SHARES.get(counter)||0);
if(count>=150)return json({error:'Today’s sharing capacity is full. Downloads remain available.'},429);
await env.INVITATION_SHARES.put(counter,String(count+1),{expirationTtl:2*TTL});
await env.INVITATION_SHARES.put('invite:'+id,stored,{expirationTtl:TTL});return json({id,expiresAt,preview:p.preview},201);
}catch{return json({error:'Sharing unavailable. Retry the same invitation; the daily slot is not deducted twice.'},503);}}

// Dedicated Pages route. Let the existing product router handle every other slug.
const privateHeaders={'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','X-Robots-Tag':'noindex, nofollow'};
function esc(x){
 return String(x).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
}
export async function onRequest(ctx){
 const {request,env}=ctx,u=new URL(request.url),q=u.searchParams;
 if(u.hostname==='www.'+HOST && ['GET','HEAD'].includes(request.method)){
  u.hostname=HOST;return Response.redirect(u.toString(),302);
 }
 if(u.hostname!==HOST)return json({error:'Unavailable on this host'},404);
 if(q.has('access'))return entry(ctx,q);
 if(q.get('share')==='1')return shareRequest(ctx);
 if(!['GET','HEAD'].includes(request.method))return json({error:'Method not allowed'},405);
 if(q.get('check')==='1'){
   const asset=await env.ASSETS.fetch(new URL('/invitation-studio',u));
   const page=asset.ok&&(await asset.text()).includes('GGE_STUDIO_PROD_318');
   const binding=!!env.INVITATION_SHARES;
   return json({page,storageBound:binding,ready:page&&binding},page&&binding?200:503);
 }
 try{
  let meta='';
  if(q.has('guest')||q.has('personal-preview')){
   const id=q.get('guest');
   if(!/^[a-f0-9]{32}$/.test(id||''))return json({error:'Invalid link'},404);
   if(!env.INVITATION_SHARES)return json({error:'Sharing unavailable'},503);
   const item=JSON.parse(await env.INVITATION_SHARES.get('invite:'+id)||'null');
   if(!(Date.parse(item?.expiresAt)>Date.now()))return new Response('This invitation has expired or is unavailable. Please ask the sender for a new link.',{status:404,headers:privateHeaders});
   if(q.has('personal-preview')){
    if(!/^data:image\/jpeg;base64,[a-zA-Z0-9+/]+=*$/.test(item.preview))return json({error:'No picture'},404);
    const bytes=Uint8Array.from(atob(item.preview.split(',')[1]),ch=>ch.charCodeAt(0));
    return new Response(request.method==='HEAD'?null:bytes,{headers:{...privateHeaders,'Content-Type':'image/jpeg','Content-Length':String(bytes.length)}});
   }
   const url='https://'+HOST+'/invitation-studio?guest='+id;
   const title=String(item.data?.sharePreviewTitle||'GiftedGift Empire').slice(0,120);
   const desc=String(item.data?.sharePreviewDescription||'Open your special invitation').slice(0,300);
   meta=Object.entries({'og:type':'website','og:site_name':'GiftedGift Empire','og:url':url,'og:title':title,'og:description':desc,'og:image':url+'&personal-preview=1','og:image:type':'image/jpeg','og:image:width':'1200','og:image:height':'630','twitter:card':'summary_large_image','twitter:title':title,'twitter:description':desc,'twitter:image':url+'&personal-preview=1'}).map(([k,v])=>'<meta '+(k.startsWith('og:')?'property':'name')+'="'+k+'" content="'+esc(v)+'">').join('');
  }
  const asset=await env.ASSETS.fetch(new URL('/invitation-studio',u));
  if(!asset.ok)return json({error:'Studio page missing'},503);
  const h={...privateHeaders,'Content-Type':'text/html; charset=utf-8'};
  if(request.method==='HEAD')return new Response(null,{headers:h});
  if(!meta)return new Response(asset.body,{headers:h});
  const html=(await asset.text()).replace('<head>',()=>'<head>'+meta);
  return new Response(html,{headers:h});
 }catch{return json({error:'Please retry opening the invitation.'},503)}
}
