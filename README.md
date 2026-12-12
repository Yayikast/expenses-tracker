<img src="docs/icon.svg" width="80" alt="App icon: a baht sign with a green dot">

# Expenses Tracker

A personal expense tracker for Thai payment slips. Scan slips from your photos (Krungsri, Bangkok Bank, Paotang) or add things by hand, keep track of money lent to and borrowed from friends, and see where your money goes each month.

<p>
  <img src="screenshots/home.jpg" width="200" alt="Home">
  <img src="screenshots/daily.jpg" width="200" alt="Daily calendar and spending by category">
  <img src="screenshots/history.jpg" width="200" alt="History">
  <img src="screenshots/friends.jpg" width="200" alt="A friend's balance with Lend more and Borrow">
</p>

<sub>Screenshots use made-up sample data.</sub>

## Features

- **Scan slips:** pick one or many slips from your photos. They're read with the QR code and Google Drive OCR, then you check each one and save. Duplicates are caught.
- **Home:** what you spent this month, income and left over, monthly items still to pay or receive, and a daily calendar showing "at this pace" and "per day left". Below that: spending by category with budgets, and a chart of spending per month.
- **Split bills, monthly items** (rent, phone, allowance) and **tracked separately** for big one-off costs, which stay out of monthly spending.
- **Friends:** one netted balance per friend.
- **Fast:** saving happens in the background and waits on your phone if you're offline.
- **Light and dark mode.** It can be added to your home screen like an app.

## How it works

```
Phone ──► App on GitHub Pages (docs/)
            │  Sign in with Google (only the owner's account is let in)
            ▼
          Google Apps Script API (src/)
            ├── Google Sheet  (all records)
            └── Google Drive  (slip images)
```

No paid services and no AI. Your Sheet and Drive stay private: `src/config.gs` (your IDs) and `sample/` (real slips) are git-ignored.

## Setup

1. **Back-end:** install Node.js, then:
   ```bash
   npm install -g @google/clasp
   clasp login
   clasp create --type standalone --title "Expenses Tracker" --rootDir src
   ```
   Copy `setup/appsscript.json` to `src/` and `setup/config.example.gs` to `src/config.gs`, and fill in your Sheet ID, slips folder ID and Google Client ID. Run `clasp push`, then run **`setup`** once in the Apps Script editor.
2. **Google sign-in:** in Google Cloud, create an OAuth **Web application** client.
   - Origin: `https://<username>.github.io`
   - Redirect URI: `https://<username>.github.io/expenses-tracker/`
3. **Deploy the API:** **Deploy → New deployment → Web app**, execute as **Me**, access **Anyone**. Put the `/exec` URL and the Client ID in `docs/config.js`.
4. **Publish:** push to GitHub, then **Settings → Pages**: branch `main`, folder `/docs`.

**Updating:** `git push` for the app. For the back-end, run `clasp push`, then **Deploy → Manage deployments → Edit → New version**.

## Development

```bash
npm test                # tests, no Google needed
npm run build-preview   # dev/out/index.html with fake data
```

| Folder | What's in it |
|---|---|
| `docs/` | The app: `index.html`, `styles.css`, `app.js`, `config.js` |
| `src/` | Apps Script back-end: API, sign-in, slips, Thai slip parsers, Sheet helpers |
| `setup/` | Config example and manifest |
| `tests/` | Tests and anonymised sample slip text |
| `dev/` | Local preview with a fake back-end |
