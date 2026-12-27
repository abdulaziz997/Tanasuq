# Tanasuq

**English** | [العربية](docs/README_AR.md)

**Live demo:** [tanasuq-production.up.railway.app](https://tanasuq-production.up.railway.app). Choose **Try as Admin** or **Try as Agency User**; no account is needed.

A full-stack web prototype that helps municipalities and service agencies coordinate road excavation works. Tanasuq detects schedule conflicts on the same road segment before work starts, explains each one, and suggests alternative dates for staff to review.

![Coordination map](docs/images/map.jpg)

> **Cooperative training project.** I built this on my own initiative during my cooperative training at Hail Region Municipality, as an Artificial Intelligence student at the University of Hail. **All data is synthetic.** It is not an official municipal product, has not been adopted by the municipality, and is not connected to its systems.

## The Problem

Water, electricity, telecom, sewer, lighting and road agencies often plan their works separately. On the same street, this can lead to:

| Situation | How Tanasuq responds |
|---|---|
| Two works overlap in time | High-priority alert showing the shared days |
| Excavation follows new asphalt | High-priority alert for the risk of digging up a new road |
| Two agencies dig within days of each other | Suggestion to combine the works in one closure |

## Key Features

- **Interactive map:** road segments, conflict markers, filters and a time slider.
- **Work request management:** add, edit, import and export planned projects, and preview their impact before saving.
- **Scheduling:** alternative dates that keep the project duration and respect confirmed constraints.
- **In-app alerts:** clear reasons and dates, review status, notes and a printable report.
- **Dashboard and audit log:** key indicators, items that need review, and a record of changes.
- **Role-based access:** administrators manage all agencies; agency users edit only their own projects. Permissions are enforced on the server.
- **Optional AI assistance (Google Gemini, local only):** explains alerts, compares suggested dates, and extracts project fields from PDF or TXT files for human review. It is off in the public version.
- **One-click demo access (optional):** "Try as Admin" and "Try as Agency User" open a normal server session for dedicated demo accounts.
- **Bilingual interface:** Arabic (right-to-left) and English (left-to-right).

Conflict detection and date suggestions are **rule-based and explainable**. They do not depend on AI.

> **Public version:** Gemini is disabled in code, so no request is sent to Gemini or any paid API. The assistant runs in a clearly labelled **demo mode**: its replies are prepared text filled with the system's computed data, not AI output. Document analysis is unavailable. Everything else works normally.

## Screenshots

| Conflict details | Suggested dates |
|---|---|
| ![Conflict details](docs/images/map-alert.jpg) | ![Suggested dates](docs/images/alternatives.jpg) |

| Projects | Assistant (demo mode, no AI) |
|---|---|
| ![Projects](docs/images/projects.jpg) | ![Assistant in demo mode](docs/images/assistant.jpg) |

<sub>The interface displays the name with the spelling "Tanaseq".</sub>

## Architecture

```mermaid
flowchart TB
  UI["Frontend<br/>React + TypeScript"]
  subgraph BE["Backend (Node.js)"]
    API["Express REST API<br/>sessions and permissions"]
    SRV["Services<br/>validation, storage, audit log"]
    ENG["Rules engine<br/>conflicts and alternative dates"]
    AI["AI module<br/>explanations and field extraction"]
  end
  DB[("SQLite")]
  GEM(["Gemini API (optional, local only)"])
  OSM(["OpenStreetMap tiles"])
  UI -->|JSON| API
  UI -.-> OSM
  API --> SRV
  API --> AI
  AI --> SRV
  SRV --> ENG
  SRV --> DB
  AI -.-> GEM
```

## Tech Stack

| Layer | Technologies |
|---|---|
| Frontend | React 19, TypeScript, Vite 8, Tailwind CSS 4, React Leaflet |
| Backend | Node.js 26, Express 5, express-session, bcryptjs |
| Database | SQLite with better-sqlite3 |
| AI | Google Gemini through `@google/genai`, optional, local only, called from the server |
| Documents and data | unpdf (PDF text), Papa Parse (CSV) |
| Quality | Vitest, Playwright, ESLint |

## Project Structure

```text
Tanasuq/
├── frontend/         React interface
├── backend/          Express API, rules engine, migrations and AI module
├── database/         Synthetic CSV data; the SQLite file is created here at runtime
├── shared/           Types and validation used by the frontend and backend
├── tests/            Unit, API and browser tests
├── scripts/          Helper commands
├── demo_documents/   Synthetic sample letters
├── docs/             Arabic documentation and images
└── Dockerfile        Production image used by Railway
```

## Getting Started

**Requirement:** Node.js 26 (26.13.0 or later, below 27). Tested on 64-bit Windows 10.

```bash
git clone <repository-url>
cd Tanasuq
npm ci
npm run setup:accounts
npm run build
npm start
```

Open **http://127.0.0.1:3001**.

- `setup:accounts` creates demo accounts (`admin`, `water.user`, `lighting.user`) and prints random passwords once in the terminal.
- The first run creates the database with 12 synthetic projects.
- If PowerShell blocks `npm`, use `npm.cmd`.
- For development, run `npm run dev` and open http://127.0.0.1:5173.

**Optional Gemini setup (local only):** copy `.env.example` to `.env` and set `GEMINI_API_KEY`. Without a key, the assistant uses the labelled demo mode, document analysis is unavailable, and everything else works.

## Deploy to Railway

Railway builds the included `Dockerfile` automatically. The SQLite database lives on a Railway volume, so it survives redeployments.

1. In Railway, create a project from this GitHub repository.
2. Add a **volume** to the service with the mount path `/data`. The app refuses to start in public mode without persistent storage.
3. Add the service **variables**:

   | Variable | Value |
   |---|---|
   | `TANASEQ_DEMO` | `1` to show the two quick-login buttons |
   | `SESSION_SECRET` | Optional. A random value of at least 32 characters; if omitted, the server creates one and keeps it on the volume |

   To set your own secret, generate it with `node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"`.
   Do not add `GEMINI_API_KEY`. The public version ignores it, so AI usage costs nothing.
4. In the service settings, set the **healthcheck path** to `/api/health`.
5. Deploy, then generate a public domain under **Networking**.

`PORT` and the volume path are provided by Railway. The `Dockerfile` sets `TANASEQ_PUBLIC=1`, which enables HTTPS-only cookies, security headers and rate limits, and turns Gemini off. Use a single instance; volumes do not support replicas.

**How the public demo is protected**

- Demo passwords are random and never shown or logged; the buttons are the only way in. Setting `TANASEQ_DEMO` to empty disables both accounts and their sessions.
- Demo visitors cannot create, edit or disable accounts, or change passwords, and cannot see other accounts.
- Requests, sign-ins, imports and assistant questions are rate limited per visitor.
- Document uploads are closed, and no visitor text is sent to an AI service.
- All demo visitors share the same synthetic projects. The demo admin can restore the original data from the Projects page.

To create private accounts on the server, run `node dist/server/backend/setup-accounts.js` in the service shell (`railway ssh`).

## Tests

```bash
npm test                          # unit and API tests
npx playwright install chromium   # first time only
npm run test:e2e                  # browser tests
```

Tests use separate databases. Passwords inside `tests/` are made-up test values.

## Limitations

- Prototype. The public mode is meant for demonstration with synthetic data, not for real operations, and has not been tested with real coordination staff.
- Conflicts are matched by road segment, not by spatial (GIS) analysis.
- The 90-day post-asphalt and 30-day coordination windows are experimental settings, not official rules.
- Alerts appear inside the application only; there are no email or SMS notifications.

## Credits

Map data © OpenStreetMap contributors. This is an independent student project; mentioning the training organization does not imply its endorsement.
