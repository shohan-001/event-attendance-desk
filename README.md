<p align="center">
  <img src="docs/deskpass-logo.jpg" alt="DeskPass logo" width="84" style="border-radius: 18px;" />
</p>

# DeskPass

**Live app:** [events.isharaka.tech](https://events.isharaka.tech)

A multi-tenant, multi-volunteer event check-in PWA for student clubs and campus organizers. Any club can create a free isolated workspace, import any Google Forms registration sheet (`.csv`, `.xlsx`, or Google Sheets link), scan student IDs, and check attendees in simultaneously across multiple phones with real-time sync and offline queueing.

Built with **Vite + React + TypeScript** (plain CSS with `Ink` Dark & Light tokens, no UI kit), **AWS Amplify Gen 2** (**Cognito**, **AppSync**, **DynamoDB**, **Lambda**, **Amplify Hosting** in `ap-south-1`), **Resend** (`noreply@mail.isharaka.tech`), and **Cloudflare DNS + Turnstile**.

---

## Problem Statement

Student club events usually collect registrations through Google Forms and check attendees in at the entrance using a shared spreadsheet or printed list. That breaks down quickly at the desk:
- Multiple volunteers editing one spreadsheet on phones leads to accidental overwrites, duplicate check-ins, and lag.
- Sharing the full registration sheet exposes every student's phone number and email address to every volunteer.
- Real-world club sheets have messy headers, missing student numbers, duplicate submissions, stray total rows, and walk-in attendees—and venue Wi-Fi often drops mid-event.

**DeskPass** replaces the shared sheet with a focused, mobile-first check-in desk that enforces per-organization tenant isolation, personal-data separation, atomic concurrency checks, and offline resilience on the backend.

---

## Architecture

```mermaid
flowchart TD
    PUB["New Club Organizer"] -->|"Sign up + Turnstile"| PRE["Lambda: PreSignUp\n(Cloudflare Turnstile)"]
    PRE --> COG["Amazon Cognito User Pool\n(Verified Email OTP + Org Groups)"]
    COG -->|"Confirmed Signup"| POST["Lambda: PostConfirmation\n(Create org_id_admin / volunteer\n+ Resend Welcome Email)"]

    V["Volunteer Phone (PWA)"] -->|Cognito JWT| API["AWS AppSync GraphQL API"]
    A["Club Admin Browser (PWA)"] -->|Cognito JWT| API
    SA["Site Owner (SuperAdmin)"] -->|Cognito JWT| API
    V -.->|Static PWA Shell| HOST["Amplify Hosting (ap-south-1)\nevents.isharaka.tech"]

    API -->|Verify JWT & Dynamic Org Groups| COG
    API -->|"checkIn / undo / walkIn / checkpoints\n(ID Token claims + #orgId condition)"| RES["AppSync JS Resolvers\n(APPSYNC_JS Conditional Writes)"]
    API -->|"Org-scoped Volunteer Ops"| FN["Lambda: manage-volunteers\n(Least-Privilege IAM)"]
    API -->|"SuperAdmin Broadcast"| BC["Lambda: broadcast-email\n(Resend API)"]
    BC --> RESEND["Resend\nnoreply@mail.isharaka.tech"]
    POST --> RESEND

    RES -->|Atomic PutItem / UpdateItem| DDB["DynamoDB Tables\nOrganization · Event · Attendee\nAttendeeContact · CheckpointMark"]
```

---

## Screenshots

| Desktop Sign-in & Sign-up (Split Editorial + Emerald Aurora) | Desktop Check-in Desk (Dark — Checkpoints + Live Rail) |
| :---: | :---: |
| ![Desktop Sign-in](docs/signin-desktop.png) | ![Desktop Check-in Dark](docs/checkin-desktop-dark.png) |

| Desktop Check-in Desk (Light) | Mobile Sign-in (360px) |
| :---: | :---: |
| ![Desktop Check-in Light](docs/checkin-desktop.png) | ![Mobile Sign-in](docs/signin-mobile.png) |

| Mobile Check-in (360px) | Summary & Breakdown | Admin Import Stepper |
| :---: | :---: | :---: |
| ![Mobile Check-in](docs/checkin-mobile.png) | ![Summary](docs/summary-mobile.png) | ![Admin Import](docs/admin-import.png) |

---

## Features

### Multi-Tenant Workspaces & Backend Access Control
- **Free Self-Signup & Isolated Organizations**: Any club organizer can sign up (`Create workspace`) with mandatory 6-digit email verification, optional Cloudflare Turnstile bot protection (`PreSignUp`), automatic per-org Cognito group provisioning (`org_<id>_admin`, `org_<id>_volunteer`), and a branded **DeskPass Welcome Email** via Resend (`noreply@mail.isharaka.tech`).
- **Strict Per-Org Isolation**: Every `Event`, `Attendee`, `AttendeeContact`, and `CheckpointMark` is scoped by dynamic group auth (`allow.groupDefinedIn('adminGroup')` / `allow.groupDefinedIn('volunteerGroup')`) plus `#orgId` conditions inside all AppSync JS resolvers and subscription filters.
- **Unforgeable Volunteer Attribution**: `checkInAttendee`, `addWalkIn`, and `markCheckpoint` never accept a volunteer name from the client—they require the signed Cognito **ID token** and derive attribution strictly from verified JWT claims.
- **Owner `SuperAdmin` Platform Monitor**: View all organizations, active/suspended counts, total events, edit per-org free-tier quotas (default: `3` active events, `500` attendees/event, `10` accounts/org), suspend/restore abusive orgs, and send styled **Broadcast Emails** to active organizers (with `Send test to myself`).

### Multi-Volunteer Live Check-In
- **Live Sync & Atomic Conditional Writes**: AppSync subscriptions (`onAttendeeActivity`, `onCheckpointActivity`, and model CRUD) keep every volunteer's phone in sync. Concurrent check-ins keep the first timestamp/volunteer and return `"Already checked in by <name>"` to the second.
- **QR & Barcode Student ID Scanning**: Lazy-loaded camera scanner (`@zxing/browser`) supporting QR codes and 1D student ID barcodes (`CODE_128`, `CODE_39`, `EAN_13`, `CODABAR`, `ITF`) on iPhone Safari, Android Chrome, and desktop, with smart ID extraction, duplicate-scan cooldown, optional **Auto check-in on match**, and one-tap **Add as walk-in**.
- **Offline Check-In Queue (IndexedDB)**: When venue Wi-Fi drops, check-ins, undos, and walk-ins queue locally in IndexedDB with an honest amber `"Queued offline"` state (never showing green until server confirmation), cancel opposite offline taps cleanly, and replay FIFO through conditional writes on reconnect.
- **Multi-Session Checkpoints**: Admins configure extra checkpoints (`Lunch`, `Refreshments`, `T-Shirt`, `Workshop A`, `Certificate`) under **Admin → Settings**; volunteers switch between `Registration` and any checkpoint right in the Check-in desk.
- **Configurable Walk-In Form (Write-Only Contact Privacy)**: Admins toggle which optional fields appear on **Add walk-in** (`Student number`, `Food preference`, `Gender`, `Email`, `Phone`). Volunteers can capture walk-in email/phone via a write-only `saveWalkInContact` resolver without ever gaining read or overwrite access to `AttendeeContact`.

### Events, Summary, Admin & Design System
- **Events & Archiving**: Cards sorted with `Today` first and `present / total` progress; volunteers with one active event auto-enter Check-in; admins can archive/restore past events without losing data.
- **Summary & Tap-to-Filter**: Headline KPI strip (`Present`, `Not arrived`, `Registered`, `Walk-ins`), RSVP, Food preference, and Gender breakdowns—tap any number to filter Check-in.
- **Admin 4-Step Import, Inline Editing & Safe Export**: `Upload` (`.csv`, `.xlsx` tab picker, or Google Sheets link) → `Match` → `Review` (duplicate resolution) → `Confirm` (preserves existing check-ins); inline attendee + contact editing under **Admin → Attendees**; CSV/XLSX export neutralizing `= + - @` formula injection.
- **Volunteer Management & One-Time QR Invite**: Org-scoped account creation, disable/enable (admins cannot disable themselves), password reset, and one-time `#invite=...` setup QR/link (hash fragment never sent to servers, stripped on load, invalidated on first login).
- **Matched `Ink` Dark & Light Design System**: `IBM Plex Sans` (`400–600`) + `JetBrains Mono` (`tabular-nums`), persisted Sun/Moon theme toggle, desktop 2-column Live Overview + Meal Counts rail, Split Editorial + Emerald Aurora auth screen, and GPU-safe `prefers-reduced-motion`-aware transitions.

---

## Project Structure

```text
amplify/
  auth/resource.ts                  # Cognito User Pool, triggers, dynamic org groups, IAM
  data/resource.ts                  # Multi-tenant schema (Organization, Event, Attendee, Contact, CheckpointMark)
  data/resolvers/                   # APPSYNC_JS conditional resolvers & tenant-scoped subscription filters
  functions/
    manage-volunteers/              # Org-scoped Cognito account management Lambda
    pre-signup/                     # Cloudflare Turnstile verification trigger
    post-confirmation/              # Org group provisioning + Resend Welcome email trigger
    broadcast-email/                # SuperAdmin-only Resend broadcast Lambda
    shared/                         # Resend HTTP client & DeskPass HTML email templates
  backend.ts                        # CDK overrides, least-privilege table grants, env wiring
src/
  components/                       # SignIn (Split Aurora), EventList, CheckIn, ScanDialog, Summary, Admin, SuperAdmin
  hooks/                            # useEventAttendees, useEventCheckpoints, useOfflineQueue, useTheme, useAnimatedNumber
  lib/                              # Amplify client + ID token helper, scanner, offlineQueue, normalize, spreadsheet
  styles/app.css                    # Plain CSS Ink Dark/Light design system (mobile-first 360px)
docs/                               # DeskPass logo and README screenshots
```

---

## Local Development & Deployment

```powershell
npm install
npm run typecheck      # Frontend & schema TypeScript check
npm test               # Unit tests (resolvers, scanner, offlineQueue, spreadsheet, emailTemplates)
npm run build          # Production Vite build
```

- **Local Sandbox (`ap-south-1`)**: `$env:AWS_REGION = "ap-south-1"; npx ampx sandbox`, then `npm run dev` in a second terminal.
- **Amplify Hosting (`ap-south-1`)**: Connect the GitHub repo (`main` branch) in AWS Amplify Console — [amplify.yml](./amplify.yml) deploys both backend and frontend automatically.
  - **Environment Variables** (in Amplify Hosting):
    - `RESEND_API_KEY` — Resend API key for Welcome & Broadcast emails
    - `RESEND_FROM_EMAIL` — e.g. `DeskPass <noreply@mail.isharaka.tech>`
    - `APP_URL` — `https://events.isharaka.tech`
    - `TURNSTILE_SECRET_KEY` & `VITE_TURNSTILE_SITE_KEY` *(optional)* — Cloudflare Turnstile bot protection on public sign-up

---

## Roadmap

- [x] **Dark & Light Themes + Desktop Live Rail** — Matched `Ink` Dark/Light themes with persisted toggle, live overview KPIs, and meal count bars.
- [x] **Custom Domain** — Connected `events.isharaka.tech` via Cloudflare DNS and AWS Amplify Hosting.
- [x] **QR / Barcode Student ID Scanning** — Camera scanner right in Check-in (`@zxing/browser`).
- [x] **Offline Check-In Queue** — IndexedDB queue with FIFO conditional-write replay on reconnect.
- [x] **Inline Attendee Editing & Event Archiving** — Edit individual records/contacts in-app and archive past events.
- [x] **Multi-Session Checkpoints** — Track registration, meals, and workshop sessions on one attendee list.
- [x] **Multi-Tenant Public Free Sign-Up, Resend Emails & SuperAdmin Broadcast** — Isolated club workspaces, free-tier quotas, Welcome & Broadcast emails, and Platform Monitor.
- [x] **Configurable Walk-In Form Fields** — Per-event walk-in field toggles with write-only volunteer contact capture.

---

## What I Learned

- **Backend authorization & token claims**: `[TODO: Write what you learned about Cognito Access vs. ID tokens, dynamic multi-tenant org groups, and preventing forged client inputs.]`
- **Concurrency with DynamoDB conditional writes**: `[TODO: Write what you learned about atomic UpdateItem/PutItem conditions vs. read-then-write race conditions and APPSYNC_JS runtime rules.]`
- **Designing for real phones at an event desk**: `[TODO: Write what you learned from testing at 360px and on iPhone Safari (dvh modals, tap targets, QR onboarding, mobile typography).]`
- **Handling messy real-world spreadsheets**: `[TODO: Write what you learned about Google Forms exports, duplicate resolution, and CSV formula neutralisation.]`

---

## License

MIT — see [LICENSE](./LICENSE).
