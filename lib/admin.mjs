import { randomBytes, timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';

export function adminAccess(file='data/admin.key', clock=Date.now) {
  const sessions=new Map();
  const lifetime=4*3600000;
  function login(value) {
    let secret;
    try { secret=readFileSync(file,'utf8').trim(); }
    catch { return null; }
    if (!/^[a-f0-9]{64}$/.test(secret) || typeof value!=='string' || !/^[a-f0-9]{64}$/.test(value) ||
      !timingSafeEqual(Buffer.from(value),Buffer.from(secret))) return null;
    const token=randomBytes(32).toString('hex');
    if(sessions.size>=16) sessions.delete(sessions.keys().next().value);
    sessions.set(token,clock()+lifetime);
    return token;
  }
  return {
    login,
    valid(token) { return (sessions.get(token) || 0)>clock(); },
    logout(token) { sessions.delete(token); }
  };
}
