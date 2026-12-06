const UA = 'Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 Chrome/120 Mobile Safari/537.36';
const DOMAINS = ['xs-pedia.my.id', 'xa-pedia.cyou'];

const strip = (s) => (s || '').replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&')
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#039;/g, "'").replace(/\s+/g, ' ').trim();

const pick = (block, cls) => {
  const m = block.match(new RegExp(`class="[^"]*${cls}[^"]*"[^>]*>([\\s\\S]*?)</div>`, 'i'));
  return m ? strip(m[1]) : '';
};

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  const { user, domain } = req.query;
  if (!/^[a-z0-9._-]{1,40}$/i.test(user || '') || !DOMAINS.includes(domain)) {
    return res.status(400).json({ error: 'user/domain tidak valid' });
  }
  try {
    const r = await fetch('https://generator.email/inbox/', {
      headers: { cookie: `surl=${domain}/${user}`, 'user-agent': UA },
    });
    const html = await r.text();
    const table = html.split('id="email-table"')[1] || '';
    const messages = [];

    for (const m of table.matchAll(/<a[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi)) {
      const [, href, inner] = m;
      if (!href.startsWith('/')) continue;
      const from = pick(inner, 'from_div_45g');
      const subject = pick(inner, 'subj_div_45g');
      if (!from && !subject) continue;
      messages.push({ id: href, href, from, subject, time: pick(inner, 'time_div_45g') });
    }

    // Kalau hanya ada 1 pesan, generator.email menampilkan isinya langsung
    if (!messages.length && /mess_bodiyy/.test(table)) {
      const body = (table.match(/class="[^"]*mess_bodiyy[^"]*"[^>]*>([\s\S]*)/i) || [])[1] || '';
      messages.push({
        id: 'inline-' + strip(body).slice(0, 40),
        from: pick(table, 'from_div_45g') || '-',
        subject: pick(table, 'subj_div_45g') || '(tanpa subjek)',
        time: pick(table, 'time_div_45g') || '',
        body: body.replace(/<script[\s\S]*?<\/script>/gi, ''),
      });
    }
    res.status(200).json({ address: `${user}@${domain}`, messages });
  } catch (e) {
    res.status(502).json({ error: 'gagal menghubungi generator.email' });
  }
}
