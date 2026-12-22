# Prowider: Lead Generation & Automatic Distribution

Customers submit a service enquiry and the system assigns it to three providers under fixed
allocation rules. Providers' leads and quotas appear on a live dashboard.

**Live demo**

- Frontend: `https://<your-frontend>.vercel.app`
- Backend health: `https://<your-backend>.vercel.app/api/health`
- API docs (Swagger): `https://<your-backend>.vercel.app/docs`

The testing panel (`/test-tools`) needs the admin key, which is shared privately.

| Page | Purpose |
|---|---|
| `/` | Overview |
| `/request-service` | Public enquiry form |
| `/dashboard` | All 8 providers, auto-refreshing every 2.5 s |
| `/test-tools` | Admin-protected testing panel |

**Stack:** Next.js (App Router, TypeScript, Tailwind CSS), FastAPI, SQLAlchemy, PostgreSQL (Neon).

## Local setup

Requirements: Python 3.11 or 3.12, Node.js 20.9 or newer, and a PostgreSQL database (a free Neon
project works).

### Backend

```bash
cd backend
python -m venv venv
source venv/bin/activate      # Windows: venv\Scripts\activate
pip install -r requirements.txt
```

Create `backend/.env`:

```
DATABASE_URL=postgresql://USER:PASSWORD@HOST/DBNAME?sslmode=require
WEBHOOK_SECRET=<long random value>
TEST_ADMIN_KEY=<another long random value>
CORS_ORIGINS=http://localhost:3000
```

Generate the secrets with `python -c "import secrets; print(secrets.token_hex(32))"`.

```bash
python seed.py                # creates tables and seed data; safe to re-run
uvicorn main:app --reload     # http://127.0.0.1:8000
```

### Frontend

Create `frontend/.env.local`:

```
NEXT_PUBLIC_API_URL=http://127.0.0.1:8000
```

```bash
cd frontend
npm install
npm run dev                   # http://localhost:3000
```

### Tests

```bash
cd backend
python test_distribution.py   # rules, rotation, concurrency, recovery
python test_api.py            # endpoints, webhook security, admin protection
```

Run them only on an empty development database with no server using it. They refuse to run when
leads exist, and clean up afterwards.

## Deployment (Vercel + Neon)

Create **two Vercel projects** from the same repository.

| Project | Root directory | Environment variables |
|---|---|---|
| Backend | `backend` | `DATABASE_URL`, `WEBHOOK_SECRET`, `TEST_ADMIN_KEY`, `CORS_ORIGINS` |
| Frontend | `frontend` | `NEXT_PUBLIC_API_URL` |

1. Deploy the backend. Use Neon's **pooled** connection string. Check `/api/health`.
2. Deploy the frontend with `NEXT_PUBLIC_API_URL` set to the backend URL. This value is fixed at
   build time, so redeploy after changing it.
3. Set the backend's `CORS_ORIGINS` to the frontend's production URL (comma-separate several) and
   redeploy the backend.

`backend/vercel.json` runs the API in Singapore (`sin1`). Change it if your database is elsewhere,
because each allocation makes several database round trips. Tables and seed data are created on
startup. Never put `WEBHOOK_SECRET` or `TEST_ADMIN_KEY` in a `NEXT_PUBLIC_` variable.

## API

JSON throughout. Errors are `{"detail": "..."}`; validation errors (422) return a list in `detail`.

| Method and path | Access | Purpose |
|---|---|---|
| `GET /api/health` | Public | Health check |
| `POST /api/enquiries` | Public | Create and allocate a lead (201; 409 duplicate) |
| `GET /api/dashboard` | Public | `search`, `service_id`, `page`, `page_size` |
| `POST /api/subscribe` | Public | Create a `PENDING` payment (201) |
| `POST /api/webhook/payment-success` | HMAC signature | Payment success or failure |
| `GET /api/admin/overview` | `X-Admin-Key` | Quotas, pending leads, failures, payments, events |
| `POST /api/admin/providers/{id}/toggle-active` | `X-Admin-Key` | Activate or deactivate |
| `POST /api/admin/retry-pending-leads` | `X-Admin-Key` | Retry pending allocations |
| `POST /api/admin/retry-notifications` | `X-Admin-Key` | Retry failed notifications |
| `POST /api/admin/simulate-webhook` | `X-Admin-Key` | `success`, `failed`, `duplicate`, `invalid_signature` |
| `POST /api/admin/reset-demo` | `X-Admin-Key` | Delete leads and payments, restore providers |

### Create an enquiry

```http
POST /api/enquiries
{"customer_name": "Asha Verma", "mobile_number": "9999999999", "city": "Mumbai",
 "service_id": 1, "description": "Need an installation"}
```

```json
{"lead_id": 1, "status": "ALLOCATED", "pending_reason": null,
 "providers": [{"id": 1, "name": "Provider 1", "notification_status": "SENT"},
               {"id": 2, "name": "Provider 2", "notification_status": "SENT"},
               {"id": 3, "name": "Provider 3", "notification_status": "SENT"}]}
```

(The response also repeats the submitted fields and `created_at`.)
`simulate_email_failure` is honoured only when a valid `X-Admin-Key` is sent.

### Dashboard

`GET /api/dashboard?service_id=1&search=asha&page=1&page_size=3` returns `providers[]` (quota
fields, `services`, `total_leads`, `leads[]`, `pagination`), `pending_leads_count` and
`failed_notifications_count`.

### Subscribe and confirm

```http
POST /api/subscribe
{"provider_id": 1}
-> {"payment_id": 1, "provider_id": 1, "amount": 999, "status": "PENDING"}
```

```http
POST /api/webhook/payment-success
X-Webhook-Signature: <hex HMAC-SHA256 of the exact raw body, keyed with WEBHOOK_SECRET>

{"event_id": "evt_123", "payment_id": 1, "event_type": "payment.succeeded"}
```

`event_type` is `payment.succeeded` or `payment.failed`; one endpoint handles both.

## Database design

| Table | Purpose | Key constraints |
|---|---|---|
| `services` | The three services | unique `name` |
| `providers` | Quota, usage, active and subscription state | unique `name`; `CHECK 0 <= used_quota <= monthly_quota` |
| `provider_services` | Which services a provider offers | unique `(provider_id, service_id)` |
| `rotation_state` | Next pool position per service | one row per service |
| `leads` | Enquiries and allocation status | **unique `(mobile_number, service_id)`** |
| `lead_assignments` | Lead-to-provider links | **unique `(lead_id, provider_id)`** |
| `notifications` | Delivery status per assignment | unique `assignment_id` |
| `payments` | Subscription payments | status check |
| `payment_events` | Webhook history | **unique `event_id`** |

Because rotation lives in `rotation_state`, it continues correctly after a restart.

## Lead distribution

| Service | Always receives | Rotation pool | Picked from pool |
|---|---|---|---|
| 1 | Provider 1 | 2, 3, 4 | 2 |
| 2 | Provider 5 | 6, 7, 8 | 2 |
| 3 | Providers 1 and 4 | 2, 3, 5, 6, 7, 8 | 1 |

Rotation is round-robin per service and skips inactive or full providers. If a mandatory provider
is inactive or full, or the pool cannot fill every slot, nothing is assigned: the lead is saved as
`PENDING_ALLOCATION` with a reason, and can be retried from the testing panel.

**Monthly quota.** Usage is the provider's assignments in the current UTC month, counted from their
latest successful payment if that is later. `used_quota` is refreshed from this under row locks.

## Concurrency

Each enquiry is inserted and allocated in **one transaction**:

1. Insert the lead. The unique constraint rejects duplicates, even simultaneous ones.
2. Lock the service's `rotation_state` row (`SELECT ... FOR UPDATE`).
3. Lock the candidate provider rows in ascending ID order, which prevents deadlocks between services.
4. Check eligibility, create exactly three assignments, update quotas and rotation, then commit.

A failure rolls back the whole transaction, so there are no partial allocations.

**Notification recovery.** Email delivery is **simulated**. Notifications are recorded after the
allocation commits, so a failure never loses a lead. Retry updates failed rows, and creates rows
missing after a crash, without adding assignments.

## Webhook security and duplicate prevention

- The signature is HMAC-SHA256 over the raw body, compared in constant time. Missing or wrong
  signatures get 401 before the body is parsed.
- `payment_events.event_id` is unique, so a repeated event is ignored, including after a restart.
- The payment and provider rows are locked while an event is applied.
- A payment that already succeeded cannot reset quota again, even with a new `event_id`.
- A subscription activates only through a signed webhook, never from a frontend message.
- The testing panel signs events on the server, so the secret never reaches the browser.

## Assumptions and limits

- Section 5 of the brief says customers submit "without selecting any Service", but also requires
  a Service Type field. This is read as **"without logging in"**.
- No login system: the brief asks for a common dashboard and describes provider login as future
  work. The dashboard is therefore public and shows customer contact details, which is suitable
  only for test data.
