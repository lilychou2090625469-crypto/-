const NUMBER = /^\d{4}$/;
const TOKEN = /^[a-f0-9]{64}$/;

function reply(data, status, origin) {
  const headers = {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Vary': 'Origin',
  };
  if (origin) headers['Access-Control-Allow-Origin'] = origin;
  return new Response(JSON.stringify(data), { status, headers });
}

async function hashToken(token) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
  return Array.from(new Uint8Array(bytes), value => value.toString(16).padStart(2, '0')).join('');
}

export default {
  async fetch(request, env) {
    const origin = request.headers.get('Origin');
    const allowed = (env.ALLOWED_ORIGINS || '').split(',').map(value => value.trim());
    if (origin && !allowed.includes(origin)) return reply({error: 'origin'}, 403, null);
    if (request.method === 'OPTIONS') {
      return new Response(null, {status: 204, headers: {
        'Access-Control-Allow-Origin': origin || '',
        'Access-Control-Allow-Methods': 'POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type, Authorization',
        'Access-Control-Max-Age': '600',
        'Vary': 'Origin',
      }});
    }
    const respond = (data, status = 200) => reply(data, status, origin);
    const route = new URL(request.url).pathname;
    if (!['/api/phone/claim', '/api/phone/dial', '/api/phone/message'].includes(route))
      return respond({error: 'missing_route'}, 404);
    if (request.method !== 'POST') return respond({error:'method'}, 405);
    if (!(request.headers.get('Content-Type') || '').startsWith('application/json'))
      return respond({error: 'content_type'}, 415);

    let body;
    try {
      const encoded = await request.text();
      if (encoded.length > 3500) return respond({error:'invalid'}, 400);
      body = JSON.parse(encoded);
    } catch {
      return respond({error:'invalid'}, 400);
    }
    const number = body?.number;
    const token = (request.headers.get('Authorization') || '').slice(7);
    if (typeof number !== 'string' || !NUMBER.test(number) ||
        !request.headers.get('Authorization')?.startsWith('Bearer ') || !TOKEN.test(token))
      return respond({error:'invalid'}, 400);
    if (number === '2024') return respond({error:'reserved'}, 409);

    try {
      const hash = await hashToken(token);
      if (route.endsWith('/claim')) {
        await env.DB.prepare(
          'INSERT INTO phone_numbers (number, owner_hash) VALUES (?, ?) ON CONFLICT(number) DO NOTHING'
        ).bind(number, hash).run();
        const account = await env.DB.prepare('SELECT owner_hash FROM phone_numbers WHERE number = ?')
          .bind(number).first();
        return account?.owner_hash === hash ? respond({ok:true}) : respond({error:'taken'},409);
      }
      const owner = await env.DB.prepare('SELECT 1 AS ok FROM phone_numbers WHERE number = ? AND owner_hash = ?')
        .bind(number, hash).first();
      if (!owner) return respond({error:'unauthorized'},403);

      if (route.endsWith('/dial')) {
        const dial = body.dial;
        if (typeof dial !== 'string' || !NUMBER.test(dial)) return respond({error:'invalid'},400);
        if (dial === '2024') return respond({special:'2024，创造奇迹！'});
        const page = body.page ?? 0;
        if (!Number.isSafeInteger(page) || page < 0) return respond({error:'invalid'},400);
        const total = await env.DB.prepare('SELECT COUNT(*) AS total FROM phone_messages WHERE recipient = ?')
          .bind(dial).first();
        const item = total.total > page
          ? await env.DB.prepare('SELECT message FROM phone_messages WHERE recipient = ? ORDER BY id ASC LIMIT 1 OFFSET ?')
              .bind(dial,page).first()
          : null;
        return respond({message:item?.message ?? null, count:total.total});
      }

      const recipient = body.recipient;
      const message = typeof body.message === 'string' ? body.message.trim() : '';
      if (typeof recipient !== 'string' || !NUMBER.test(recipient) || recipient === '2024' ||
          !message || [...message].length > 240) return respond({error:'invalid'},400);
      await env.DB.prepare('INSERT INTO phone_messages (recipient,sender,message) VALUES (?,?,?)')
        .bind(recipient,number,message).run();
      return respond({ok:true});
    } catch {
      return respond({error:'unavailable'},503);
    }
  },
};
