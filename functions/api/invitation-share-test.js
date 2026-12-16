// Private-preview sharing API. No public creation or permanent storage.
const HOST = 'invitation-studio-test.giftedgift-website.pages.dev';
const DB = 'https://mvoxizdzjmtcvokowhpd.supabase.co';
const PUBLIC_KEY = 'sb_publishable_5wjUjC6amD7e2H_3h_7UQw_TY6orH16';
const TTL = 86400;
const MAX = 2 * 1024 * 1024;
const headers = {'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff','X-Robots-Tag':'noindex, nofollow','Referrer-Policy':'no-referrer'};
const json = (body,status=200) => new Response(JSON.stringify(body),{status,headers});
async function admin(request) {
  const auth = request.headers.get('Authorization') || '';
  if (!/^Bearer [A-Za-z0-9._-]+$/.test(auth)) return false;
  const r = await fetch(DB+'/rest/v1/rpc/invitation_catalog_v1', {
    method:'POST', headers:{apikey:PUBLIC_KEY,Authorization:auth,'Content-Type':'application/json'},body:'{}'
  });
  if (!r.ok) return false;
  const c = await r.json();
  return c.enabled === false && c.preview === true;
}
async function readLimited(request) {
  const reader = request.body?.getReader();
  if (!reader) throw Error('Missing body');
  let size=0; const decoder=new TextDecoder('utf-8',{fatal:true}); let text='';
  try { for (;;) { const {done,value}=await reader.read(); if(done)break; size+=value.byteLength; if(size>MAX){await reader.cancel();throw Error('Size limit exceeded');} text+=decoder.decode(value,{stream:true}); } return JSON.parse(text+decoder.decode()); }
  finally {reader.releaseLock();}
}
function media(s,kind) {
  if(s==='' || s===undefined) return '';
  if(typeof s!=='string')throw Error('Invalid media');
  const re=kind==='image'? /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/ : /^data:audio\/(?:mpeg|mp3|wav|x-wav|wave|ogg|mp4|aac|webm|x-m4a);base64,[A-Za-z0-9+/]+={0,2}$/;
  if(!re.test(s))throw Error('Unsupported media format');
  if(s.length>(kind==='image'?400000:1500000))throw Error('Media too large');
  return s;
}
function payload(p) {
  if(!p||typeof p!=='object'||Array.isArray(p)||!p.data||typeof p.data!=='object'||Array.isArray(p.data))throw Error('Invalid invitation');
  const data=Object.create(null); const entries=Object.entries(p.data);
  if(entries.length>110)throw Error('Too many fields');
  for(const [k,v] of entries){if(!/^[a-zA-Z][a-zA-Z0-9]{0,40}$/.test(k)||['constructor','prototype'].includes(k)||!(typeof v==='boolean'||(typeof v==='string'&&v.length<=1500)))throw Error('Invalid field');data[k]=v;}
  // Preview test accepts only uploaded photos, not third-party image URLs.
  data.photo='';
  return {data,uploaded:media(p.uploaded,'image'),customTrack:media(p.customTrack,'audio'),preview:media(p.preview,'image')};
}
export async function onRequest({request,env}) {
  const url=new URL(request.url);
  if(url.hostname!==HOST)return json({error:'Not found'},404);
  if(!env.INVITATION_SHARES)return json({ready:false,error:'KV binding missing'},503);
  try {
    if(request.method==='GET') {
      const id=url.searchParams.get('id');
      if(!id)return json({ready:true,mode:'private-sharing-test',expirationHours:24,maxBytes:MAX});
      if(!/^[a-f0-9]{32}$/.test(id))return json({error:'Not found'},404);
      const raw=await env.INVITATION_SHARES.get('invite:'+id);
      if(!raw)return json({error:'Invitation expired or not found'},404);
      return new Response(raw,{headers});
    }
    if(request.method!=='POST')return json({error:'Method not allowed'},405);
    if(request.headers.get('Origin')!==url.origin || !await admin(request))return json({error:'Administrator preview required'},403);
    if(!/^application\/json(?:;|$)/i.test(request.headers.get('Content-Type')||''))return json({error:'JSON required'},415);
    let p;try{p=payload(await readLimited(request));}catch(e){return json({error:e.message},400);}
    const id=Array.from(crypto.getRandomValues(new Uint8Array(16)),b=>b.toString(16).padStart(2,'0')).join('');
    const expiresAt=new Date(Date.now()+TTL*1000).toISOString();
    const stored=JSON.stringify({...p,expiresAt});
    if(new TextEncoder().encode(stored).byteLength>MAX)return json({error:'Invitation exceeds size limit'},413);
    await env.INVITATION_SHARES.put('invite:'+id,stored,{expirationTtl:TTL});
    return json({id,expiresAt},201);
  } catch {return json({error:'Sharing test unavailable'},503);}
}
