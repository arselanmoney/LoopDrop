import { isIP } from 'node:net';
import { AppError } from './source.mjs';

const MiB = 1024 * 1024;
const rate = () => new AppError(429, 'rate');
const busy = () => new AppError(503, 'busy');

// Group IPv6 traffic by prefix for rate limits only. Visitor statistics use the full address.
function network(ip) {
  if (isIP(ip) !== 6) return ip;
  const host = new URL('http://[' + ip + ']/').hostname.slice(1,-1);
  if (host.startsWith('::ffff:')) return host;
  const [left,right] = host.split('::');
  const parts = left ? left.split(':') : [];
  const end = right ? right.split(':') : [];
  while (parts.length + end.length < 8) parts.push('0');
  return parts.concat(end).slice(0,4).join(':') + '::/64';
}

export function createTrafficGuard(clock = Date.now) {
  const windows = new Map();
  const active = new Map();
  let inflight = 0, nextSweep = 0;
  function spend(key, cost, max, period, global = false) {
    const now = clock();
    if (now >= nextSweep) {
      for (const [id, row] of windows) if (row.until <= now) windows.delete(id);
      nextSweep = now + 5000;
    }
    let row = windows.get(key);
    if (!row || row.until <= now) {
      if (!row && windows.size >= 16384) throw busy();
      row = { used:0, until:now + period };
      windows.set(key,row);
    }
    if (row.used + cost > max) throw global ? busy() : rate();
    row.used += cost;
  }
  return {
    client(req) {
      const forwarded = req.headers['x-real-ip'];
      const ip = process.env.TRUST_PROXY === '1' && isIP(forwarded || '') ? forwarded : req.socket.remoteAddress;
      if (!isIP(ip) || ip.includes('%')) throw new AppError(400, 'badLink');
      const net = network(ip);
      spend('all/' + net, 1, 480, 60000);
      spend('all', 1, 180, 1000, true);
      return { ip, net };
    },
    limit(net, bucket, max = 30) {
      spend(bucket + '/' + net, 1, max, 60000);
    },
    transfer(net, size) {
      spend('bytes/' + net, size, 320 * MiB, 60000);
      spend('bytes', size, 2048 * MiB, 60000, true);
    },
    async work(net, fn) {
      if ((active.get(net) || 0) >= 2) throw rate();
      if (inflight >= 16) throw busy();
      spend('work', 1, 180, 60000, true);
      inflight++;
      active.set(net, (active.get(net) || 0) + 1);
      try { return await fn(); }
      finally {
        inflight--;
        const left = active.get(net) - 1;
        if (left) active.set(net, left);
        else active.delete(net);
      }
    }
  };
}
