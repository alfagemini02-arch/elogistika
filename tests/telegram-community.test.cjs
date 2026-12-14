const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const root=path.resolve(__dirname,'..');
const read=file=>fs.readFileSync(path.join(root,file),'utf8');

test('mobile map starts unobstructed and exposes compact quick actions',()=>{
 const app=read('src/App.tsx'),css=read('src/experience.css');
 assert.match(app,/className="mobile-map-actions"/);
 assert.match(app,/mapToolsOpen\?'mobile-open'/);
 assert.match(css,/@media\(max-width:759px\)[\s\S]*\.dedicated-map \.search-panel\{display:none/);
 assert.match(css,/\.dedicated-map \.search-panel\.mobile-open\{display:flex\}/);
});

test('listing contact creates a reliable owner notification and chat fallback',()=>{
 const app=read('src/App.tsx'),handler=read('api/handler.ts');
 assert.match(app,/api<\{telegram_link:string\}>\('telegram-contact'/);
 assert.match(handler,/action==='telegram-contact'&&method==='POST'/);
 assert.match(handler,/createContactRequest\(sql,body\.id,user\.id\)/);
 assert.match(handler,/telegramContactLink\(listingId\)/);
});

test('new listings publish to configured channel and group destinations',()=>{
 const handler=read('api/handler.ts'),migration=read('migrations/014_telegram_community.sql');
 assert.match(handler,/publishTelegramListing\(sql,b\.id\)/);
 assert.match(handler,/admin-telegram-destinations/);
 assert.match(handler,/command==='\/latest'/);
 assert.match(migration,/CREATE TABLE IF NOT EXISTS telegram_destinations/);
 assert.match(migration,/CREATE TABLE IF NOT EXISTS telegram_listing_posts/);
});
