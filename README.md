# Player Progress

A phone-friendly web app for recording player skill tests, with personal records, progress since each player's first test, and a report image you can text to a parent. Several coaches can score at once, and scoring keeps working without signal.

It's plain HTML, CSS and JavaScript, so there is nothing to build. GitHub Pages hosts it and a free Firebase project stores the scores.

**No player names belong in this repo.** They live in your private database and are typed into the app.

## Set it up

Allow about 20 to 30 minutes, on a computer. Firebase's screens change now and then, so button names may differ slightly.

### 1. Put the code on GitHub

1. Create a new repository, for example `player-progress`. On a free GitHub plan it needs to be **public** for Pages to work.
2. Choose **uploading an existing file** and drag in everything inside this folder, including the `js`, `fonts`, `icons` and `tests` folders. Commit.
3. Go to **Settings > Pages**. Under **Build and deployment** pick **Deploy from a branch**, then `main` and `/ (root)`. Save.
4. After a minute or two the app is at `https://YOUR-USERNAME.github.io/player-progress/`.

It now runs in *practice mode*: fully working, but each device keeps its own scores. Carry on to connect the coaches.

### 2. Create the free database

1. At <https://console.firebase.google.com>, create a project. Google Analytics isn't needed. Stay on the no-cost **Spark** plan.
2. **Authentication > Get started > Sign-in method**: turn on **Google**, and also **Email/Password** if any coach doesn't use Google.
3. **Firestore Database > Create database**: keep the default name, choose a location near you, and start in **production mode**.
4. **Project settings > Your apps**: click the web icon (`</>`), give it any nickname and register it. Copy the `firebaseConfig` values it shows.
5. On GitHub, open `js/firebase-config.js`, click the pencil, and replace `null` with those values, following the example in the file. Commit.

These config values are safe to publish. They identify the project; step 3 controls who gets in.

### 3. Lock it to your coaches

1. Open `firestore.rules` and copy all of it.
2. In **Firestore Database > Rules**, replace what's there.
3. Change `you@example.com` to your own email, all lowercase, and press **Publish**.

Make that change only in Firebase, so your email stays out of the public repo. Whoever is named there is the owner and manages the coach list.

### 4. Allow your web address

In **Authentication > Settings > Authorized domains**, add `YOUR-USERNAME.github.io`.

### 5. Start using it

1. Open the app, sign in with the owner email, and enter your players and test dates.
2. Add the other coaches under **Setup > Coaches**. They open the same address and sign in with that email.
3. On each phone, add it to the home screen. iPhone: Safari, Share, **Add to Home Screen**. Android: Chrome menu, **Add to Home screen** or **Install app**.
4. Open it once with signal on each phone before a test day, so it can load without signal later.

Already entered scores in practice mode? Use **Setup > Save backup** before step 2, then **Restore backup** after signing in.

## How scoring works

| Situation | What the app does |
|---|---|
| Baseline | A player's first result on that metric, by date. A missed test day is skipped, not counted as zero. |
| PR | The best result so far. It is highlighted in gold from the second result on. |
| Different volumes | 7 of 10 and 4 of 5 are compared as 70% and 80%. The change shows as `+10 pts`, meaning percentage points. |
| Range goals | Connection and attack angle show in range or out, and how the number moved. They have no PR. |
| Several tries | Pop time keeps the best throw. You can choose best or average for each metric. |
| Changing the volume | In Setup it applies to dates not yet scored. To change one date only, use **Change reps** on its scoring screen. |
| Removing a metric or player | It's hidden and the scores are kept. Restore it, or delete it for good, from the bottom of that list in Setup. |
| Team goal | Counts players whose best day reached the goal. |

## Looking after the data

- Save a backup from **Setup** after each test day. Firebase's free plan has no automatic backups.
- Backups and spreadsheets contain player names. Keep them out of this repo.
- To remove a coach, use **Setup > Coaches**.

## For developers

- `js/logic.js` scoring rules, `js/store.js` storage and sync, `js/app.js` screens, `js/report.js` report image, `sw.js` offline support.
- Run the tests with `npm test` (Node 20 or later).
- Run it locally with `python3 -m http.server`, then open <http://localhost:8000>. Opening `index.html` directly won't work.
- If you add a file the app loads, list it in `SHELL` in `sw.js`.

The Anton typeface is included under the SIL Open Font License (`fonts/Anton-OFL.txt`).
