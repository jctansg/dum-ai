# Dum AI

Play dum (dam), the draughts of Singapore and Malaysia, against a built-in engine or your own AI — with compulsory captures and kings that fly along the diagonals.

**Live:** https://jctansg.github.io/dum-ai/

## Features
- Authentic dum rules: men step diagonally forward only, all captures are compulsory, and a missed or declined capture forfeits the piece
- Crowning: a man reaching the far row becomes a king that slides the whole diagonal and captures from a distance
- Longest-capture rule enforced by the engine
- Built-in local engine as a zero-setup fallback — fully playable offline
- Optional AI opponent on any OpenAI-compatible endpoint (BYOK); every AI move is validated against the legal move list and illegal attempts are reversed and re-asked
- Undo, new game, move list, score display and forfeit-decline prompt
- Works as a PWA — installable and cached for offline play
- Twelve languages, picked from the language selector in the topbar

## Languages

English, 中文, हिन्दी, Español, Français, Bahasa Indonesia, Português, Русский, العربية, 日本語, 한국어, Tiếng Việt — pick a language in the topbar.

## Play

- Works instantly against the built-in local engine — no setup needed
- Optional AI opponent: OpenAI-compatible endpoint in settings; every AI move is validated against the legal move list (illegal moves are reversed and the model re-asked)
- Key stays in this browser's localStorage

## Run locally

Any static server from the repo root or this folder:

```bash
python3 -m http.server 8000
# → http://localhost:8000/dum-ai/index.html
```

## Structure

```
dum-ai/
├── index.html … vn.html   # one page per language
├── style.css              # all styles
├── app.js                 # game engine + AI logic (ES module)
├── i18n.js                # dictionaries + t()/applyStaticI18n()
├── sw.js                  # service worker (PWA offline cache)
├── manifest.webmanifest   # PWA manifest
└── icon.svg / og-image.png
```

## License

MIT
