// Cloudflare Pages Function: GET /api/reels
// Needs: secret IG_TOKEN (Instagram long-lived token) and a KV binding named IG_KV.
const API = 'https://graph.instagram.com';
const HOUR = 3600e3;

const get = async (url) => {
  const r = await fetch(url);
  if (!r.ok) throw new Error('Instagram returned ' + r.status);
  return r.json();
};
const json = (body, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { 'content-type': 'application/json', 'cache-control': status === 200 ? 'public, max-age=600' : 'no-store' },
});

export async function onRequestGet({ env }) {
  if (!env.IG_TOKEN || !env.IG_KV) return json({ error: 'not configured' }, 503);
  const now = Date.now();
  const seed = env.IG_TOKEN.slice(-12);
  const cache = await env.IG_KV.get('cache', 'json');
  if (cache && now - cache.updated < HOUR) return json(cache);

  try {
    let auth = await env.IG_KV.get('auth', 'json');
    // A new IG_TOKEN secret replaces whatever is stored.
    if (!auth || auth.seed !== seed) auth = { token: env.IG_TOKEN, seed, at: now };
    // Renew weekly. Instagram only renews tokens older than 24 hours.
    if (now - auth.at > 7 * 24 * HOUR) {
      try {
        const fresh = await get(`${API}/refresh_access_token?grant_type=ig_refresh_token&access_token=${auth.token}`);
        auth = { token: fresh.access_token, seed, at: now };
      } catch (e) { console.log('token refresh failed', e.message); }
    }
    await env.IG_KV.put('auth', JSON.stringify(auth));

    const t = encodeURIComponent(auth.token);
    const me = await get(`${API}/v26.0/me?fields=user_id,username,followers_count,media_count&access_token=${t}`);
    const profile = me.data ? me.data[0] : me;
    const fields = 'caption,media_type,media_url,thumbnail_url,permalink,like_count,comments_count,timestamp';
    let url = `${API}/v26.0/${profile.user_id}/media?fields=${fields}&limit=50&access_token=${t}`;
    const all = [];
    for (let page = 0; url && page < 10; page++) {
      const res = await get(url);
      all.push(...res.data);
      url = res.paging && res.paging.next;
    }
    const score = (m) => (m.like_count || 0) + (m.comments_count || 0);
    const posts = all.sort((a, b) => score(b) - score(a)).slice(0, 6).map((m) => ({
      caption: m.caption || '',
      permalink: m.permalink,
      image: m.thumbnail_url || (m.media_type !== 'VIDEO' ? m.media_url : null),
      likes: m.like_count ?? null,
      comments: m.comments_count || 0,
    }));
    const out = { updated: now, followers: profile.followers_count, mediaCount: profile.media_count, posts };
    await env.IG_KV.put('cache', JSON.stringify(out));
    return json(out);
  } catch (e) {
    console.log(e.message);
    return cache ? json(cache) : json({ error: 'unavailable' }, 502);
  }
}
