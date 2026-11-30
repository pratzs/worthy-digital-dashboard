# Connecting LinkedIn and TikTok to the dashboard

The dashboard reads both by itself once a day, once each app is approved and an admin has signed in once. Until then the
figures are typed in on the Social and web page. Read only: the dashboard never posts anything. Code: `lib/socialApis.js`.

Who does what:

- **The LinkedIn page admin** (a Super admin of the Worthy and V J Trading pages) creates the LinkedIn app and asks for access.
- **Whoever holds the @worthyproducts__ login** creates the TikTok app.
- **Pratham** puts the app keys into Vercel. Then, from the Command Center's Social and web tab, he sends each admin a one-time connect link.

---

## LinkedIn

1. Go to https://www.linkedin.com/developers/apps and press **Create app**.
   - App name: `Worthy Reports`
   - LinkedIn Page: **Worthy** (the company page; LinkedIn asks a page admin to verify it)
   - Privacy policy URL: `https://worthy.nz/privacy/`
   - App logo: the Worthy W logo
   - Tick the legal agreement, then **Create app**.
2. On the app's **Settings** tab, press **Verify** next to the company page and approve it as the page admin.
3. On the **Products** tab, request **Community Management API**. Use these answers:
   - What is your use case: *Internal reporting. Worthy (a New Zealand wholesale distributor) shows its own LinkedIn company pages' follower counts and post statistics on its private management dashboard, next to its website and Facebook figures. Read only; nothing is posted.*
   - Pages: Worthy (`linkedin.com/company/worthynz`) and V J Trading (`linkedin.com/company/vjtrading`).
   - Business email and company details as asked. LinkedIn checks that the business is real. It usually takes a few days to a couple of weeks.
4. On the **Auth** tab, under **Authorized redirect URLs**, add:
   `https://worthy-digital-dashboard.vercel.app/api/public/social-callback/linkedin`
5. From the **Auth** tab, send Pratham the **Client ID** and **Client Secret**. Use a password manager or tell him in person, never by email.
   He adds them in Vercel as `LINKEDIN_CLIENT_ID` and `LINKEDIN_CLIENT_SECRET`, then redeploys.
6. Once LinkedIn approves the Community Management API, Pratham presses **Copy connect link** for LinkedIn on the Social and web tab and sends it to the page admin.
7. The admin opens the link, signs in to LinkedIn and presses **Allow**. They need to be a Super admin of both pages. A page saying "LinkedIn connected" means it's done.

The sign-in lasts 60 days and renews itself for a year. After a year, send a new connect link.

## TikTok

1. Go to https://developers.tiktok.com, log in with the TikTok account that owns **@worthyproducts__**, then **Manage apps → Connect an app**.
   - App name: `Worthy Reports`
   - Category: Business / Utility
   - Description: *Shows Worthy's own TikTok follower count and video statistics on Worthy's private management dashboard. Read only.*
   - Terms of service URL: `https://worthy.nz/terms/`
   - Privacy policy URL: `https://worthy.nz/privacy/`
   - Platform: **Web**, website URL `https://worthy-digital-dashboard.vercel.app`
2. Add products: **Login Kit** and **Display API**.
   - Scopes: `user.info.basic`, `user.info.stats`, `video.list`.
   - Login Kit redirect URI:
     `https://worthy-digital-dashboard.vercel.app/api/public/social-callback/tiktok`
3. Submit for review. TikTok asks for a short screen recording of the sign-in; Pratham can make it once the keys are in, using the connect link. It usually takes a few days.
4. Send Pratham the **Client key** and **Client secret** (never by email).
   He adds them in Vercel as `TIKTOK_CLIENT_KEY` and `TIKTOK_CLIENT_SECRET`, then redeploys.
5. Once approved, Pratham sends a connect link. The account owner opens it, signs in to TikTok and presses **Authorize**.

The sign-in renews itself every day for a year.

## What the dashboard reads

| | LinkedIn (each page the admin manages that we report on) | TikTok |
|---|---|---|
| Followers | today's count, kept as the month's figure | today's count, kept as the month's figure |
| Views | impressions in the month | views so far of the videos posted that month |
| Engagements | clicks + reactions + comments + reposts in the month | likes + comments + shares so far of those videos |
| Posts | posts published in the month | videos posted in the month |

Each month says whether it was read automatically or typed in. Months typed in before connecting are kept.
