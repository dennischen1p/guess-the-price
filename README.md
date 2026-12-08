# The Holiday Price Is Right (multi-host)

A price-guessing game where anyone with the invite code can create their own host account, build their own games with their own photos and prices, and share a link with family and friends. Each host only sees their own games, photos, and results.

## Pages

| Page | Who uses it |
| --- | --- |
| `/` | Home page: join a game with a code, or go to hosting |
| `/play?g=CODE` | Players. Hosts share this link |
| `/host` | Hosts: sign up, log in, create and manage games |
| `/owner` | You (the site owner): reset a host's forgotten password, delete accounts |

## How hosting works

1. Go to `/host`, choose **Create account**, and enter name, email, password, and the invite code.
2. Click **Create game**. Each host can have up to 10 games, each with up to 30 items.
3. Add items: photo, name, optional description, and the real price. Reorder, edit, or delete them.
4. Pick a theme, how players sign in (name only, or name and email), and optionally set a closing time.
5. Copy the game link and send it out. Watch results, remove a player, export CSV, or reset results.

Items lock once someone starts playing (so scores stay fair). "Reset all results" unlocks them.

## Themes

Each game has its own theme, chosen under **Game settings**. Players see it on the game page.

| Theme | Look |
| --- | --- |
| Classic Christmas | Pine green and berry red, stars and ornaments, light snowfall |
| Winter Wonderland | Icy blues, snowflakes, falling snow |
| Cozy Cabin | Warm plaid, burnt orange and forest green |
| Candy Cane | Red and white stripes |
| Gingerbread House | Cookie brown with white icing trim |
| Festival of Lights | Royal blue, silver stars, gold accents |
| Midnight Sparkle | Night sky with gold confetti (great for New Year's) |
| Northern Lights | Dark sky with green and purple aurora, falling snow |

Content panels stay light in every theme so text is easy to read. Falling snow is turned off for anyone whose device is set to reduce motion.

## Deploy on Vercel

1. Create a new GitHub repository and upload the **contents** of this folder (not the folder itself).
2. In Vercel: **Add New > Project**, import the repo. Framework preset: **Other**. Leave build settings empty.
3. In the project: **Storage > Create Database > Neon (Postgres)** and connect it to the project. This adds `DATABASE_URL`.
4. In **Settings > Environment Variables**, add:
   - `HOST_SIGNUP_CODE`: the invite code people need to create a host account (for example `jinglebells2026`). Strongly recommended, otherwise anyone who finds the site can sign up.
   - `ADMIN_KEY`: a long random value for the `/owner` page.
5. **Deployments > ... > Redeploy** so the new variables take effect.

All tables are named `hpg_*`, so this can safely share a database with the earlier single-game version.

## Run locally

```
npm install
HOST_SIGNUP_CODE=test ADMIN_KEY=test node local-server.js
```

Then open http://localhost:8080. Without `DATABASE_URL`, data is kept in memory and lost on restart.

## Notes

- Passwords are hashed with scrypt; sessions last 30 days and end on log out or password change.
- There is no email-based password reset. A host who forgets their password asks the site owner, who uses `/owner` to issue a temporary password.
- Photos are resized in the browser (max 1000 px) and stored in Postgres. Neon's free tier has 0.5 GB of storage, which is roughly a few thousand photos.
- Vercel's free Hobby plan is for personal, non-commercial use.
