const HOST='giftedgiftempire.com';
const DB='https://mvoxizdzjmtcvokowhpd.supabase.co';
const PUBLIC_KEY='sb_publishable_5wjUjC6amD7e2H_3h_7UQw_TY6orH16';
const TTL=86400, MAX=2*1024*1024;
const headers={'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff','X-Robots-Tag':'noindex, nofollow','Referrer-Policy':'no-referrer'};
const json=(body,status=200)=>new Response(JSON.stringify(body),{status,headers});
async function rpc(name,auth,body){return fetch(DB+'/rest/v1/rpc/'+name,{method:'POST',headers:{apikey:PUBLIC_KEY,Authorization:auth,'Content-Type':'application/json'},body:JSON.stringify(body)});}
async function authorized(auth){if(!/^Bearer [A-Za-z0-9._-]+$/.test(auth))return false;const r=await rpc('invitation_free_account',auth,{});return r.ok&&(await r.json()).success===true;}
async function readLimited(request){const reader=request.body?.getReader();if(!reader)throw Error('Missing body');let size=0,text='';const decoder=new TextDecoder('utf-8',{fatal:true});try{for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>MAX){await reader.cancel();throw Error('Size limit exceeded');}text+=decoder.decode(value,{stream:true});}return JSON.parse(text+decoder.decode());}finally{reader.releaseLock();}}
function media(s,kind){if(s===''||s===undefined)return '';if(typeof s!=='string')throw Error('Invalid media');const re=kind==='image'? /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/ : /^data:audio\/(?:mpeg|mp3|wav|x-wav|wave|ogg|mp4|aac|webm|x-m4a);base64,[A-Za-z0-9+/]+={0,2}$/;if(!re.test(s)||s.length>(kind==='image'?400000:1500000))throw Error('Unsupported or oversized media');return s;}
function payload(p){if(!p||typeof p!=='object'||Array.isArray(p)||!p.data||typeof p.data!=='object'||Array.isArray(p.data))throw Error('Invalid invitation');const data=Object.create(null),entries=Object.entries(p.data);if(entries.length>110)throw Error('Too many fields');for(const [k,v] of entries){if(!/^[a-zA-Z][a-zA-Z0-9]{0,40}$/.test(k)||['constructor','prototype'].includes(k)||!(typeof v==='boolean'||(typeof v==='string'&&v.length<=1500)))throw Error('Invalid field');data[k]=v;}data.photo='';return {data,uploaded:media(p.uploaded,'image'),customTrack:media(p.customTrack,'audio'),preview:media(p.preview,'image')};}
async function digest(p){const derived=new Set(['sharePreviewTitle','sharePreviewDescription','shareCategoryLabel','shareCategoryGroup']);const sorted=Object.fromEntries(Object.keys(p.data).filter(k=>!derived.has(k)).sort().map(k=>[k,p.data[k]]));const bytes=new TextEncoder().encode(JSON.stringify({data:sorted,uploaded:p.uploaded,customTrack:p.customTrack}));return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('');}
async function shareRequest({request,env}){const url=new URL(request.url);if(url.hostname!==HOST)return json({error:'Not found'},404);if(!env.INVITATION_SHARES)return json({ready:false,error:'KV binding missing'},503);try{
if(request.method==='GET'){const id=url.searchParams.get('id');if(!id)return json({ready:true,mode:'studio-sharing',expirationHours:24,maxBytes:MAX});if(!/^[a-f0-9]{32}$/.test(id))return json({error:'Not found'},404);const raw=await env.INVITATION_SHARES.get('invite:'+id);return raw&&Date.parse(JSON.parse(raw).expiresAt)>Date.now()?new Response(raw,{headers}):json({error:'Invitation expired or not found'},404);}
if(request.method!=='POST')return json({error:'Method not allowed'},405);const auth=request.headers.get('Authorization')||'';if(request.headers.get('Origin')!==url.origin||!await authorized(auth))return json({error:'Verified studio account required'},403);if(!/^application\/json(?:;|$)/i.test(request.headers.get('Content-Type')||''))return json({error:'JSON required'},415);let p;try{p=payload(await readLimited(request));}catch(e){return json({error:e.message},400);}
if(!p.preview.startsWith('data:image/jpeg;base64,'))return json({error:'Personalized JPEG preview required'},400);
const expiresAt=new Date(Date.now()+TTL*1000).toISOString();const stored=JSON.stringify({...p,expiresAt});if(new TextEncoder().encode(stored).byteLength>MAX)return json({error:'Invitation exceeds size limit'},413);
const claim=await rpc('invitation_free_claim',auth,{p_hash:await digest(p),p_action:'share'});
if(!claim.ok)return json({error:'Allowance verification unavailable'},503);
const allowance=await claim.json();
if(allowance.allowed!==true)return json({error:allowance.reason==='daily_limit_reached'?'Both free creations have been used today. You can reopen or export an unchanged creation.':allowance.reason==='sharing_capacity'?'Today’s temporary link capacity is full. You can still download your invitation.':'Studio access is unavailable.'},403);
const id=allowance.id;if(!/^[a-f0-9]{32}$/.test(id))return json({error:'Invalid share ID'},503);
const old=await env.INVITATION_SHARES.get('invite:'+id);
if(old){const prior=JSON.parse(old);if(Date.parse(prior.expiresAt)>Date.now())return json({id,expiresAt:prior.expiresAt,preview:prior.preview,remaining:allowance.remaining});}
if(!allowance.write_allowed)return json({error:'Your link is being prepared. Wait briefly and try the same creation again; no extra daily slot is used.'},503);
await env.INVITATION_SHARES.put('invite:'+id,stored,{expirationTtl:TTL});return json({id,expiresAt,preview:p.preview,remaining:allowance.remaining},201);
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
