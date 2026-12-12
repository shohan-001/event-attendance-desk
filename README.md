# Event Attendance Desk

A multi-volunteer web application (PWA) for university and student club events. Organizers import any event's Google Forms registration sheet (`.csv`, `.xlsx`, or Google Sheets link), and multiple volunteers check students in simultaneously on their phones with live real-time updates.

Built with **Vite + React + TypeScript** (plain CSS with CSS variables, no UI kit) and **AWS Amplify Gen 2** (**Cognito**, **AppSync**, **DynamoDB**, **Lambda**, and **Amplify Hosting** in `ap-south-1`).

---

## Features

### Authentication & Role-Based Access Control (Backend-Enforced)
- **Sign-in required everywhere**: All screens and AppSync API calls require Cognito User Pool authentication (`userPool` only — no guest access or public API keys).
- **Admin-only account creation**: Self sign-up is disabled via CDK override (`AllowAdminCreateUserOnly: true`).
- **Two Cognito groups**:
  - **`Admin`**: Create/delete events, import/export sheets, view personal contact details, manage volunteer accounts, check students in.
  - **`Volunteer`**: View events, check students in, undo check-ins, add walk-ins, view summary counts. Cannot edit imported fields, cannot read email/phone/raw sheet rows, and cannot call volunteer-management APIs.
- **Smooth first-login & password recovery**:
  - Custom sign-in with Show/Hide password, plain actionable error messages, and `"Forgot password?"` reset flow.
  - First-login `"Set your own password"` flow with live password rule validation shown before typing.

### Multi-Volunteer Live Check-In
- **Real-time sync**: AppSync GraphQL subscriptions (`onAttendeeActivity` + model CRUD subscriptions) keep all volunteers' phones updated live.
- **Race-condition-free conditional writes**: `checkInAttendee` uses an atomic DynamoDB `UpdateItem` conditional expression (`attribute_exists(eventId)` and `present != true`). If two volunteers tap **Check in** simultaneously:
  - The first write wins and keeps the first timestamp and volunteer name.
  - The second volunteer receives `"Already checked in by <name>"` without overwriting the record.
  - Nonexistent student numbers are rejected instead of creating ghost records.
- **Server-confirmed state**: Rows only turn green once the server confirms the write.
- **Fast desk workflow**:
  - Sticky progress bar (`53 of 63 present`), search input (`Name or student no.`), and segmented filter (`All` / `Not arrived` / `Present`).
  - Toast notification with quick **Undo** after check-in.
  - Confirmation dialog before undoing another volunteer's check-in.
  - Empty search results offer **Add `"<query>"` as walk-in** pre-filled with the typed name or student number.
  - Attendance imported from a sheet displays **Marked in sheet** instead of an artificial timestamp.
- **Offline & reconnect handling**: Monitors browser network state and Amplify connection state, shows a clear offline/reconnecting banner, and automatically refetches attendee data upon reconnecting.

### Events & Live Summary
- **Events list**: Event cards show name, date (`Today` indicator), and `present / total` progress. Today's event appears first. Volunteers with a single active event go straight into Check-in.
- **Summary**: Headline stat strip (`Present`, `Not arrived`, `Registered`, `Walk-ins`), RSVP breakdown (`Yes`, `No`, `No reply`, `Other`), plus **Food preference** and **Gender** breakdowns (registered vs. present). Tapping any count jumps directly to Check-in filtered to that subset.

### Admin Tools (Import, Export, Volunteers, Danger Zone)
- **4-Step Import Stepper** (`Upload` -> `Match` -> `Review` -> `Confirm`):
  - Upload `.csv` (PapaParse), `.xlsx` (SheetJS `0.20.3` from `cdn.sheetjs.com` with multi-tab picker), or paste a Google Sheets link (with public-sharing privacy warning and upload fallback).
  - Auto-detects columns (trim, case-insensitive, including vague attendance headers like `"Column 2"` with `"yes"` values) with editable confirmation before import.
  - Normalizes student numbers (trimmed, uppercased), generates deterministic IDs (`GEN-...`) for rows without a student number, normalizes RSVP values while keeping original values, buckets unexpected values under `"Other"`, ignores stray total rows, and surfaces possible duplicates for manual resolution (`Keep first`, `Keep last`, `Merge`, or `Keep all`).
  - Re-importing updates registration fields while preserving existing check-ins.
- **Safe Export**: Exports `.csv` or `.xlsx` containing all original spreadsheet columns plus `Attendance`, `Check-in Time`, `Checked In By`, and `Walk-in`. Neutralises formula-injection cells starting with `=`, `+`, `-`, or `@`.
- **In-App Volunteer Management**:
  - Admin-only Lambda (`amplify/functions/manage-volunteers/`) with least-privilege IAM scoped strictly to the Cognito User Pool ARN.
  - Create volunteer/admin accounts (`email_verified = true` so Forgot Password works), disable/enable accounts (with backend + UI guard preventing admins from disabling their own account), and reset passwords (issues a new temporary password for pending first-login users, or sends a reset code for confirmed users).
- **One-Time QR Invite & Onboarding**:
  - **One-time setup QR & link**: Uses a URL `#invite=...` hash fragment (never sent to servers and stripped immediately on load) to pre-fill email and readable temporary password, plus a **Copy message** button for WhatsApp/SMS. Stops working as soon as the volunteer sets their own password.
  - **General Invite QR**: Shares the app URL only (no credentials).
  - **First-visit 3-step guide** (`Search`, `Check in`, `Undo`) and **Install on your phone** instructions for Android (Chrome) and iPhone (Safari), reopenable anytime from the account menu.
- **Danger Zone**: Permanently delete all attendees or the entire event, always removing matching admin-only `AttendeeContact` records.

---

## Data Model & Security

| Table | Primary Key | Access | Notes |
| :--- | :--- | :--- | :--- |
| **`Event`** | `id` | Admin: CRUD · Volunteer: Read | Stores event name, date, and original header order for export. |
| **`Attendee`** | `['eventId', 'studentNumber']` | Admin: CRUD · Volunteer: Read only | Composite key enforces one attendee per student number per event. Contains no email, phone, or raw sheet row. |
| **`AttendeeContact`** | `['eventId', 'studentNumber']` | Admin only | Isolated table for `email`, `phone`, and `originalRow`. Volunteers have zero access. |

Volunteer writes are restricted exclusively to three AppSync JS custom mutations:
- `checkInAttendee(eventId, studentNumber, volunteerName?)`
- `undoCheckIn(eventId, studentNumber)`
- `addWalkIn(eventId, name, studentNumber?, foodPreference?, gender?, volunteerName?)`

---

## Project Structure

```text
amplify/
  auth/resource.ts                       # Cognito User Pool, groups, least-privilege Lambda access
  data/resource.ts                       # AppSync schema, composite keys, auth rules, custom ops
  data/resolvers/
    checkInAttendee.js                   # Conditional UpdateItem (attribute_exists + present != true)
    undoCheckIn.js                       # Conditional UpdateItem (attribute_exists + present = true)
    addWalkIn.js                         # Conditional PutItem with model metadata
    onAttendeeActivity.js                # Server-side eventId subscription filter
  functions/manage-volunteers/           # Admin-only Cognito user management Lambda
  backend.ts                             # CDK override: AllowAdminCreateUserOnly
src/
  components/
    SignInScreen.tsx                     # Sign-in, first-login password setup, forgot password, #invite pre-fill
    EventListScreen.tsx                  # Event cards, today-first sorting, single-event auto-enter
    CheckInScreen.tsx                    # Sticky search/filters, check-in, undo confirm, walk-in, toast
    SummaryScreen.tsx                    # Headline stats, RSVP, food & gender drill-down tables
    AdminScreen.tsx                      # Lazy-loaded Import stepper, Export, Volunteers, Danger zone
    InviteDialog.tsx                     # SVG QR code & link sharing (general + one-time setup)
    HelpDialog.tsx                       # 3-step quick start + Android/iPhone install instructions
    ConfirmDialog.tsx                    # Accessible confirmation modal
    Toast.tsx                            # Bottom toast with Undo action
  hooks/useEventAttendees.ts             # Pagination, live subscriptions, offline/reconnect refetch
  lib/
    amplify.ts                           # Amplify client & Cognito session profile loader
    normalize.ts                         # Pure student ID, RSVP, food, gender & export cell helpers
    spreadsheet.ts                       # CSV/XLSX/Sheets parsing, column auto-detection, dedup, export
    spreadsheet.test.ts                  # Vitest unit tests
  styles/app.css                         # Plain CSS design system (tokens, 360px mobile-first)
sample/sample-registrations.csv          # Synthetic sample CSV for testing (no real personal data)
scripts/verify-sandbox.ts                # End-to-end concurrency & authorization test script
amplify.yml                              # Amplify Gen 2 CI/CD build spec
```

---

## Local Development & Testing

### Prerequisites
- Node.js 20+
- AWS account configured for `ap-south-1` (Mumbai) if running a local Amplify sandbox

### Commands
```powershell
npm install
npm run typecheck      # TypeScript check (frontend + schema)
npm test               # Run spreadsheet & normalization unit tests (Vitest)
npm run build          # Production Vite build
```

### Running a Local Amplify Sandbox (`ap-south-1`)
```powershell
$env:AWS_REGION = "ap-south-1"
npx ampx sandbox
```
In a second terminal, start the frontend:
```powershell
npm run dev
```

### Automated Concurrency & Authorization Verification
With a sandbox running and 1 Admin + 2 Volunteer accounts created:
```powershell
$env:VERIFY_ADMIN_EMAIL = "<admin-email>"
$env:VERIFY_ADMIN_PASSWORD = "<admin-password>"
$env:VERIFY_VOL1_EMAIL = "<vol1-email>"
$env:VERIFY_VOL1_PASSWORD = "<vol1-password>"
$env:VERIFY_VOL2_EMAIL = "<vol2-email>"
$env:VERIFY_VOL2_PASSWORD = "<vol2-password>"
npx tsx scripts/verify-sandbox.ts
```

---

## Deployment (AWS Amplify Hosting — `ap-south-1`)
1. Open **AWS Console -> Asia Pacific (Mumbai) `ap-south-1` -> AWS Amplify -> Create new app**.
2. Connect this GitHub repository and select branch `main`.
3. Amplify uses [amplify.yml](./amplify.yml) to deploy the Gen 2 backend (`npx ampx pipeline-deploy`) and build the Vite frontend (`npm run build`).
4. After the first deploy, create your initial Admin user in **Amplify -> Authentication -> Users** and add them to the **`Admin`** group. All subsequent volunteers can be created directly inside the app under **Admin -> Volunteers**.

---

## Roadmap

### Near-Term
- [ ] **QR / Barcode Student ID Scanning**: Use the phone camera on the Check-in screen to scan student ID barcodes or registration confirmation QR codes directly into the search/check-in flow.
- [ ] **Inline Attendee Editing (Admin)**: Allow admins to edit an individual attendee's name, food preference, or RSVP directly inside the app without re-importing the sheet.
- [ ] **Event Archiving**: Archive past events so the Events list stays focused on upcoming and active events while keeping historical exports accessible.

### Mid-Term
- [ ] **Offline Check-In Queue**: Queue check-ins locally in IndexedDB when a venue loses cellular signal, then replay them via conditional writes on reconnect with conflict reporting.
- [ ] **Multi-Session / Meal-Pass Tracking**: Support multiple check-in checkpoints per event (e.g., Morning Registration, Lunch Token, Afternoon Workshop) on the same attendee list.
- [ ] **Custom Email Delivery (Amazon SES)**: Configure a verified SES sender for Cognito password reset emails to remove Cognito's default sandbox email limits.

### Long-Term
- [ ] **Volunteer Activity & Audit Log**: Dedicated admin view showing check-in throughput over time and undo history per volunteer.
- [ ] **Custom Domain & Branded PWA**: Attach a club custom domain in Amplify Hosting with custom club icon and manifest branding.
- [ ] **Automated E2E CI Pipeline**: Run `verify-sandbox.ts` and Playwright mobile viewport checks automatically on pull requests before merging to `main`.
