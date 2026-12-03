# Setup (all on free plans)

## 1. Put the code on GitHub
Create a repository and upload the `public` and `functions` folders, keeping that structure.
(Drag the unzipped folders into GitHub's "uploading an existing file" page.)

## 2. Deploy on Cloudflare Pages
Workers & Pages > create a Pages project > connect to Git > pick the repository.
- Framework preset: None
- Build command: leave empty
- Build output directory: `public`

The site now works with the snapshot stats. Button names may differ slightly.

## 3. Instagram token
1. Switch your Instagram to a Creator or Business account.
2. At developers.facebook.com create an app (Business type) with the Instagram product.
3. Go to Instagram > API setup with Instagram business login.
4. Add your account, click "Generate token", log in and copy the token.
   It needs the instagram_business_basic permission.
If the dashboard asks you to add your account as a tester first, accept the invite in Instagram.

Never paste the token into GitHub, the website code or a chat.

## 4. Connect it in Cloudflare
1. Create a KV namespace (any name).
2. Pages project > Settings > Bindings: add KV namespace, variable name `IG_KV`.
3. Pages project > Settings > Variables and Secrets: add secret `IG_TOKEN`.
4. Redeploy.

## 5. Check
Open `yoursite.pages.dev/api/reels`. You should see your posts as data.
- "not configured": the secret or KV binding is missing.
- "unavailable": the token or permission is wrong. Check the function logs.

## Good to know
- Data refreshes at most hourly, when someone visits.
- The token renews itself on visits, after 7 days. If nobody visits for about 60 days
  it expires; generate a new one and update IG_TOKEN.
- Ranking is likes plus comments, over up to 500 posts.
- Hidden like counts may show as a dash.
