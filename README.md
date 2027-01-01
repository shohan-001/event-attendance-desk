# Event Attendance Desk

A multi-volunteer web application (PWA) for student club events. Organizers import any event's Google Forms registration sheet (`.csv`, `.xlsx`, or Google Sheets link), and multiple volunteers check students in simultaneously on their phones with live updates.

Built with **Vite + React + TypeScript** (plain CSS with CSS variables, no UI kit) and **AWS Amplify Gen 2** (**Cognito**, **AppSync**, **DynamoDB**, **Lambda**, and **Amplify Hosting** in `ap-south-1`).

---

## Problem Statement

Student club events usually collect registrations through Google Forms and check attendees in at the entrance using a shared spreadsheet or printed list. That breaks down quickly at the desk:
- Multiple volunteers editing one spreadsheet on phones leads to accidental overwrites, duplicate check-ins, and lag.
- Sharing the full registration sheet exposes every student's phone number and email address to every volunteer.
- Real-world club sheets have messy headers, missing student numbers, duplicate submissions, stray total rows, and walk-in attendees.

**Event Attendance Desk** replaces the shared sheet with a focused, mobile-first check-in tool that enforces role boundaries, personal-data isolation, and atomic concurrency checks on the backend.

---

## Architecture

```mermaid
flowchart TD
    V["Volunteer Phone (PWA)"] -->|Cognito User Pool JWT| API["AWS AppSync GraphQL API"]
    A["Admin Browser (PWA)"] -->|Cognito User Pool JWT| API
    V -.->|Static App Shell| HOST["Amplify Hosting (ap-south-1)"]
    A -.->|Static App Shell| HOST

    API -->|Verify JWT & Groups| COG["Amazon Cognito User Pool\n(Admin / Volunteer groups,\nself sign-up disabled)"]

    API -->|"checkInAttendee / addWalkIn\n(Cognito ID Token claims)"| RES["AppSync JS Resolvers\n(Conditional DynamoDB Writes)"]
    API -->|"undoCheckIn & Live Subscriptions"| RES
    API -->|"Admin-only Volunteer Ops"| FN["Lambda: manage-volunteers\n(Least-Privilege IAM)"]

    RES -->|Atomic UpdateItem / PutItem| ATT["DynamoDB: Attendee\nPK: eventId, SK: studentNumber"]
    API -->|Admin CRUD / Volunteer Read| EV["DynamoDB: Event"]
    API -->|Admin-only CRUD| CON["DynamoDB: AttendeeContact\n(email, phone, originalRow)"]
    FN -->|Scoped to User Pool ARN| COG
```

---

## Features

### Authentication & Backend Access Control
- **Sign-in required everywhere**: Every screen and API call requires Cognito User Pool auth (`userPool` only — no guest access or public API keys). Self sign-up is disabled (`AllowAdminCreateUserOnly: true`).
- **Strict role separation**:
  - **`Admin`**: Create/delete events, import/export sheets, read/delete `AttendeeContact` (email, phone, raw rows), manage volunteer accounts, check students in.
  - **`Volunteer`**: Read events and attendees, check in, undo check-in, add walk-ins, view summary counts. Cannot modify imported fields, read contact info, or call volunteer-management APIs.
- **Unforgeable volunteer attribution**: `checkInAttendee` and `addWalkIn` do **not** accept a volunteer name from the client. The frontend sends the signed Cognito **ID token** for those two mutations, and the AppSync JS resolvers derive `checkedInBy` strictly from verified JWT claims (`claims.name` -> `claims.email` -> `identity.username`).
- **First-login & recovery**: Show/Hide password, plain actionable error messages, `"Forgot password?"` reset flow, and first-login `"Set your own password"` screen with live password rules.

### Multi-Volunteer Live Check-In
- **Live sync**: AppSync subscriptions (`onAttendeeActivity` + model CRUD) keep every volunteer's screen updated in real time, surfaced by the `Live synced` status dot in the header.
- **Atomic conditional writes**: `checkInAttendee` requires `attribute_exists(eventId)` and `present != true`. Concurrent check-ins keep the first timestamp/volunteer and return `"Already checked in by <name>"` to the second; nonexistent student numbers are rejected without creating ghost records.
- **Desk ergonomics**: Sticky progress bar (`53 / 63 · 84% present`), search (`Name or student no.`), segmented filter (`All` / `Not arrived` / `Present`), neutral initials avatars with quiet `6px` diet dots, server-confirmed green state, Undo toast, confirmation dialog before undoing another volunteer's check-in, pre-filled **Add as walk-in** on empty search, `"Marked in sheet"` for pre-marked rows, and offline/reconnecting banner with automatic refetch.
- **QR & Barcode Student ID Scanning**: Lazy-loaded camera scanner (`@zxing/browser`) supporting QR codes and 1D student ID barcodes (`CODE_128`, `CODE_39`, `EAN_13`, `CODABAR`, `ITF`) on phones and laptops, with smart ID extraction (raw IDs, slash-stripped barcodes, URLs, JSON), duplicate-scan cooldown, optional **Auto check-in on match**, and one-tap **Add as walk-in** for unrecognized IDs.
- **Offline Check-In Queue (IndexedDB)**: When venue signal drops, check-ins, undos, and walk-ins queue locally in IndexedDB with an honest amber `"Queued offline"` status (never showing green until the server confirms). Opposite offline actions cancel each other cleanly, and reconnecting automatically replays the queue in FIFO order through the same conditional DynamoDB writes.
- **Multi-Session Checkpoints**: Admins can add custom checkpoints (such as `Lunch`, `T-Shirt`, or `Workshop A`) under **Admin -> Checkpoints**. Volunteers switch between `Registration` and any checkpoint right in the Check-in desk—with atomic conditional writes (`markCheckpoint` / `unmarkCheckpoint`), verified ID-token attribution, and live real-time sync.
- **Desktop Live Overview & Meal Counts**: On desktop (`>= 1024px`), a sticky right rail shows live `Present` / `Not arrived` KPI tiles (with smooth number tweening), registered vs. walk-in totals, and live `Meal counts` progress bars alongside the attendee list.

### Design System & Theming
- **Matched Dark & Light themes**: Neutral `Ink` Dark and Light ramps toggled from the Sun/Moon button in the header, persisted to `localStorage` with `prefers-color-scheme` default and flash-free boot.
- **Typography & GPU-safe motion**: `IBM Plex Sans` (`400–600`) paired with `JetBrains Mono` (`tabular-nums`) for IDs, timestamps, and counts; `transform: scaleX(...)` progress bars and `prefers-reduced-motion` support across all transitions.

### Events, Summary & Admin
- **Events & Archiving**: Cards with name, date (`Today` first), and `present / total` progress; volunteers with one active event auto-enter Check-in. Admins can archive past events out of the active list (and restore them anytime) without losing records.
- **Inline Attendee Editing (Admin)**: Search and edit any attendee's name, RSVP, food preference, gender, and admin-only email/phone directly under **Admin -> Attendees** without re-importing, or delete an individual attendee together with their contact record.
- **Summary**: Headline stat strip (`Present`, `Not arrived`, `Registered`, `Walk-ins`), RSVP, Food preference, and Gender breakdowns with tap-to-filter.
- **Admin 4-step Import**: `Upload` (`.csv`, `.xlsx` with tab picker, or Google Sheets link with privacy warning) -> `Match` (auto-detected columns including vague attendance headers) -> `Review` (duplicate resolution, skipped total rows, generated IDs) -> `Confirm` (re-import preserves existing check-ins).
- **Safe Export**: `.csv` / `.xlsx` with original columns plus attendance metadata, neutralising formula cells starting with `=`, `+`, `-`, `@`.
- **Volunteer Management & QR Invite**: Create (`email_verified = true`), disable/enable (admins cannot disable themselves), and reset passwords in-app; share a general app QR or a one-time `#invite=...` setup QR/link (hash fragment never sent to servers, stripped on load, invalidated on first sign-in); 3-step quick-start guide and Android/iPhone PWA install steps.

---

## Screenshots

| Desktop Check-in (Dark) | Desktop Check-in (Light) |
| :---: | :---: |
| ![Desktop Check-in Dark](docs/checkin-desktop-dark.png) | ![Desktop Check-in Light](docs/checkin-desktop.png) |

| Mobile Sign-in (360px) | Mobile Check-in (360px) | Summary & Breakdown | Admin Import Stepper |
| :---: | :---: | :---: | :---: |
| ![Mobile Sign-in](docs/signin-mobile.png) | ![Mobile Check-in](docs/checkin-mobile.png) | ![Summary](docs/summary-mobile.png) | ![Admin Import](docs/admin-import.png) |

---

## Project Structure

```text
amplify/
  auth/resource.ts                  # Cognito User Pool, groups, least-privilege Lambda access
  data/resource.ts                  # AppSync schema, composite keys, auth rules
  data/resolvers/                   # Conditional DynamoDB JS resolvers & subscription filter
  functions/manage-volunteers/      # Admin-only Cognito management Lambda
  backend.ts                        # CDK override (AllowAdminCreateUserOnly)
src/
  components/                       # SignIn, EventList, CheckIn, Summary, Admin, Dialogs, Toast
  hooks/                            # useEventAttendees (live sync), useTheme, useAnimatedNumber
  lib/                              # Amplify client + ID token helper, normalization, CSV/XLSX
  styles/app.css                    # Plain CSS Ink Dark/Light design system (mobile-first 360px)
sample/sample-registrations.csv     # Synthetic CSV fixture for testing
scripts/verify-sandbox.ts           # Concurrency, auth & forged-name verification script
docs/                               # Screenshots for README
```

---

## Local Development & Deployment

```powershell
npm install
npm run typecheck      # Frontend & schema TypeScript check
npm test               # Unit tests (spreadsheet normalization & resolver identity proof)
npm run build          # Production Vite build
```

- **Local Sandbox (`ap-south-1`)**: `$env:AWS_REGION = "ap-south-1"; npx ampx sandbox`, then `npm run dev` in a second terminal.
- **End-to-End Backend Verification**: Set `VERIFY_ADMIN_*`, `VERIFY_VOL1_*`, `VERIFY_VOL2_*` env vars and run `npx tsx scripts/verify-sandbox.ts`.
- **Amplify Hosting (`ap-south-1`)**: Connect the GitHub repo (`main` branch) in AWS Amplify Console — [amplify.yml](./amplify.yml) deploys both backend and frontend automatically. Create the first Admin user in Cognito, then manage all volunteers inside **Admin -> Volunteers**.

---

## Roadmap

- [x] **Dark & Light Themes + Desktop Live Rail** — Matched `Ink` Dark/Light themes with persisted header toggle, live overview KPIs, and meal count bars.
- [x] **Custom Domain** — Connected `events.isharaka.tech` via Cloudflare DNS and AWS Amplify Hosting.
- [x] **QR / Barcode Student ID Scanning** — Scan student IDs with the phone camera directly into check-in.
- [x] **Offline Check-In Queue** — Queue check-ins in IndexedDB when venue signal drops and replay via conditional writes on reconnect.
- [x] **Multi-Session Checkpoints** — Track registration, meals, and workshop sessions on one attendee list.
- [x] **Inline Attendee Editing & Event Archiving** — Edit individual records without re-importing and archive past events.
- [ ] **Amazon SES Email Delivery** — Move off Cognito's default email sender to verified SES delivery for password resets and invites.

---

## What I Learned

- **Backend authorization & token claims**: `[TODO: Write what you learned about Cognito Access vs. ID tokens, AppSync group rules, and preventing forged client inputs.]`
- **Concurrency with DynamoDB conditional writes**: `[TODO: Write what you learned about atomic UpdateItem conditions vs. read-then-write race conditions.]`
- **Designing for real phones at an event desk**: `[TODO: Write what you learned from testing at 360px and on iPhone Safari (dvh modals, tap targets, one-time QR onboarding).]`
- **Handling messy real-world spreadsheets**: `[TODO: Write what you learned about Google Forms exports, duplicate resolution, and CSV formula neutralisation.]`

---

## License

MIT — see [LICENSE](./LICENSE).
