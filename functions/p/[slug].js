// GiftedGift Empire – dedicated landing routes. Only public Supabase configuration.
const authURL='https://mvoxizdzjmtcvokowhpd.supabase.co', publicKey='sb_publishable_5wjUjC6amD7e2H_3h_7UQw_TY6orH16', owner='57a302e5-9a38-443b-8568-cc32c5a91bdf';
const headers={'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'};
const reply=(body,status=200)=>Response.json(body,{status,headers});
const esc=s=>s.replaceAll('&','&amp;').replaceAll('"','&quot;').replaceAll('<','&lt;').replaceAll('>','&gt;');
function link(s){try{let u=new URL(s);return u.protocol==='https:'&&!u.username&&!u.password}catch{return false}}
const valid=s=>typeof s==='string'&&/^[a-z0-9]+(-[a-z0-9]+)*$/.test(s)&&s.length<=64&&!['manage','go'].includes(s);
async function init(db){
 await db.batch([
 'CREATE TABLE IF NOT EXISTS lp_pages(slug TEXT PRIMARY KEY,draft TEXT,live TEXT,views INTEGER DEFAULT 0,clicks INTEGER DEFAULT 0)',
 'CREATE TABLE IF NOT EXISTS lp_versions(id TEXT PRIMARY KEY,slug TEXT,meta TEXT,stamp TEXT)',
 'CREATE TABLE IF NOT EXISTS lp_parts(id TEXT,n INTEGER,data TEXT,PRIMARY KEY(id,n))'
 ].map(q=>db.prepare(q)));
}
async function load(db,id){
 const {results}=await db.prepare('SELECT data FROM lp_parts WHERE id=? ORDER BY n').bind(id).all();
 return results.map(x=>x.data).join('');
}
async function admin(r,db){
 if(r.method!=='POST'||r.headers.get('Origin')!==new URL(r.url).origin)return reply('Access denied',403);
 const token=r.headers.get('Authorization')||'';
 if(!token.startsWith('Bearer '))return reply('Sign in again',401);
 const check=await fetch(authURL+'/auth/v1/user',{headers:{apikey:publicKey,Authorization:token}});
 if(!check.ok||(await check.json()).id!==owner)return reply('Admin sign-in required',403);
 if(!db)return reply('Connect the LANDING_DB database in Cloudflare Pages first.',503);
 const x=await r.json(); const {action,slug}=x;
 await init(db);
 const sql=(q,...a)=>db.prepare(q).bind(...a);
 if(action==='list')return reply((await sql('SELECT p.*,v.meta,v.stamp FROM lp_pages p JOIN lp_versions v ON p.draft=v.id ORDER BY stamp DESC').all()).results);
 if(!valid(slug))return reply('Choose a short link with lowercase letters, digits and hyphens.',400);
 const p=await sql('SELECT * FROM lp_pages WHERE slug=?',slug).first();
 if(action==='open'&&p)return reply({html:await load(db,p.draft),rev:p.draft,meta:JSON.parse((await sql('SELECT meta FROM lp_versions WHERE id=?',p.draft).first()).meta)});
 if((p?.draft||'')!==x.rev)return reply('This link is in use or the page changed. Reopen the latest draft.',409);
 if(action==='save'){
  const {title,description,image,buy,source}=x.meta;
  if(![title,description,image,buy,source].every(t=>typeof t==='string'&&t.length<=2048)||!title.trim()||!link(buy)||!link(source)||image&&!link(image)||typeof x.html!=='string'||!x.html.trim()||new TextEncoder().encode(x.html).length>12000000)return reply('Check the title, HTTPS links and 12 MB HTML limit.',400);
  const id=crypto.randomUUID(), ops=[sql('INSERT INTO lp_versions VALUES(?,?,?,?)',id,slug,JSON.stringify({title,description,image,buy,source}),new Date().toISOString())];
  for(let n=0,i=0;i<x.html.length;n++){
   let j=i+200000;if(/[\uD800-\uDBFF]/.test(x.html[j-1]))j--;
   ops.push(sql('INSERT INTO lp_parts VALUES(?,?,?)',id,n,x.html.slice(i,j)));i=j;
  }
  ops.push(p?sql('UPDATE lp_pages SET draft=? WHERE slug=? AND draft=?',id,slug,x.rev):sql('INSERT INTO lp_pages(slug,draft) VALUES(?,?)',slug,id));
  const result=await db.batch(ops);
  if(!result.at(-1).meta.changes)return reply('Draft changed. Reload the page.',409);
 }else if(p&&['publish','unpublish'].includes(action)){
  const result=await sql('UPDATE lp_pages SET live=? WHERE slug=? AND draft=?',action==='publish'?p.draft:null,slug,x.rev).run();
  if(!result.meta.changes)return reply('Draft changed. Reload the page.',409);
 }else return reply('Page unavailable',404);
 // Restrict cleanup to retired versions for this page.
 const retired='SELECT id FROM lp_versions WHERE slug=? AND id NOT IN (SELECT draft FROM lp_pages WHERE slug=? UNION SELECT live FROM lp_pages WHERE slug=? AND live IS NOT NULL)';
 await db.batch([sql('DELETE FROM lp_parts WHERE id IN ('+retired+')',slug,slug,slug),sql('DELETE FROM lp_versions WHERE id IN ('+retired+')',slug,slug,slug)]);
 return reply({ok:true});
}
export async function onRequest(ctx){
 const {request:r,env,params}=ctx,db=env.LANDING_DB,u=new URL(r.url);
 try{
  if(params.slug==='manage')return await admin(r,db);
  const go=params.slug==='go',slug=go?u.searchParams.get('page'):params.slug;
  if(db&&slug==='sitemap.xml'&&r.method==='GET'){
   const pages=await db.prepare('SELECT slug FROM lp_pages WHERE live IS NOT NULL').all();
   return new Response('<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">'+pages.results.map(p=>'<url><loc>'+esc(u.origin)+'/p/'+esc(p.slug)+'</loc></url>').join('')+'</urlset>',{headers:{...headers,'Content-Type':'application/xml'}})
  }
  if(!db||!valid(slug)||!['GET','HEAD'].includes(r.method))return reply('Page unavailable',404);
  const page=await db.prepare('SELECT v.id,v.meta FROM lp_pages p JOIN lp_versions v ON p.live=v.id WHERE p.slug=?').bind(slug).first();
  if(!page)return reply('Page unavailable',404);
  const m=JSON.parse(page.meta);
  if(r.method==='GET')ctx.waitUntil(db.prepare('UPDATE lp_pages SET '+(go?'clicks=clicks+1':'views=views+1')+' WHERE slug=?').bind(slug).run());
  if(go)return new Response(null,{status:302,headers:{...headers,Location:new URL(m.buy).href}});
  const html=await load(db,page.id);
  const target=u.origin+'/p/go?page='+slug;
  const src=html.replace(/(<a\b[^>]*?\shref\s*=\s*)(["'])(.*?)\2/gi,(a,b,q,v)=>b+q+(v.replaceAll('&amp;','&')===m.source?target:v)+q)
    .replace(/<a\b(?=[^>]*\shref\s*=\s*["']https?:)/gi,'<a target="_top"');
  const doc='<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>'+esc(m.title)+'</title><meta name="description" content="'+esc(m.description)+'"><link rel="canonical" href="'+esc(u.origin+'/p/'+slug)+'"><meta property="og:title" content="'+esc(m.title)+'"><meta property="og:description" content="'+esc(m.description)+'">'+(m.image?'<meta property="og:image" content="'+esc(m.image)+'">':'')+'<style>body{margin:0}iframe{display:block;width:100%;height:100vh;height:100dvh;border:0}</style></head><body><iframe title="'+esc(m.title)+'" sandbox="allow-scripts allow-top-navigation-by-user-activation" srcdoc="'+esc(src)+'"></iframe></body></html>';
  return new Response(doc,{headers:{...headers,'Content-Type':'text/html;charset=UTF-8','Content-Security-Policy':"frame-ancestors 'none'; object-src 'none'; base-uri 'none'; connect-src 'none'; form-action 'none'; script-src 'unsafe-inline'; frame-src 'self'"}});
 }catch{return reply('Page service unavailable. Check the database binding and Pages logs.',503)}
}
