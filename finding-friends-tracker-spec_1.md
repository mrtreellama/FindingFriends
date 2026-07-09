# Finding Friends — Score Tracker
### Software Specification (v1.0 — rules confirmed)

---

## 1. Purpose

A lightweight, mobile-friendly web app for one family scorekeeper to track a live game of **Finding Friends** (找朋友) at the table: who is declaring, the trump suit/rank, the called "friend" cards, the defending side's final points, and each player's level across rounds.

The app is single-user, client-side only, and deployable as a static site on **GitHub Pages** (no server, no database, no login).

---

## 2. Background & tracking problem

Finding Friends is a member of the Sheng Ji (升级 / "Tractor") family. What makes it distinct — and annoying to score by hand — is that **partnerships re-form every round**:

- One player becomes the **declarer** by declaring trump.
- The declarer calls one or more **friend cards** (e.g. "the first Ace of Spades played"). Whoever holds and plays a called card secretly joins the declarer's side. Teams are hidden until those cards appear.
- The remaining players are **defenders**, who collect **point cards** (5 = 5, 10 = 10, K = 10) into a pile.
- The defenders' **final point total** decides the round — declaring side wins, a tie, or defenders win — and how far the winning side's **level** advances (see Appendix A).

Because teams reshuffle each round, keeping paper score is error-prone. The app's job is to hold this state cleanly and do the running arithmetic.

> **Note on rules:** All house rules are confirmed — 3 decks (300 pts) at both 5 and 6 players, 2 friends at 6 / 1 at 5, per-player levels, next declarer from the winning side, no fixed end (players stop by agreement), and the advancement bands in Appendix A. The only minor design choice left is what happens once a player reaches rank `A` (§11).

---

## 3. Goals / Non-goals

**Goals**
- Set up a game for **5 or 6 players** with named players.
- Let the scorekeeper pick the **starting rank** (default `2`, but any of `2…A` selectable), since your family sometimes begins on a different card.
- Track each round: declarer, trump suit, trump rank, called friends, revealed friends, defender point tally, and outcome.
- Maintain each player's **current level** across rounds and show live standings.
- Persist state locally so a phone lock or refresh doesn't lose the game.
- Full **history** of past rounds; ability to edit/undo mistakes.

**Non-goals (for now)**
- No enforcement of legal plays or trick-by-trick card logic — this is a **scorekeeper**, not a game engine.
- No multi-device real-time sync (single scorekeeper's device is the source of truth).
- No accounts, no backend, no online multiplayer.

---

## 4. Users & context of use

- **Primary user:** one family member acting as scorekeeper, on a phone, at the table.
- **Environment:** casual, sometimes noisy, one-handed use likely. Speed and legibility beat feature depth.
- **Secondary:** occasionally reviewing history on a laptop.

Design implication: **mobile-first**, large tap targets, minimal typing, immediate persistence.

---

## 5. Configurable rule settings

These are set at game creation and stored with the game. All values are confirmed; `deckCount` and `friendsPerRound` are fixed constants, shown for completeness.

| Setting | Type | Default | Notes |
|---|---|---|---|
| `playerCount` | 5 or 6 | 6 | Drives friends-called count |
| `deckCount` | const | **3** | **Fixed** — always 3 decks (300 pts) at 5 and 6 players; not user-selectable |
| `startingRank` | 2…A | 2 | Where levels begin; **selectable per your request** |
| `friendsPerRound` | const | **2 at 6p, 1 at 5p** | **Fixed by player count**, not free-set |
| `levelMode` | `perPlayer` | `perPlayer` | **Confirmed:** every player carries their own rank |
| `outcomeBands` | table | Appendix A | Maps defender points → outcome (declaring / tie / defending) **and** level delta |

---

## 6. Functional requirements

### 6.1 Game setup
- FR-1 Create a new game: choose player count (5/6), enter player names, choose starting rank, and (optionally) adjust the rule settings in §5.
- FR-2 Resume an in-progress game or start fresh; a game-list/home screen shows saved games with status and date.

### 6.2 Live round tracking (the core screen)
- FR-3 Start a round: select the **declarer** and the **trump suit**. Trump rank auto-fills from the declarer's current level (a snapshot is stored on the round).
- FR-4 Record the **called friend card(s)**: rank + suit + ordinal ("first"/"second" occurrence). Number of inputs follows `friendsPerRound`.
- FR-5 **Reveal a friend:** as a called card is played, tap to mark which player revealed it; that player visibly joins the declaring side. Sides update live on screen.
- FR-6 **No live point tracking.** Points are not tallied during the round; the defenders' final point total is entered manually when the round is closed (see §6.3).
- FR-7 A live panel shows: current declarer, trump suit + rank, and declaring side vs. defending side (as revealed).

### 6.3 Closing a round
- FR-8 Close the round: **manually enter the defenders' final point total**; the app maps it through the Appendix A bands to record the **outcome** — declaring side wins, **tie**, or defenders win.
- FR-9 **Level advancement:** the app computes the level delta from the same band and applies it to **every player on the winning side** (**a tie advances no one**). The computed value is shown for confirmation and stays editable in case of an odd hand.
- FR-10 Persist the closed round to history and update player levels. **Next declarer:** the app pre-filters the picker to the **winning side** (the declaring side's players if they won, otherwise the defenders) and the scorekeeper taps who declares next. On a **tie**, the picker defaults to the current declarer but allows any player.

### 6.4 Standings & history
- FR-11 Standings view: every player and current level, sorted highest-first, with the leader highlighted. `A` is the ceiling (see §7); players who have reached `A` are marked.
- FR-12 History view: chronological list of rounds with declarer, trump, friends revealed, final points, winner, and per-side level delta. Tap a round to view/edit details.

### 6.5 Editing, undo, and data safety
- FR-13 Edit or delete any past round; recomputing dependent standings.
- FR-14 Undo the last round close.
- FR-15 **Export / import** the full game as a JSON file (backup + move between devices). *(Optional stretch: encode game state in a shareable URL.)*
- FR-16 Autosave to `localStorage` after every state change.
- FR-17 **End game manually.** Since there is no built-in end condition, the scorekeeper can end/archive the current game at any time; its final standings are preserved in history.

---

## 7. Domain model

```jsonc
// GameSettings
{
  "playerCount": 6,
  "deckCount": 3,
  "startingRank": "2",           // "2".."10","J","Q","K","A"
  "friendsPerRound": 2,          // 2 at 6 players, 1 at 5 players
  "levelMode": "perPlayer"
  // outcome/advancement bands come from the rules module (Appendix A)
}

// Player
{ "id": "p1", "name": "Mike", "level": "2" }   // level = current rank

// CardSpec (a called friend, or any card reference)
{ "rank": "A", "suit": "spades", "ordinal": 1 } // "first Ace of Spades"

// Round
{
  "index": 3,
  "declarerId": "p1",
  "trumpSuit": "hearts",
  "trumpRank": "5",               // snapshot of declarer level at round start
  "calledFriends": [ { "rank": "A", "suit": "spades", "ordinal": 1 } ],
  "revealedFriends": [ "p4" ],    // playerIds, filled as cards appear
  "defenderPoints": 65,
  "winningSide": "declaring",     // "declaring" | "tie" | "defending" | null (open)
  "levelDeltas": { "p1": 2, "p4": 2 }, // per winning player; empty {} on a tie
  "notes": "",
  "startedAt": 0, "closedAt": 0
}

// Game (session)
{
  "id": "g-2026-07-08-01",
  "createdAt": 0,
  "settings": { /* GameSettings */ },
  "players": [ /* Player[] */ ],
  "rounds": [ /* Round[] */ ],
  "status": "active"              // "active" | "ended" (ended manually by the scorekeeper)
}
```

Rank ordering constant: `["2","3","4","5","6","7","8","9","10","J","Q","K","A"]`. Levels advance along this list from `startingRank`. **`A` is the ceiling:** a win that would push a player past `A` leaves them at `A` (their trump rank stays `A`). There is no automatic game end — play continues until the family agrees to stop (see §11 for an optional at-`A` tiebreaker).

---

## 8. Screens & flows

1. **Home / game list** — resume active game, start new, view finished games, export/import.
2. **New game setup** — player count → names → starting rank → (collapsible) advanced rule settings.
3. **Active round dashboard** *(primary screen)*:
   - Top: declarer, trump suit + rank.
   - Middle: two columns — Declaring side / Defending side — players move between them as friends are revealed.
   - Called-friend chips with a "reveal → pick player" action.
   - "Close round" button.
4. **Close round sheet** — **enter final defender points**; app shows the resulting outcome (win / tie / loss) and computed level change to confirm; then pick the **next declarer from the winning side**.
5. **Standings** — levels per player, leader highlighted.
6. **History** — round log; tap to edit.
7. **Settings** — edit current game's rules (with a warning if changing mid-game), export/import, reset.

Flow: `Home → New game → Round dashboard → Close round → (Standings/History) → next Round…`

---

## 9. Non-functional requirements

- **NFR-1 Offline-first:** fully functional with no network after first load (static assets + `localStorage`). Optional PWA manifest + service worker so it installs to the home screen.
- **NFR-2 Mobile-first & accessible:** minimum 44px tap targets, high-contrast, readable at arm's length, works in portrait.
- **NFR-3 Zero data loss:** every mutation autosaves; export provides a manual backup.
- **NFR-4 Performance:** instant interactions; the app is tiny.
- **NFR-5 No secrets / no PII beyond player display names**, all stored locally.

---

## 10. Technical architecture & deployment

**Chosen stack: zero-build vanilla JS (Option A).**
- A single **`index.html`** with plain JavaScript and CSS — no build step, no framework, no bundler. Commit to the repo and it's live on GitHub Pages.
- The app is a **single screen with view-switching** (show/hide sections in JS), so there is **no client-side router** — which also sidesteps GitHub Pages' lack of an SPA fallback. No hash routing, no `404.html` needed.
- **State:** one in-memory object mirrored to `localStorage` (a games index plus one key per game). No backend.
- **Rules module:** the Appendix A band table lives in one small function, so scoring changes happen in exactly one place.

**GitHub Pages deployment (dead simple with this approach):**
- Put `index.html` at the repo root, push to `main`, then enable Pages → "Deploy from branch" (root). The app serves at `username.github.io/<repo-name>/`.
- Add an empty `.nojekyll` file so GitHub doesn't run Jekyll over the assets.
- Everything is relative and there's no router, so the repo-name subpath "just works" — no base-path config to get wrong.

**Repo layout:**
```
/ (repo)
  index.html      (markup + views)
  app.js          (state, rules module, localStorage, view-switching)
  styles.css
  .nojekyll
```
Everything could even live in a single `index.html`; splitting `app.js` / `styles.css` is just for readability.

---

## 11. Open questions

**All core rules confirmed:** 3 decks (300 pts) at 5 and 6 players · per-player levels · 2 friends at 6p / 1 at 5p · advancement bands per Appendix A · next declarer from the winning side · no fixed end (stop by agreement).

Two small design choices remain — I've picked sensible defaults you can override:

1. **At rank `A`:** default is to **cap at `A`** (further wins keep the player at `A`). If you'd rather have a clear leader when several players reach `A`, I can instead count "wins while at `A`" as a tiebreaker. *(Default: cap at `A`.)*
2. **The `≥ 300` boundary:** a defender total of exactly 300 falls in the top band (Defenders **+3**), since your table listed `>300`. *(Default: treat `≥ 300` as the top band.)*

---

## 12. Phased delivery

- **MVP (v1):** setup (5/6 players, starting rank), active round dashboard (declarer, trump, reveal-friend), close round with manual defender-points entry → **band-computed outcome + level delta (confirmable)** → next-declarer-from-winner picker, standings, history, manual end-game, localStorage persistence, JSON export/import.
- **v2:** edit/undo of past rounds with standings recompute, PWA install, polish.
- **v3 (stretch):** shareable-URL game state, per-player stats over multiple games, light/dark theme.

---

## Appendix A — Scoring / advancement (confirmed)

Defender final points → outcome and level delta. The delta applies to **every player on the winning side**; a tie advances no one. Ranges are inclusive.

| Defender points | Outcome | Level change |
|---|---|---|
| 0 | Declaring wins | Declaring **+3** |
| 1 – 59 | Declaring wins | Declaring **+2** |
| 60 – 119 | Declaring wins | Declaring **+1** |
| 120 – 179 | **Tie** | none |
| 180 – 239 | Defenders win | Defenders **+1** |
| 240 – 299 | Defenders win | Defenders **+2** |
| ≥ 300 | Defenders win | Defenders **+3** |

This table is the single source of truth for the rules module (`/src/rules`). Both the outcome and the delta are derived from it, so changing the game's difficulty later means editing only this one place.
