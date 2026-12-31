// GiftedGift Empire – dedicated landing routes. Only public Supabase configuration.
const authURL='https://mvoxizdzjmtcvokowhpd.supabase.co', publicKey='sb_publishable_5wjUjC6amD7e2H_3h_7UQw_TY6orH16', owner='57a302e5-9a38-443b-8568-cc32c5a91bdf';
const headers={'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'};
const reply=(body,status=200)=>Response.json(body,{status,headers});
// Additional Pages Function at /p/home-cards. Existing published pages remain untouched.
const setup = 'CREATE TABLE IF NOT EXISTS lp_home_cards(slug TEXT PRIMARY KEY, visible INTEGER NOT NULL, price TEXT NOT NULL)';
export async function onRequest({request:r,env:{LANDING_DB:db}}){
 try {
  if(!db)return reply('Missing LANDING_DB',503);
  if(r.method==='GET'){
   const ready=await db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='lp_home_cards'").first();
   const query=ready?
    "SELECT p.slug,v.meta,c.price FROM lp_pages p JOIN lp_versions v ON p.live=v.id LEFT JOIN lp_home_cards c ON c.slug=p.slug WHERE c.visible=1 OR (c.slug IS NULL AND p.slug='giftana') ORDER BY v.stamp DESC":
    "SELECT p.slug,v.meta,NULL AS price FROM lp_pages p JOIN lp_versions v ON p.live=v.id WHERE p.slug='giftana'";
   const {results}=await db.prepare(query).all();
   return reply(results.map(({slug,meta,price})=>{
     const {title,description,image}=JSON.parse(meta);
     return {slug,title,description,image,price:price??'6.99'};
   }));
  }
  if(r.method!=='POST'||r.headers.get('Origin')!==new URL(r.url).origin)return reply('Access denied',403);
  const token=r.headers.get('Authorization')||'';
  if(!token.startsWith('Bearer '))return reply('Sign in again',401);
  const check=await fetch(authURL+'/auth/v1/user',{headers:{apikey:publicKey,Authorization:token}});
  if(!check.ok||(await check.json()).id!==owner)return reply('Administrator required',403);
  const {slug,visible,price}=await r.json();
  if(typeof slug!=='string'||!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug)||slug.length>64||typeof visible!=='boolean'||typeof price!=='string'||!/^([0-9]{1,6}(\.[0-9]{1,2})?)?$/.test(price))return reply('Check the page and price.',400);
  await db.prepare(setup).run();
  const result=await db.prepare('INSERT OR REPLACE INTO lp_home_cards(slug,visible,price) SELECT slug,?,? FROM lp_pages WHERE slug=? AND live IS NOT NULL').bind(+visible,price,slug).run();
  return result.meta.changes?reply(true):reply('Publish the page first.',409);
 }catch{return reply('Could not access homepage cards.',503)}
}
