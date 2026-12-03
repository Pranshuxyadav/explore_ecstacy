// Cloudflare Worker: GET /api/reels (static files are served from ./public)
// Instagram API with Unified Login (graph.facebook.com, system-user token).
// Needs:
//   secret   IG_TOKEN    - system-user token with instagram_basic AND instagram_manage_insights
//   variable IG_USER_ID  - your Instagram professional account ID
//   KV       IG_KV       - caches the result for an hour
const API = 'https://graph.facebook.com/v26.0';
const HOUR = 3600e3;
const KEY = 'cache2';

const errText = async (r) => {
  let why = '';
  try { why = (await r.json()).error.message; } catch (e) {}
  return 'Instagram returned ' + r.status + (why ? ': ' + why : '');
};
const get = async (url) => {
  const r = await fetch(url);
  if (!r.ok) throw new Error(await errText(r)); // Meta error bodies never echo the token
  return r.json();
};
const json = (body, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { 'content-type': 'application/json', 'cache-control': status === 200 ? 'public, max-age=600' : 'no-store' },
});

// Insights (views, reach, shares, saves) are one call per reel, so they go out in batches of 50.
async function batchInsights(ids, token, metrics) {
  const out = {};
  const failures = [];
  for (let i = 0; i < ids.length; i += 50) {
    const chunk = ids.slice(i, i + 50);
    const batch = chunk.map((id) => ({ method: 'GET', relative_url: `${id}/insights?metric=${metrics}` }));
    const r = await fetch(API, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ access_token: token, batch: JSON.stringify(batch) }),
    });
    if (!r.ok) throw new Error(await errText(r));
    const res = await r.json();
    res.forEach((item, n) => {
      const id = chunk[n];
      let body = null;
      try { body = JSON.parse(item.body); } catch (e) {}
      if (item.code === 200 && body && body.data) {
        const m = {};
        body.data.forEach((x) => { m[x.name] = x.values && x.values[0] ? x.values[0].value : (x.total_value && x.total_value.value); });
        out[id] = m;
      } else {
        failures.push({ id, why: body && body.error ? body.error.message : 'code ' + item.code });
      }
    });
  }
  return { out, failures };
}

async function handleReels(env) {
  if (!env.IG_TOKEN || !env.IG_USER_ID || !env.IG_KV) return json({ error: 'not configured' }, 503);
  const now = Date.now();
  const cache = await env.IG_KV.get(KEY, 'json');
  if (cache && now - cache.updated < HOUR) return json(cache);

  try {
    const t = encodeURIComponent(env.IG_TOKEN);
    const id = encodeURIComponent(env.IG_USER_ID);
    const profile = await get(`${API}/${id}?fields=username,followers_count,media_count&access_token=${t}`);
    const fields = 'id,caption,media_type,media_product_type,media_url,thumbnail_url,permalink,like_count,comments_count,timestamp';
    let url = `${API}/${id}/media?fields=${fields}&limit=50&access_token=${t}`;
    const all = [];
    for (let page = 0; url && page < 10; page++) {
      const res = await get(url);
      all.push(...res.data);
      url = res.paging && res.paging.next;
    }
    // Only real reels; if the account has none, fall back to every post.
    const reels = all.filter((m) => m.media_product_type === 'REELS');
    const pool = reels.length ? reels : all;

    // Views and other insights. If this fails (for example the token lacks instagram_manage_insights),
    // the site still works and falls back to likes.
    let ins = {};
    try {
      const ids = pool.map((m) => m.id);
      let r = await batchInsights(ids, env.IG_TOKEN, 'views,reach,shares,saved');
      ins = r.out;
      if (r.failures.length) {
        // Retry the failed ones asking only for views.
        const r2 = await batchInsights(r.failures.map((f) => f.id), env.IG_TOKEN, 'views');
        Object.assign(ins, r2.out);
        if (r2.failures.length) console.log('insights failed for ' + r2.failures.length + ' items, e.g. ' + r2.failures[0].why);
      }
    } catch (e) {
      console.log('insights unavailable: ' + e.message);
    }

    const num = (v) => (typeof v === 'number' ? v : null);
    const items = pool.map((m) => {
      const i = ins[m.id] || {};
      return {
        caption: m.caption || '',
        permalink: m.permalink,
        image: m.thumbnail_url || (m.media_type !== 'VIDEO' ? m.media_url : null),
        views: num(i.views),
        reach: num(i.reach),
        shares: num(i.shares),
        saves: num(i.saved),
        likes: m.like_count ?? null,
        comments: m.comments_count || 0,
      };
    });
    const haveViews = items.some((p) => p.views != null);
    const score = (p) => (haveViews ? (p.views || 0) : (p.likes || 0) + p.comments);
    items.sort((a, b) => score(b) - score(a));
    const totalViews = haveViews ? items.reduce((s, p) => s + (p.views || 0), 0) : null;

    const out = {
      updated: now,
      followers: profile.followers_count,
      mediaCount: profile.media_count,
      reelCount: pool.length,
      totalViews,
      posts: items.slice(0, 6),
    };
    await env.IG_KV.put(KEY, JSON.stringify(out));
    return json(out);
  } catch (e) {
    console.log(e.message);
    return cache ? json(cache) : json({ error: 'unavailable' }, 502);
  }
}

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    if (pathname === '/api/reels' && request.method === 'GET') return handleReels(env);
    return env.ASSETS.fetch(request);
  },
};
