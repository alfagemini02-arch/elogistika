const {test}=require('node:test');
const assert=require('node:assert/strict');
const path=require('node:path');
const {pathToFileURL}=require('node:url');
const modulePromise=import(pathToFileURL(path.join(__dirname,'..','server','telegramContact.ts')).href);

function ownContact(overrides={}){
 return {
  from:{id:451234567},
  chat:{id:451234567,type:'private'},
  contact:{user_id:451234567,phone_number:'+998 90 123-45-67'},
  reply_to_message:{message_id:321},
  ...overrides,
 };
}

test('request_contact response for the same Telegram user is accepted',async()=>{
 const {verifyOwnSharedContact}=await modulePromise;
 assert.deepEqual(
  verifyOwnSharedContact(ownContact(),321),
  {ok:true,telegramId:451234567,chatId:451234567,phone:'+998901234567'},
 );
});

test('another person contact is rejected even when sent in the expected chat',async()=>{
 const {verifyOwnSharedContact}=await modulePromise;
 const message=ownContact({contact:{user_id:99887766,phone_number:'+998901234567'}});
 assert.equal(verifyOwnSharedContact(message,321).reason,'not-self-contact');
});

test('ownerless, forwarded and stale contacts are rejected',async()=>{
 const {verifyOwnSharedContact}=await modulePromise;
 assert.equal(verifyOwnSharedContact(ownContact({contact:{phone_number:'+998901234567'}}),321).reason,'missing-contact-owner');
 assert.equal(verifyOwnSharedContact(ownContact({forward_origin:{type:'user'}}),321).reason,'forwarded-contact');
 assert.equal(verifyOwnSharedContact(ownContact(),999).reason,'wrong-prompt');
});

test('contact must come from the same private user chat',async()=>{
 const {verifyOwnSharedContact}=await modulePromise;
 assert.equal(verifyOwnSharedContact(ownContact({chat:{id:-100123,type:'group'}}),321).reason,'not-private');
 assert.equal(verifyOwnSharedContact(ownContact({chat:{id:451234568,type:'private'}}),321).reason,'wrong-chat');
});

test('phone normalization accepts visual separators but not arbitrary text or foreign numbers',async()=>{
 const {normalizeUzbekPhone}=await modulePromise;
 assert.equal(normalizeUzbekPhone('90 123-45-67'),'+998901234567');
 assert.equal(normalizeUzbekPhone('+998 (90) 123-45-67'),'+998901234567');
 assert.equal(normalizeUzbekPhone('+998abc901234567'),null);
 assert.equal(normalizeUzbekPhone('+77011234567'),null);
});
