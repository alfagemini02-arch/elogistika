import { createHash, createHmac, randomBytes, scrypt as scryptCallback, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
const scrypt=promisify(scryptCallback);
export const digest=(s:string)=>createHash('sha256').update(s).digest('hex');
export async function hashPassword(password:string){const salt=randomBytes(16).toString('hex');const hash=await scrypt(password,salt,64) as Buffer;return salt+':'+hash.toString('hex');}
export async function verifyPassword(password:string,stored:string){const [salt,hash]=stored.split(':');if(!salt||!hash)return false;const actual=await scrypt(password,salt,64) as Buffer;const expected=Buffer.from(hash,'hex');return actual.length===expected.length&&timingSafeEqual(actual,expected);}
export function validateTelegram(raw:string,token:string,now=Date.now()){
 const params=new URLSearchParams(raw);const hash=params.get('hash');if(!hash||!/^\w{64}$/.test(hash))throw new Error('Telegram imzosi noto‘g‘ri.');
 if(new Set(params.keys()).size!==[...params.keys()].length)throw new Error('Telegram maydonlari takrorlangan.');
 params.delete('hash');const auth=Number(params.get('auth_date'));if(!Number.isFinite(auth)||now/1000-auth>3600||auth>now/1000+30)throw new Error('Telegram sessiyasi eskirgan. Ilovani qayta oching.');
 const check=[...params].sort(([a],[b])=>a<b?-1:a>b?1:0).map(([k,v])=>`${k}=${v}`).join('\n');
 const secret=createHmac('sha256','WebAppData').update(token).digest();const actual=createHmac('sha256',secret).update(check).digest();const expected=Buffer.from(hash,'hex');
 if(expected.length!==actual.length||!timingSafeEqual(expected,actual))throw new Error('Telegram imzosi noto‘g‘ri.');
 const user=JSON.parse(params.get('user')||'{}');if(!Number.isSafeInteger(user.id)||user.id<=0||typeof user.first_name!=='string')throw new Error('Telegram profili noto‘g‘ri.');return user as {id:number;first_name:string;last_name?:string};
}
export function newSession(){const token=randomBytes(32).toString('base64url');return {token,hash:digest(token)};}
