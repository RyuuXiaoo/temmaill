// POW! Mail — Cloudflare Email Worker + API kotak masuk (penyimpanan: D1)
// Tempel seluruh file ini di Cloudflare Dashboard > Workers > (worker kamu) > Edit code.
// Wajib: bind database D1 dengan nama variabel  DB  (Settings > Bindings).

const DOMAINS = ['xs-pedia.my.id', 'xs-pedia.cyou']; // domain yang diterima
const TTL_MS = 6 * 60 * 60 * 1000;                   // pesan dihapus otomatis setelah 6 jam
const MAX_TEXT = 200000;
const MAX_HTML = 400000;

/* ---------- D1 ---------- */
let ready;
function init(env) {
  if (!ready) {
    ready = env.DB.batch([
      env.DB.prepare(
        'CREATE TABLE IF NOT EXISTS messages (id INTEGER PRIMARY KEY AUTOINCREMENT, addr TEXT NOT NULL, sender TEXT, subject TEXT, ts INTEGER NOT NULL, code TEXT, text TEXT, html TEXT)'
      ),
      env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_addr_ts ON messages(addr, ts DESC)'),
      env.DB.prepare('CREATE TABLE IF NOT EXISTS stats (k TEXT PRIMARY KEY, v TEXT)'),
    ]).catch((e) => { ready = null; throw e; });
  }
  return ready;
}
// Catat setiap kali Cloudflare memanggil Worker (untuk diagnosis di /health)
async function stat(env, entries) {
  await env.DB.batch(entries.map(([k, v]) =>
    env.DB.prepare('INSERT INTO stats (k, v) VALUES (?1, ?2) ON CONFLICT(k) DO UPDATE SET v = excluded.v').bind(k, String(v))
  ));
}

/* ---------- Parser MIME sederhana (tanpa dependensi) ---------- */
const bin = (u8) => {
  let s = '';
  for (let i = 0; i < u8.length; i += 8192) s += String.fromCharCode.apply(null, u8.subarray(i, i + 8192));
  return s;
};
const toBytes = (s) => {
  const u = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i) & 255;
  return u;
};
function qp(s) {
  s = s.replace(/=\r?\n/g, '');
  const out = [];
  for (let i = 0; i < s.length; i++) {
    if (s[i] === '=' && /^[0-9A-Fa-f]{2}$/.test(s.substr(i + 1, 2))) {
      out.push(parseInt(s.substr(i + 1, 2), 16));
      i += 2;
    } else out.push(s.charCodeAt(i) & 255);
  }
  return new Uint8Array(out);
}
function decodeCharset(bytes, charset) {
  try { return new TextDecoder(charset || 'utf-8').decode(bytes); }
  catch (e) { return new TextDecoder('utf-8').decode(bytes); }
}
function decodeBody(body, enc, charset) {
  enc = (enc || '').toLowerCase().trim();
  let bytes;
  if (enc === 'base64') {
    try { bytes = toBytes(atob(body.replace(/[^A-Za-z0-9+/]/g, ''))); } catch (e) { bytes = new Uint8Array(0); }
  } else if (enc === 'quoted-printable') bytes = qp(body);
  else bytes = toBytes(body);
  return decodeCharset(bytes, charset);
}
function decodeWords(s) {
  s = s.replace(/(\?=)\s+(=\?)/g, '$1$2');
  return s.replace(/=\?([^?]+)\?([bBqQ])\?([^?]*)\?=/g, (m, cs, e, t) => {
    try {
      const bytes = e.toUpperCase() === 'B' ? toBytes(atob(t)) : qp(t.replace(/_/g, ' '));
      return decodeCharset(bytes, cs);
    } catch (err) { return m; }
  });
}
function hdr(s) {
  s = s || '';
  if (/^[\x00-\xff]*$/.test(s)) {
    try { s = new TextDecoder('utf-8', { fatal: true }).decode(toBytes(s)); } catch (e) {}
  }
  return decodeWords(s).trim();
}
function parseHeaders(str) {
  const h = {};
  for (const l of str.replace(/\r?\n[ \t]+/g, ' ').split(/\r?\n/)) {
    const i = l.indexOf(':');
    if (i > 0) {
      const k = l.slice(0, i).trim().toLowerCase();
      if (!(k in h)) h[k] = l.slice(i + 1).trim();
    }
  }
  return h;
}
function parseEntity(raw) {
  const m = raw.match(/\r?\n\r?\n/);
  const idx = m ? m.index : raw.length;
  return { headers: parseHeaders(raw.slice(0, idx)), body: m ? raw.slice(idx + m[0].length) : '' };
}
function param(v, name) {
  const m = (v || '').match(new RegExp(name + '\\s*=\\s*(?:"([^"]*)"|([^;\\s]+))', 'i'));
  return m ? (m[1] !== undefined ? m[1] : m[2]) : '';
}
function collect(raw, out, depth = 0) {
  if (depth > 8) return;
  const { headers, body } = parseEntity(raw);
  const ctRaw = headers['content-type'] || 'text/plain';
  const type = ctRaw.toLowerCase().split(';')[0].trim();
  if (type.startsWith('multipart/')) {
    const b = param(ctRaw, 'boundary');
    if (!b) return;
    const parts = body.split('--' + b);
    for (let i = 1; i < parts.length; i++) {
      let p = parts[i];
      if (p.startsWith('--')) break;
      collect(p.replace(/^\r?\n/, ''), out, depth + 1);
    }
  } else if (type === 'text/plain' || type === 'text/html') {
    if ((headers['content-disposition'] || '').toLowerCase().startsWith('attachment')) return;
    const text = decodeBody(body, headers['content-transfer-encoding'], param(ctRaw, 'charset'));
    if (type === 'text/html') out.html += (out.html ? '<hr>' : '') + text;
    else out.text += (out.text ? '\n\n' : '') + text;
  }
}
function stripHtml(h) {
  return h
    .replace(/<(style|script|head)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<br\s*\/?>|<\/(p|div|tr|li|h\d)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&#0?39;/g, "'")
    .replace(/[ \t]+/g, ' ').replace(/\s*\n\s*/g, '\n').trim();
}
function findCode(subject, text) {
  const m = (subject + '\n' + text).match(/(?:otp|kode|code|verifikasi|verification|passcode|pin|token)\D{0,40}?(\d{4,8})(?!\d)/i);
  return m ? m[1] : '';
}
function parseEmail(u8) {
  const raw = bin(u8);
  const { headers } = parseEntity(raw);
  const out = { text: '', html: '' };
  collect(raw, out);
  const html = out.html.replace(/<(script|iframe|object|embed)[\s\S]*?<\/\1>/gi, '');
  const text = out.text.trim() || stripHtml(html);
  return { from: hdr(headers.from), subject: hdr(headers.subject), text, html };
}

/* ---------- Worker ---------- */
const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET, OPTIONS',
  'access-control-allow-headers': '*',
  'cache-control': 'no-store',
};
const json = (data, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { ...CORS, 'content-type': 'application/json; charset=utf-8' } });

export default {
  // Email masuk dari Cloudflare Email Routing (catch-all -> Worker ini)
  async email(message, env) {
    const to = (message.to || '').trim().toLowerCase();
    const [user, domain] = to.split('@');
    console.log('EMAIL masuk ke', to, 'dari', message.from);
    try {
      await init(env);
      await stat(env, [['last_at', Date.now()], ['last_to', '*@' + (domain || '?')], ['last_error', '']]);
      await env.DB.prepare(
        "INSERT INTO stats (k, v) VALUES ('count', '1') ON CONFLICT(k) DO UPDATE SET v = CAST(v AS INTEGER) + 1"
      ).run();
    } catch (e) {
      console.log('stat gagal:', e && e.message);
    }
    if (!user || !DOMAINS.includes(domain)) {
      console.log('DITOLAK: domain tidak ada di DOMAINS:', domain);
      message.setReject('Alamat tidak dikenal');
      return;
    }
    try {
      let p = { from: '', subject: '', text: '', html: '' };
      try {
        const buf = await new Response(message.raw).arrayBuffer();
        p = parseEmail(new Uint8Array(buf));
      } catch (e) {
        console.log('parse gagal:', e && e.message);
        p.text = '(isi email tidak bisa dibaca)';
      }
      const sender = p.from || message.from || '-';
      const subject = p.subject || message.headers.get('subject') || '(tanpa subjek)';
      const text = (p.text || '(isi email kosong)').slice(0, MAX_TEXT);
      const now = Date.now();
      await env.DB.prepare(
        'INSERT INTO messages (addr, sender, subject, ts, code, text, html) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)'
      ).bind(to, sender, subject, now, findCode(subject, text), text, (p.html || '').slice(0, MAX_HTML)).run();
      await env.DB.prepare('DELETE FROM messages WHERE ts < ?1').bind(now - TTL_MS).run();
      console.log('TERSIMPAN:', to, subject);
    } catch (e) {
      console.log('SIMPAN GAGAL:', e && e.message);
      try { await stat(env, [['last_error', (e && e.message) || String(e)]]); } catch (_) {}
      throw e;
    }
  },

  // API untuk web
  async fetch(req, env) {
    if (req.method === 'OPTIONS') return new Response(null, { headers: CORS });
    const url = new URL(req.url);
    if (url.pathname === '/' || url.pathname === '') return json({ ok: true, name: 'pow-mail worker' });

    // Diagnosis: apakah Cloudflare pernah memanggil Worker ini saat ada email masuk?
    if (url.pathname === '/health') {
      try {
        await init(env);
        const { results } = await env.DB.prepare('SELECT k, v FROM stats').all();
        const s = Object.fromEntries(results.map((r) => [r.k, r.v]));
        const total = await env.DB.prepare('SELECT COUNT(*) AS n FROM messages').first();
        return json({
          email_events: Number(s.count || 0),
          last_email_at: s.last_at ? new Date(Number(s.last_at)).toISOString() : null,
          last_email_to: s.last_to || null,
          last_error: s.last_error || null,
          messages_stored: total ? total.n : 0,
          hint: Number(s.count || 0) === 0
            ? 'Belum ada email yang sampai ke Worker: cek Routing rules (Catch-all) & pengirim.'
            : 'Email sampai ke Worker.',
        });
      } catch (e) {
        return json({ error: 'server error: ' + (e && e.message ? e.message : e) }, 500);
      }
    }

    const user = (url.searchParams.get('user') || '').toLowerCase();
    const domain = (url.searchParams.get('domain') || '').toLowerCase();
    if (!/^[a-z0-9._-]{1,40}$/.test(user) || !DOMAINS.includes(domain)) {
      return json({ error: 'user/domain tidak valid' }, 400);
    }
    const addr = user + '@' + domain;
    const cutoff = Date.now() - TTL_MS;
    try {
      await init(env);
      if (url.pathname === '/inbox') {
        const { results } = await env.DB.prepare(
          'SELECT id, sender, subject, ts, code, substr(text, 1, 140) AS preview FROM messages WHERE addr = ?1 AND ts > ?2 ORDER BY ts DESC LIMIT 50'
        ).bind(addr, cutoff).all();
        return json({
          address: addr,
          messages: results.map((r) => ({ id: r.id, from: r.sender, subject: r.subject, ts: r.ts, code: r.code, preview: r.preview })),
        });
      }
      // Tes simpan->tampil tanpa email: buka /selftest?user=nama&domain=xs-pedia.cyou
      if (url.pathname === '/selftest') {
        const now = Date.now();
        await env.DB.prepare(
          'INSERT INTO messages (addr, sender, subject, ts, code, text, html) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)'
        ).bind(addr, 'POW! Mail <tes@powmail.local>', 'Kode OTP tes', now, '123456', 'Ini pesan tes. Kode OTP anda: 123456', '<p>Ini <b>pesan tes</b>. Kode OTP anda: <b>123456</b></p>').run();
        return json({ ok: true, inserted_for: addr });
      }
      if (url.pathname === '/message') {
        const id = parseInt(url.searchParams.get('id'), 10);
        if (!id) return json({ error: 'id tidak valid' }, 400);
        const r = await env.DB.prepare(
          'SELECT id, sender, subject, ts, code, text, html FROM messages WHERE id = ?1 AND addr = ?2 AND ts > ?3'
        ).bind(id, addr, cutoff).first();
        if (!r) return json({ error: 'pesan tidak ditemukan' }, 404);
        return json({ id: r.id, from: r.sender, subject: r.subject, ts: r.ts, code: r.code, text: r.text, html: r.html });
      }
      return json({ error: 'not found' }, 404);
    } catch (e) {
      return json({ error: 'server error: ' + (e && e.message ? e.message : e) }, 500);
    }
  },
};
