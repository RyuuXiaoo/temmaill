const UA = 'Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 Chrome/120 Mobile Safari/537.36';
const DOMAINS = ['xs-pedia.my.id', 'xs-pedia.cyou'];

const strip = (s) => (s || '').replace(/<style[\s\S]*?<\/style>/gi, '').replace(/<[^>]*>/g, ' ')
  .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
  .replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/\s+/g, ' ').trim();

const pick = (block, cls) => {
  const m = block.match(new RegExp(`class="[^"]*${cls}[^"]*"[^>]*>([\\s\\S]*?)</div>`, 'i'));
  return m ? strip(m[1]) : '';
};

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  const { user, domain, debug } = req.query;
  if (!/^[a-z0-9._-]{1,40}$/i.test(user || '') || !DOMAINS.includes(domain)) {
    return res.status(400).json({ error: 'user/domain tidak valid' });
  }
  try {
    const email = `${user}@${domain}`;
    const r = await fetch('https://generator.email/inbox/', {
      headers: {
        cookie: `embx=${encodeURIComponent(JSON.stringify([email]))}; surl=${domain}/${user}`,
        'user-agent': UA,
        accept: 'text/html,application/xhtml+xml',
        'accept-language': 'en-US,en;q=0.9',
        referer: 'https://generator.email/',
      },
    });
    const html = await r.text();

    if (debug) {
      return res.status(200).json({
        status: r.status,
        length: html.length,
        hasTable: html.includes('id="email-table"'),
        hasMessages: /from_div_45g|mess_bodiyy/.test(html),
        hasCloudflare: /cloudflare|just a moment|cf-chl/i.test(html),
        snippet: strip(html).slice(0, 600),
        tableRaw: (html.split('id="email-table"')[1] || '').slice(0, 1500),
      });
    }
    if (!r.ok) throw new Error('HTTP ' + r.status);

    const table = html.split('id="email-table"')[1] || html;
    const messages = [];
    const seen = new Set();

    for (const m of table.matchAll(/<a\b[^>]*href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/gi)) {
      const [, href, inner] = m;
      let from = pick(inner, 'from_div_45g');
      let subject = pick(inner, 'subj_div_45g');
      const time = pick(inner, 'time_div_45g');
      if (!from && !subject) continue;
      const id = href + '|' + time + '|' + subject;
      if (seen.has(id)) continue;
      seen.add(id);
      messages.push({ id, href: href || '/', from, subject, time });
    }

    // Satu pesan: generator.email sering menampilkan isinya langsung tanpa daftar
    if (!messages.length && /mess_bodiyy/.test(table)) {
      const body = (table.split('mess_bodiyy')[1] || '').replace(/^[^>]*>/, '').replace(/<script[\s\S]*?<\/script>/gi, '');
      const from = pick(table, 'from_div_45g') || pick(table, 'fromdiv') || '-';
      const subject = pick(table, 'subj_div_45g') || (table.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i) || [])[1] || '(tanpa subjek)';
      messages.push({
        id: 'inline-' + strip(body).slice(0, 60),
        from,
        subject: strip(subject),
        time: pick(table, 'time_div_45g'),
        body,
      });
    }
    res.status(200).json({ address: email, messages });
  } catch (e) {
    res.status(502).json({ error: 'gagal menghubungi generator.email (' + e.message + ')' });
  }
}
