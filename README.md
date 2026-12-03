# Express Message Board (SQLite + Docker + Auto Dark Mode)

## Quick Start

```bash
docker compose up --build
```

- **Send Page:** http://localhost:3000/send
- **Display Page:** http://localhost:3000/display

## Features
- **Unique Active Usernames:** Prevents duplicate usernames across active sessions until released/changed.
- **SQLite Storage:** Persists messages in `./data/messages.db` via a Docker volume.
- **Responsive Mobile UI:** Touch-friendly inputs, `16px` font sizes (preventing iOS auto-zoom), safe-area padding, and sticky navigation.
- **Auto Theme:** Automatically adapts to system Light or Dark mode using `prefers-color-scheme`.
