// api/manga.js - Serverless manga source adapters for Inkflow.
// Keeps the original MangaKakalot API shape and adds MangaKatana as a second scraper source.

const KAKALOT_BASE = 'https://ww6.mangakakalot.tv';
const KATANA_BASE = 'https://mangakatana.com';

const SOURCE_ALIASES = {
  kakalot: 'kakalot',
  mk: 'kakalot',
  mangakakalot: 'kakalot',
  katana: 'katana',
  kt: 'katana',
  mangakatana: 'katana',
};

const MONTHS = {
  jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5,
  jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11,
};

function sourceOf(value) {
  return SOURCE_ALIASES[String(value || 'kakalot').toLowerCase()] || 'kakalot';
}

async function fetchHTML(url, referer) {
  const r = await fetch(url, {
    headers: {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36',
      'Referer': referer,
      'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
      'Accept-Language': 'en-US,en;q=0.9',
    },
    signal: AbortSignal.timeout(18000),
  });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return r.text();
}

function extractBetween(str, start, end) {
  const si = str.indexOf(start);
  if (si === -1) return '';
  const ei = str.indexOf(end, si + start.length);
  if (ei === -1) return '';
  return str.slice(si + start.length, ei).trim();
}

function decodeHTML(value = '') {
  return String(value)
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCharCode(parseInt(n, 16)))
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ');
}

function cleanText(value = '') {
  return decodeHTML(String(value).replace(/<[^>]*>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim();
}

function absoluteUrl(url, base) {
  if (!url) return '';
  try {
    return new URL(decodeHTML(url), base).toString();
  } catch {
    return url;
  }
}

function pathId(url, base) {
  const abs = absoluteUrl(url, base).replace(/\/$/, '');
  return abs.replace(base + '/', '');
}

function chapterNumber(text = '') {
  const match = cleanText(text).match(/chapter\s+(\d+(?:\.\d+)?)/i);
  return match ? match[1] : '';
}

function isoDate(text = '') {
  const match = cleanText(text).match(/([A-Za-z]{3})[-\s]+(\d{1,2})[-,\s]+(\d{4})/);
  if (!match) return text || '';
  const month = MONTHS[match[1].slice(0, 3).toLowerCase()];
  if (month == null) return text || '';
  return new Date(Date.UTC(Number(match[3]), month, Number(match[2]))).toISOString();
}

/* MangaKakalot ---------------------------------------------------------- */
function parseKakalotList(html) {
  const items = [];
  const blocks = html.split('<div class="story_item"');
  for (let i = 1; i < blocks.length; i++) {
    const block = blocks[i];
    const hrefMatch = block.match(/href="([^"]+)"/);
    const href = hrefMatch ? hrefMatch[1] : '';
    const id = pathId(href, KAKALOT_BASE);
    const titleMatch = block.match(/title="([^"]+)"/);
    const title = titleMatch ? decodeHTML(titleMatch[1]) : '';
    const imgMatch = block.match(/src="([^"]+)"/);
    const image = imgMatch ? absoluteUrl(imgMatch[1], KAKALOT_BASE) : '';
    const chMatch = block.match(/chapter[^"]*">([^<]+)/i);
    const chapter = chMatch ? cleanText(chMatch[1]) : '';
    if (id && title) items.push({ id, title, image, chapter, href: absoluteUrl(href, KAKALOT_BASE), source: 'kakalot' });
  }
  return items;
}

function parseKakalotDetail(html, id) {
  const title = cleanText(extractBetween(html, 'class="manga-title">', '<'));
  const desc = cleanText(extractBetween(html, 'class="panel-story-description">', '</div>'));
  const imgMatch = html.match(/class="manga-info-pic"[\s\S]*?src="([^"]+)"/);
  const image = imgMatch ? absoluteUrl(imgMatch[1], KAKALOT_BASE) : '';
  const statusMatch = html.match(/Status\s*:[\s\S]*?<em[^>]*>([^<]+)<\/em>/);
  const status = statusMatch ? cleanText(statusMatch[1]) : '';
  const authorMatch = html.match(/Author\s*:[\s\S]*?<em[^>]*>([^<]+)<\/em>/);
  const author = authorMatch ? cleanText(authorMatch[1]) : '';
  const chapters = [];
  const chBlocks = html.split('<li class="a-h"');
  for (let i = 1; i < chBlocks.length; i++) {
    const b = chBlocks[i];
    const hrefMatch = b.match(/href="([^"]+)"/);
    const href = hrefMatch ? hrefMatch[1] : '';
    const chId = pathId(href, KAKALOT_BASE);
    const nameMatch = b.match(/<a[^>]+>([^<]+)<\/a>/);
    const name = nameMatch ? cleanText(nameMatch[1]) : '';
    const dateMatch = b.match(/title="([^"]+)"/);
    const date = dateMatch ? cleanText(dateMatch[1]) : '';
    if (chId) chapters.push({ id: chId, name, num: chapterNumber(name), date, href: absoluteUrl(href, KAKALOT_BASE) });
  }
  chapters.reverse();
  return { id, title, image, desc, status, author, chapters, source: 'kakalot' };
}

function parseKakalotPages(html) {
  const pages = [];
  const regex = /data-src="([^"]+)"/g;
  let m;
  while ((m = regex.exec(html)) !== null) {
    const src = absoluteUrl(m[1].trim(), KAKALOT_BASE);
    if (src && /\.(jpe?g|png|webp)(?:\?|$)/i.test(src)) pages.push(src);
  }
  return [...new Set(pages)];
}

async function handleKakalot(action, query) {
  const { page = '1', category = 'all', type = 'topview', q, id, chid } = query;
  if (action === 'list' || !action) {
    const url = `${KAKALOT_BASE}/manga-list.html?type=${encodeURIComponent(type)}&category=${encodeURIComponent(category)}&state=all&page=${encodeURIComponent(page)}`;
    return { items: parseKakalotList(await fetchHTML(url, KAKALOT_BASE)) };
  }
  if (action === 'search') {
    if (!q) throw new Error('Missing q');
    const url = `${KAKALOT_BASE}/search/story/${encodeURIComponent(String(q).replace(/\s+/g, '_'))}`;
    return { items: parseKakalotList(await fetchHTML(url, KAKALOT_BASE)) };
  }
  if (action === 'detail') {
    if (!id) throw new Error('Missing id');
    const url = String(id).startsWith('http') ? id : `${KAKALOT_BASE}/${id}`;
    return parseKakalotDetail(await fetchHTML(url, KAKALOT_BASE), id);
  }
  if (action === 'pages') {
    if (!chid) throw new Error('Missing chid');
    const url = String(chid).startsWith('http') ? chid : `${KAKALOT_BASE}/${chid}`;
    return { pages: parseKakalotPages(await fetchHTML(url, KAKALOT_BASE)) };
  }
  throw new Error('Unknown action');
}

/* MangaKatana ----------------------------------------------------------- */
function parseKatanaList(html) {
  const list = extractBetween(html, '<div id="book_list">', '<footer') || html;
  const parts = list.split(/<div class="item"(?=[^>]*data-id=)/g).slice(1);
  const items = [];
  for (const part of parts) {
    const titleMatch = part.match(/<h[34][^>]*class="title"[\s\S]*?<a[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/i);
    if (!titleMatch) continue;
    const href = absoluteUrl(titleMatch[1], KATANA_BASE);
    const id = pathId(href, KATANA_BASE);
    const title = cleanText(titleMatch[2]);
    const imgMatch = part.match(/<div class="wrap_img"[\s\S]*?<img[^>]+(?:data-src|src)="([^"]+)"/i);
    const image = imgMatch ? absoluteUrl(imgMatch[1], KATANA_BASE) : '';
    const statusMatch = part.match(/<div class="status[^"]*"[^>]*>([\s\S]*?)<\/div>/i);
    const status = statusMatch ? cleanText(statusMatch[1]) : '';
    const dateMatch = part.match(/<div class="date[^"]*"[^>]*>[\s\S]*?<\/i>\s*([^<]+)/i);
    const updatedAt = dateMatch ? isoDate(dateMatch[1]) : '';
    const chapters = [];
    const chRe = /<div class="chapter">\s*<a[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;
    let ch;
    while ((ch = chRe.exec(part)) !== null) {
      const chapterHref = absoluteUrl(ch[1], KATANA_BASE);
      const name = cleanText(ch[2]);
      chapters.push({
        id: pathId(chapterHref, KATANA_BASE),
        name,
        num: chapterNumber(name),
        date: updatedAt,
        href: chapterHref,
      });
    }
    if (id && title) {
      items.push({
        id, title, image, status, updatedAt, chapters,
        chapter: chapters[0]?.name || '',
        chapterId: chapters[0]?.id || '',
        href,
        source: 'katana',
      });
    }
  }
  return items;
}

function parseKatanaDetail(html, id) {
  const title = cleanText(extractBetween(html, '<h1 class="heading">', '</h1>')) ||
    cleanText(extractBetween(html, '<title>', '</title>'));
  const imgMatch = html.match(/<div class="cover">[\s\S]*?<img[^>]+src="([^"]+)"/i) ||
    html.match(/property="og:image" content="([^"]+)"/i);
  const image = imgMatch ? absoluteUrl(imgMatch[1], KATANA_BASE) : '';
  const desc = cleanText(extractBetween(html, '<div class="summary">', '</p>'));
  const statusMatch = html.match(/<div class="d-cell-small value status[^"]*"[^>]*>([\s\S]*?)<\/div>/i);
  const status = statusMatch ? cleanText(statusMatch[1]) : '';
  const authorMatch = html.match(/<div class="d-cell-small value authors">([\s\S]*?)<\/div>/i);
  const author = authorMatch ? cleanText(authorMatch[1]) : '';
  const chapters = [];
  const rowRe = /<tr[^>]*>[\s\S]*?<div class="chapter">\s*<a[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>[\s\S]*?<div class="update_time">([\s\S]*?)<\/div>[\s\S]*?<\/tr>/gi;
  let row;
  while ((row = rowRe.exec(html)) !== null) {
    const href = absoluteUrl(row[1], KATANA_BASE);
    const name = cleanText(row[2]);
    chapters.push({
      id: pathId(href, KATANA_BASE),
      name,
      num: chapterNumber(name),
      date: isoDate(row[3]),
      href,
    });
  }
  chapters.reverse();
  return { id, title, image, desc, status, author, chapters, source: 'katana' };
}

function parseKatanaPages(html) {
  const vars = [];
  const arrayRe = /var\s+(?:thzq|ytaw)\s*=\s*(\[[\s\S]*?\]);/g;
  let match;
  while ((match = arrayRe.exec(html)) !== null) vars.push(match[1]);
  const pages = [];
  for (const raw of vars) {
    try {
      const arr = JSON.parse(raw.replace(/'/g, '"'));
      for (const url of arr) {
        const src = absoluteUrl(url, KATANA_BASE);
        if (src && /\.(jpe?g|png|webp)(?:\?|$)/i.test(src)) pages.push(src);
      }
    } catch {
      const urlRe = /https?:\/\/[^'"\]]+\.(?:jpe?g|png|webp)(?:\?[^'"\]]*)?/gi;
      const found = raw.match(urlRe) || [];
      pages.push(...found.map(u => absoluteUrl(u, KATANA_BASE)));
    }
  }
  return [...new Set(pages)];
}

function katanaListUrl(type, category, page) {
  const pg = Math.max(1, parseInt(page, 10) || 1);
  if (type === 'latest') return pg === 1 ? `${KATANA_BASE}/latest` : `${KATANA_BASE}/latest/${pg}`;
  if (type === 'newest' || type === 'new') return pg === 1 ? `${KATANA_BASE}/new-manga` : `${KATANA_BASE}/new-manga/page/${pg}`;
  if (category && category !== 'all') return pg === 1 ? `${KATANA_BASE}/genre/${category}` : `${KATANA_BASE}/genre/${category}/page/${pg}`;
  return `${KATANA_BASE}/manga/page/${pg}`;
}

async function handleKatana(action, query) {
  const { page = '1', category = 'all', type = 'latest', q, id, chid } = query;
  if (action === 'list' || action === 'updates' || !action) {
    const listType = action === 'updates' ? 'latest' : type;
    return { items: parseKatanaList(await fetchHTML(katanaListUrl(listType, category, page), KATANA_BASE)) };
  }
  if (action === 'search') {
    if (!q) throw new Error('Missing q');
    const url = `${KATANA_BASE}/?search=${encodeURIComponent(q)}&search_by=m_name`;
    return { items: parseKatanaList(await fetchHTML(url, KATANA_BASE)) };
  }
  if (action === 'detail') {
    if (!id) throw new Error('Missing id');
    const url = String(id).startsWith('http') ? id : `${KATANA_BASE}/${id}`;
    return parseKatanaDetail(await fetchHTML(url, KATANA_BASE), id);
  }
  if (action === 'pages') {
    if (!chid) throw new Error('Missing chid');
    const url = String(chid).startsWith('http') ? chid : `${KATANA_BASE}/${chid}`;
    return { pages: parseKatanaPages(await fetchHTML(url, KATANA_BASE)) };
  }
  throw new Error('Unknown action');
}

module.exports = async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.setHeader('Cache-Control', 's-maxage=120, stale-while-revalidate=600');

  if (req.method === 'OPTIONS') return res.status(200).end();

  const action = req.query.action || 'list';
  const source = sourceOf(req.query.source);

  try {
    const data = source === 'katana'
      ? await handleKatana(action, req.query)
      : await handleKakalot(action, req.query);
    return res.status(200).json({ source, ...data });
  } catch (err) {
    const status = String(err.message || '').startsWith('Missing') ? 400 : 502;
    return res.status(status).json({ source, error: err.message });
  }
};
