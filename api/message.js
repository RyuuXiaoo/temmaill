const UA = 'Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 Chrome/120 Mobile Safari/537.36';
const DOMAINS = ['xs-pedia.my.id', 'xs-pedia.cyou'];

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  const { user, domain, path } = req.query;
  if (!/^[a-z0-9._-]{1,40}$/i.test(user || '') || !DOMAINS.includes(domain)) {
    return res.status(400).json({ error: 'user/domain tidak valid' });
  }
  // hanya path internal, cegah SSRF
  if (!path || !path.startsWith('/') || path.startsWith('//') || path.includes('..')) {
    return res.status(400).json({ error: 'path tidak valid' });
  }
  try {
    const r = await fetch('https://generator.email' + path, {
      headers: {
        cookie: `embx=${encodeURIComponent(JSON.stringify([`${user}@${domain}`]))}; surl=${domain}/${user}`,
        'user-agent': UA,
        referer: 'https://generator.email/',
      },
    });
    const html = await r.text();
    const part = html.split('mess_bodiyy')[1] || html.split('id="email-table"')[1] || '';
    const body = part.replace(/^[^>]*>/, '').replace(/<script[\s\S]*?<\/script>/gi, '');
    res.status(200).json({ body });
  } catch (e) {
    res.status(502).json({ error: 'gagal memuat pesan' });
  }
}
