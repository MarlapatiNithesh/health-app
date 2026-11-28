# FitSure – screen-by-screen functionality checklist

Source: `stitch_remix_of_remix_of_fitsure_medibot_clinical_companion/` (Stitch export: static HTML + Tailwind CDN, no router/state/build).
The export holds **6 distinct screens**; `untitled_prototype_1..32` are 32 byte-identical copies of the onboarding screen.
The export has **no login/sign-up/biometrics/device screens and no Medibot/More screens** (they are only nav targets).
Auth pages are therefore added (design-consistent) because every other screen needs a session.

Status legend: `[ ]` todo · `[x]` implemented + tested · `[~]` implemented, limitation noted

## S0 Onboarding ("Empower Your Daily Health")
- [~] Get Started → auth page; header buttons (client-side navigation only; no backend needed)
- [x] Auth API: sign up (email, password, terms), log in, verify/resend email, forgot/reset password, Google + Facebook (code and SDK-token flows), refresh rotation with replay detection, logout, logout-all

## S1 Today ("Alerts and daily goals")
- [x] Header (Live badge), care-plan subtitle from conditions
- [x] Needs attention: overdue dose [Take], missing log [Log] (glucose), missing log [Log] (BP, "36 hours")
- [x] Today's essentials: full daily checklist, "N of M done" ring (doses, logs, weigh-in, walk progress)
- [x] Refill card: days left, [Reorder 1-tap] (batch refill request)
- [x] Appointment card (next real appointment) [Send summary → secure link to the doctor]
- [x] Recent activity (steps / water) [View >]
- [x] SOS button; bottom nav (Today, Records, Care, Vitals, Medibot, More); toasts

## S2 Health records
- [x] Header "Patient: Anna M. · Vault Sync Active"; search dialog (records search)
- [x] Ask for any record (MediBot): record lookup answer
- [x] Filter chips: Latest blood report / Current medications / Summary for a doctor
- [x] Validated lab report: 5 results, target, status, previous value, headline, disclaimer
- [x] [Share with Dr. Weber], [Open original PDF]
- [x] Conditions (2 active); History timeline + "All timeline"; [+ Add a report: scan or upload PDF]
- [x] Doctor handoff: recipients, [+ Someone else], include checkboxes, live preview card, [Send secure link]
- [x] SOS modal → emergency alert

## S3 Care plan
- [x] Back, SOS; refill alert + [Refill]
- [x] Today's medication ("1 of 4 taken"): [Mark as taken], [Snooze 15 min], status text
- [x] Appointments + [Add] (booked and "not booked yet / due by" items)
- [x] "If a dose is missed" protocol = reminder escalation policy (repeat every 10 min for an hour; tell caregiver after 30 min) + worker that executes it

## S4 Vitals & telemetry
- [x] "Watch synced today, 09:32"; SOS
- [x] Wellbeing today (Live AI): insight + [Accept] suggested walk → creates today's task
- [x] Logged by you: BP, fasting glucose (+ when) and [Log a reading]
- [x] From your watch: resting HR, SpO2, steps vs goal (%), sleep vs goal (delta)
- [x] Deep dive – 7-day sleep chart (goal line, average, short nights highlighted)
- [x] 14-day vitals report [Share report]

## S5 Emergency / crisis ("What is happening?")
- [x] [Call emergency services 112] (tel:), [Cancel]
- [x] Symptom triage chips → active protocol (steps, warning box)
- [x] Rule-of-15 timer
- [x] [Alert Daniel – send location & vitals] (caregiver notification + audit event)
- [x] [Show my medical ID] card (patient, age, conditions, medications, contacts)

## Cross-cutting
- [~] API client / toast / bottom sheet: frontend work, out of scope (backend only). Every endpoint returns a documented shape for empty states and a uniform error body
- [x] Security: validation, authz isolation, rate limits, no internal error leakage, SQL-injection resistance
- [x] Concurrency: dose take / share open / dose generation under parallel requests
- [x] Performance: EXPLAIN ANALYZE + latency on 1M-row dataset
- [x] E2E multi-screen workflow; final audit

## Database decisions (minimal)
Reused: `timeseries` (manual + watch readings), `clinical_records`, `health_documents`, `care_tasks`, `notifications`, `care_contacts`, `record_shares`.
Added (migration 018): `members.care_settings` (JSONB: goals, daily plan, missed-dose protocol, emergency protocols), `emergency_events` (audit trail), full-text indexes for search.


## Status (backend)
- Screens covered: 6 of 6 in the export (Onboarding, Today, Records, Care, Vitals, Emergency); Medibot and More are not in the export.
- Tests: 221 passing, 0 failing (also passing as a non-superuser database role).
- Performance (2.3M rows, heavy member, in-process): 40 of 42 distinct statements under 10 ms p95, none do a sequential scan; HTTP p50 5-27 ms, p95 7-40 ms. Login ~90 ms by design (scrypt).
- Measure again with: `node scripts/benchmark.mjs` (add BENCH_KEEP=1 to keep the database, BENCH_DB / BENCH_ANNA to reuse it).

## Complete screen map (all 35 distinct screens in the Stitch export)

The export has 68 folders: 35 distinct screens, and 32 byte-identical copies of the landing page
(`untitled_prototype_1..32`). An earlier version of this file covered only the six tab screens; this table
is the full map. Status: `[x]` implemented and tested, `[~]` implemented with a stated limit, `[-]` no backend needed.

| Screen folder | Backend | Status |
|---|---|---|
| landing_page_1, landing_page_2 (+32 copies) | none, static marketing content | [-] |
| dedicated_log_in, refined_clinical_login, dedicated_sign_up, dedicated_signup_optimized | `/auth/signup`, `/auth/login`, `/auth/oauth/*`, `/auth/verify-email` | [x] |
| forgot_password_secure_account_recovery | `/auth/forgot-password`, `/auth/reset-password` | [x] |
| baseline_vitals_dietary_setup | `GET/PUT /v1/me/setup/baseline` | [x] |
| wearables_telemetry_device_sync (step 3) | `GET /v1/me/devices`, `/v1/me/wearables/*`, `GET /v1/me/setup/onboarding` | [x] |
| telemetry_handoff_dashboard_launch_transition | `POST /v1/me/setup/onboarding/complete`, `GET .../handoff` | [x] |
| today_alerts_daily_goals, exact_layout_dashboard | `GET /v1/me/today` (now with meal log, weekly adherence, heart rate) | [x] |
| vitals_telemetry_sync, hydration_activity_pacing | `/v1/me/vitals/*`, `POST /v1/me/nutrition/water` | [x] |
| calorie_counter_macro_intake, food_ocr_nutrition_intake_dashboard | `GET /v1/me/nutrition`, `POST /meals`, `PATCH/DELETE /meals/:id` | [x] |
| active_food_ocr_scanner | `POST /v1/me/nutrition/scan/label`, `/scan/food`, `/scan/photo`, `.../scan/barcode` | [x] captures printed labels, barcodes, AND plate food photos via Gemini Multimodal Vision + culinary heuristics; logs directly into the existing `meal_logs` table |
| exact_layout_statistics_metabolism | `GET /v1/me/nutrition/stats` | [x] |
| medications_ocr_regimen_1/2 | `/v1/me/care/*` | [x] |
| add_medicine_ocr_verification | `POST /v1/me/medicine-scan`, then `POST /v1/me/care/medications` | [~] duplicate, allergy and expiry checks only; no drug-interaction database, no pharmacy sync |
| clinical_alarms_meal_schedule_config_harmonized | `GET/PUT /v1/me/alarms` | [x] |
| closeone_guardian_emergency_setup | `/v1/me/guardians/*` | [~] a background sweep every 5 minutes emails guardians (6-hour cool-down per trigger, `GET /guardians/alerts` lists them); missed doses use the dose-escalation worker; there is no SMS or call provider |
| emergency_crisis_live_sos_dispatch_1/2 | `/v1/me/emergency/*` | [~] cannot contact emergency services |
| health_records_vault_1/2 | `/v1/me/records/*` | [x] |
| patient_clinical_summary_physician_dossier | `GET /v1/me/dossier`, `/v1/me/history` | [~] findings are rule-based, not an AI model |
| weekly_monthly_health_analytics_dossier | `GET /v1/me/analytics?days=7|14|30|90` | [x] PDF at `GET /v1/me/analytics/export.pdf`; the dossier has `GET /v1/me/dossier/export.pdf`; FHIR export for data portability |
| patient_profile_health_identity | `GET/PATCH /v1/me/identity` | [x] |
| connected_devices_telemetry_diagnostics | `GET /v1/me/devices`, `POST /v1/me/devices/:id/calibrate` | [~] no BLE packet or latency diagnostics: those live on the phone |
| clinical_settings_security_harmonized_1/2 | `GET/PUT /v1/me/app-settings`, `GET /v1/me/export/fhir`, `DELETE /v1/me` | [~] authenticator-app two-factor (`/v1/me/security/2fa/*`, `POST /auth/login/2fa`) and recovery codes are built; passkeys (WebAuthn) are not, and are reported as unavailable |
| logout_session_security_confirmation | `POST /auth/logout`, `/auth/logout-all` | [x] |
| medibot_ai_consultation | `/medibot/*`, `/v1/medibot/*` (legacy chat, tested in `legacy-audit.test.js`) | [~] model output depends on the configured LLM key |

