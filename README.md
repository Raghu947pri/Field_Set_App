# IPL Trophy Chase: installable app

Everything in this folder is the app. Upload the whole folder, as it is, to any static web host. Once it is online over `https`, phones and computers can install it like an app: it gets a home-screen icon, opens full screen, and keeps working offline.

## Put it online (pick one, both are free)

**Netlify Drop (no code tools needed)**
1. Go to https://app.netlify.com/drop and sign in or create a free account.
2. Drag this whole folder onto the page.
3. Netlify gives you a link like `https://something.netlify.app`. Rename it under Site configuration if you like.

**GitHub Pages**
1. Create a public repository on GitHub and upload every file in this folder (keep the `icons` folder).
2. In the repository, open Settings → Pages, set the source to the `main` branch and the root folder, then save.
3. After a minute the app is live at `https://<your-username>.github.io/<repository-name>/`.

## Install it

- **Android (Chrome):** open the link, then tap the menu ⋮ → **Install app** (or **Add to Home screen**).
- **iPhone or iPad (Safari):** open the link, tap Share → **Add to Home Screen**.
- **Windows, Mac or Chromebook (Chrome or Edge):** open the link and click the install icon at the right of the address bar.

## Good to know

- The leaderboard, Super Teams and play counts are saved on each device in this version. The shared, everyone-sees-it leaderboard only exists in the Claude-hosted copy; sharing it in a self-hosted app needs a small online database (for example Firebase or Supabase).
- To update the app, replace the files on the host. Players get the new version the next time they open it online.
- Opening `index.html` straight from your computer works for a quick look, but installing needs the hosted `https` link.
- Security: `index.html` carries a Content-Security-Policy that only runs this app's own scripts. On Netlify, the `_headers` file adds more protections (no framing by other sites, no MIME sniffing, no camera or location access). GitHub Pages ignores `_headers`, but the policy inside `index.html` still applies. Keep `_headers` in the folder when you upload.
