# Janitor For You (Project Σ extension)

<p align="center">
  <img src="docs/images/mobile-swipe.gif" alt="Swiping through the For You feed on a phone: opening a card's description, then swiping to the next cards" width="280">
  &nbsp;&nbsp;
  <img src="docs/images/desktop.png" alt="The For You swipe feed on desktop, with the action rail beside the card" width="520">
</p>

> **Status: 0.2.0.** Swipe feed as its own view, plus a For You list in Online > JanitorAI; import opens Sigma's own JanitorAI preview; a creator tap opens their characters in Online, and Back returns to the feed.

**JanitorAI's personalized For You feed inside Project Σ, as a swipe feed.** (`janitorai.com/?segment=discover`, `/foru/<id>`.) One recommended
character per full-height swipe slide, with ↑/↓ or j/k navigation, automatically loaded recommendations,
expandable creator descriptions, creator profile pictures, and Import / Open / Pass actions. The same feed also shows as a grid inside **Online > JanitorAI**: open **Features** and tick **For You** (below). NSFW stays opt-in in both.

## Screenshots
| | Desktop | Mobile |
|---|---|---|
| **Feed** | <img src="docs/images/desktop.png" alt="Desktop feed" width="460"> | <img src="docs/images/mobile.png" alt="Mobile feed" width="200"> |
| **Description open** | <img src="docs/images/desktop-expanded.png" alt="Desktop feed with the creator's description expanded" width="460"> | <img src="docs/images/mobile-expanded.png" alt="Mobile feed with the creator's description expanded" width="200"> |

<sub>Captured with Show NSFW off. Card art and descriptions belong to their JanitorAI creators. A higher-quality clip of the GIF is in [`docs/images/mobile-swipe.mp4`](docs/images/mobile-swipe.mp4).</sub>

## Controls
The rail beside each card, top to bottom:

| Button | What it does |
|---|---|
| **Import** | Opens the card in Sigma's own JanitorAI preview (Online), where you can import it |
| **Open** | Opens the character's page on JanitorAI in a new tab |
| ♡ **Favorites** | How many people favorited the card on JanitorAI (display only; favorite sync isn't built yet) |
| 💬 **Chats** | How many chats people have started with the card |
| 🪙 **Tokens** | The card's token count; tapping it opens or closes the description |
| **Pass** | Skips the card ("Not interested"); with **Teach the feed** on, JanitorAI is told too |

Tap the description to expand it. Scroll or swipe, ↑/↓ or j/k to move between cards.

Tap a card's **@creator** to see their characters in **Online > JanitorAI**. A **← For You** button in that creator
banner, a phone's Back, or Escape takes you back to the feed on the same card (the banner's ✕ just clears the filter).
Tags don't open anything yet (Sigma can't open Online on a tag).

### For You in the Online tab
In **Online > JanitorAI**, open **Features** and tick **For You** (under "From your extensions"). The feed's next 24
cards show in JanitorAI's own grid, with its own cards, preview and import. Two buttons sit on each of those cards:

| Button | What it does |
|---|---|
| 🚫 **Not interested** | Passes the card: it won't come back in your feed (here or in the swipe feed); with **Teach the feed** on, JanitorAI is told too. The button stays lit. Also in the preview. |
| 📱 **Open in swipe feed** | Jumps to the swipe feed, on that card |

Untick and tick **For You** again for the next 24. A search, a sort or the refresh button brings the site's own results back.
A For You page beside Characters/Lorebooks (and loading more as you scroll) needs a Sigma feature that isn't out yet.

## Install

1. In Σ, open **Settings > Extensions**, paste `https://github.com/DJLegends1011/sigma-janitor-foryou` and press **Install**, or download the zip from [Releases](https://github.com/DJLegends1011/sigma-janitor-foryou/releases) and use **Install from a File**.
2. Restart Σ (it has a server half), then switch **Janitor For You** on.

## Requirements
- Project Σ 1.6.0 or newer (extension API **2.13**: `online.open` for creator taps; 2.12 brought the Online list and card buttons, 2.7 the Hosted Browser consumer).
- Signed in to JanitorAI in Sigma (**Settings > Online > JanitorAI**). The feed is per-account; logged out there is none.
- Hosted Browser set up (**Settings > Online > Hosted Browser**); janitorai.com is behind a firewall that blocks plain requests.

## What it reads, writes and sends
- **Reads:** your JanitorAI session token from Sigma's own JanitorAI login (setting `janitoraiToken`), only to put it in
  the `Authorization` header of the requests below. It never stores or logs it.
- **Writes:** its three settings (`sendSignals`, `showNsfw`, `minTokens`). Browsing itself writes nothing to your library.
  Import opens Sigma's own JanitorAI preview: its definition fetch, duplicate check and import dialog run there;
  only confirming that native import writes the character into your library. No direct `character.import` call.
- **Sends** feed requests through the Hosted Browser to `https://janitorai.com/hampter/recsys/`:
  - `GET home` (the recommended ids), `GET home/cards` (their cards), `GET home/personalization` (a new account's readiness).
  - Only with **Teach the feed** on (off by default): `POST events` (card shown, time spent, skipped, session start/end)
    and `POST home/feedback` (Not interested), the same signals the website sends, so your feed on the site changes too.

Portraits and blurred backgrounds load from JanitorAI's image host (`https://ella.janitorai.com/`); the current
and next three swipe portraits are preloaded. Preview/import additionally uses Sigma's JanitorAI provider
network path. Open (or Import with the provider disabled/missing) opens the character's JanitorAI URL in a new tab.
The active Sigma persona name/pronouns are read locally to answer description macros; they are not sent as feed signals.

## Settings
| Key | Default | Meaning |
|---|---|---|
| `sendSignals` | `false` | Send view/skip/not-interested signals like the site does |
| `showNsfw` | `false` | Show cards JanitorAI marks NSFW (only an explicit `true` opts in) |
| `minTokens` | `100` | Hide cards under this many tokens (filters out "announcement" bots) |

## How a new account's feed starts (observed in the site's client)
1. A new profile has `tag_preferences.status: "pending"`; the site redirects to `/onboarding?step=interests`, an
   "interests wall" where you pick tags (or skip). Saved with `PATCH /hampter/profiles/mine/tag-preferences`
   `{ tag_ids, custom_tags, status }`. Older accounts read `"not_required"`.
2. The first `GET recsys/home` may answer `personalization: "pending"`; the client polls `home/personalization` up to
   4 × 1 s, then asks again. This extension does the same.
3. After that it learns from the events above, plus chats started from the feed (`recsys_context` on chat create).

## Next steps
- **STOPGAP preview readiness:** `client/core/preview.js` isolates private `browseView._initialized` and
  `window.ProviderRegistry` activation/deactivation calls, pending **Online Browse - Extension Content Modes**.
  Cold activation rebuilds Online's pane, can reset its prior search/scroll, and triggers an initial browse request.
  Missing/failing/stalled internals degrade to an informational toast, never a half-wired preview.
- A creator opens Online > JanitorAI on their characters (Sigma's `online.open`, api 2.13). A tag still shows a
  feature-needed toast: `online.open` takes no tag yet (requested).
- **STOPGAP "← For You":** `client/back-to-foryou.js` puts a button in JanitorAI's creator banner (core markup) and
  registers it with `ctx.ui.addOverlay`, so Back/Escape return to the feed; it steps aside while another popup is open.
  Replace it once Sigma sends Back to the view that ran `online.open` (requested: "Back returns to the view that sent you").
- **For You as a mode beside Characters/Lorebooks in Online > JanitorAI**, with the swipe layout and endless loading, once
  Sigma ships extension content modes (requested). Until then the swipe feed is its own view and Online gets the
  one-page `browse.list` grid; refreshing that list redraws it from the top, so it can't load more as you scroll.
- "Open in swipe feed" is on the cards only: from the preview it would leave the preview open over the swipe feed, and no door closes it.
- `session.js` is a STOPGAP (reads the core JanitorAI token, never refreshes it). Candidate feature request: a provider-session door.

## Tests
`node --test test/` from this folder (set `SIGMA_DIR` to your Project Σ checkout for the lint check).
`test/index.js` makes the directory form work on Node versions that resolve it as a module.
The equivalent direct suite command is `node --test test/*.test.mjs`.

## License
GPL-3.0 © DJLegends. See [`LICENSE`](LICENSE).
