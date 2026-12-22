# Prowider: Lead Generation & Automatic Distribution

Customers submit a service enquiry, and the system assigns it to exactly three providers under
fixed allocation rules. Providers' leads and quotas update live on a common dashboard.

| | |
|---|---|
| **Live app** | https://prowider-parth.vercel.app |
| **Backend API** | https://prowider-api-parth.vercel.app |
| **Health check** | https://prowider-api-parth.vercel.app/api/health → `{"status":"ok"}` |
| **Interactive API docs** | https://prowider-api-parth.vercel.app/docs |
| **Repository** | https://github.com/ParthTiwari-Coder/prowider |

**Stack:** Next.js (App Router, TypeScript, Tailwind CSS) · FastAPI · SQLAlchemy · Neon PostgreSQL ·
Vercel

> **Shared demo database.** Enquiries appear on the public dashboard, including name and mobile
> number. Please use dummy data only.

## Pages

| Route | Purpose |
|---|---|
| [`/request-service`](https://prowider-parth.vercel.app/request-service) | Public enquiry form |
| [`/dashboard`](https://prowider-parth.vercel.app/dashboard) | All 8 providers with quotas, leads, search, service filter and pagination; refreshes every 2.5 s |
| [`/test-tools`](https://prowider-parth.vercel.app/test-tools) | Protected testing panel |

The testing panel is locked behind `TEST_ADMIN_KEY`. **The live admin key is provided separately in
the submission form.**

## Quick evaluation walkthrough

1. Unlock `/test-tools` and click **Reset Demo Data** for a clean start.
2. Open `/dashboard` in one tab and `/request-service` in another. Submit a Service 1 enquiry:
   Provider 1 and two of Providers 2–4 receive it without a page refresh.
3. Submit the same mobile and service again (rejected), then the same mobile with Service 2
   (accepted).
4. In the testing panel, run **Generate 20 Simultaneous Leads** and check quotas and pending leads.
5. Generate a lead with **Simulate email notification failure**, then **Retry Failed
   Notifications**.
6. Try the successful, failed, duplicate and invalid-signature webhook buttons.
7. Deactivate Provider 1 and submit a Service 1 lead: it is saved as pending with a reason.
   Reactivate the provider and click **Retry Pending Allocations**.

## Local installation

**Requirements:** Python 3.11 or 3.12, Node.js 20.9 or newer, and a PostgreSQL database.

```bash
git clone https://github.com/ParthTiwari-Coder/prowider.git
cd prowider
```

### 1. Database

Create a free [Neon](https://neon.tech) project and copy its **pooled** connection string (the
hostname contains `-pooler`). Any PostgreSQL database also works. There is nothing to run by hand:
`seed.py` creates the tables, 3 services, 8 providers and their service mappings.

### 2. Backend

```bash
cd backend
python -m venv venv
source venv/bin/activate        # Windows: venv\Scripts\activate
pip install -r requirements.txt
```

Create `backend/.env` using the variables listed below, then:

```bash
python seed.py                  # safe to re-run
uvicorn main:app --reload       # http://127.0.0.1:8000
```

### 3. Frontend

In a second terminal, from the repository root, create `frontend/.env.local`, then:

```bash
cd frontend
npm install
npm run dev                     # http://localhost:3000
```

### Environment variables

| App | Variable | Purpose | Local | Production |
|---|---|---|---|---|
| Backend | `DATABASE_URL` | PostgreSQL connection string | Your database | Neon pooled URI |
| Backend | `WEBHOOK_SECRET` | Signs and verifies payment webhooks (HMAC) | Random value | Random value |
| Backend | `TEST_ADMIN_KEY` | Protects the testing panel and admin endpoints | Random value | Random value |
| Backend | `CORS_ORIGINS` | Allowed frontend origins, comma-separated | `http://localhost:3000` | `https://prowider-parth.vercel.app` |
| Frontend | `NEXT_PUBLIC_API_URL` | Backend base URL | `http://127.0.0.1:8000` | `https://prowider-api-parth.vercel.app` |

Generate secrets with `python -c "import secrets; print(secrets.token_hex(32))"`. Never commit them
or put them in a `NEXT_PUBLIC_` variable.

### Tests

```bash
cd backend
python test_distribution.py     # rules, rotation, quotas, concurrency, recovery
python test_api.py              # endpoints, webhook security, admin protection
```

Use a **separate, empty development database**, never the live one, with no server using it. The
scripts refuse to run when leads exist and reset data when they finish.

## Deployment

Two Vercel projects are deployed from this one repository:

| Vercel project | Root directory | Variables |
|---|---|---|
| `prowider-api-parth` (FastAPI) | `backend` | `DATABASE_URL`, `WEBHOOK_SECRET`, `TEST_ADMIN_KEY`, `CORS_ORIGINS` |
| `prowider-parth` (Next.js) | `frontend` | `NEXT_PUBLIC_API_URL` |

- `backend/vercel.json` runs the API in Singapore (`sin1`); keep it close to your database.
- Tables and seed data are also created on backend startup.
- Redeploy after changing a variable. `NEXT_PUBLIC_API_URL` is fixed when the frontend is built.

## API documentation

Request and response bodies are JSON. Errors return `{"detail": ...}`.

| Method and path | Access | Description |
|---|---|---|
| `GET /api/health` | Public | Health check |
| `POST /api/enquiries` | Public | Save and allocate a lead. `201`, `409` duplicate, `422` invalid |
| `GET /api/dashboard` | Public | Query: `search`, `service_id`, `page`, `page_size` (max 100) |
| `POST /api/subscribe` | Public | Create a `PENDING` payment |
| `POST /api/webhook/payment-success` | Signature | Payment success or failure |
| `GET /api/admin/overview` | Admin | Quotas, pending leads, failed notifications, payments, events |
| `POST /api/admin/providers/{id}/toggle-active` | Admin | Activate or deactivate a provider |
| `POST /api/admin/retry-pending-leads` | Admin | Retry pending allocations |
| `POST /api/admin/retry-notifications` | Admin | Retry failed notifications |
| `POST /api/admin/simulate-webhook` | Admin | `success`, `failed`, `duplicate`, `invalid_signature` |
| `POST /api/admin/reset-demo` | Admin | Clear leads and payments, restore providers |

Admin endpoints require the header `X-Admin-Key`.

**Create an enquiry**

```http
POST /api/enquiries
{"customer_name": "Test User", "mobile_number": "9999999999", "city": "Mumbai",
 "service_id": 1, "description": "Need an installation"}
```

The `201` response repeats the lead and adds `lead_id`, `created_at`, `status` (`ALLOCATED` or
`PENDING_ALLOCATION`), `pending_reason` and `providers[]` with each notification status.

**Subscribe, then confirm by webhook**

```http
POST /api/subscribe
{"provider_id": 1}

→ {"payment_id": 1, "provider_id": 1, "amount": 999, "status": "PENDING"}
```

```http
POST /api/webhook/payment-success
X-Webhook-Signature: <hex HMAC-SHA256 of the raw body, keyed with WEBHOOK_SECRET>

{"event_id": "evt_123", "payment_id": 1, "event_type": "payment.succeeded"}
```

This one endpoint accepts both `payment.succeeded` and `payment.failed`.

## Database design

| Table | Holds | Key constraints |
|---|---|---|
| `services` | The 3 services | Unique `name` |
| `providers` | Quota, usage, active and subscription state | Unique `name`; `CHECK` 0 ≤ `used_quota` ≤ `monthly_quota` |
| `provider_services` | Services each provider offers | Unique `(provider_id, service_id)` |
| `rotation_state` | Next rotation position per service | One row per service |
| `leads` | Enquiries, status, pending reason | **Unique `(mobile_number, service_id)`** |
| `lead_assignments` | Lead-to-provider links | **Unique `(lead_id, provider_id)`** |
| `notifications` | Delivery status and attempts | Unique `assignment_id` |
| `payments` | Subscription payments | Status `CHECK` |
| `payment_events` | Webhook history | **Unique `event_id`** |

All state, including rotation, lives in PostgreSQL, so it survives restarts.

## Lead distribution

| Service | Mandatory | Rotation pool | Taken from pool |
|---|---|---|---|
| 1 | Provider 1 | 2, 3, 4 | 2 |
| 2 | Provider 5 | 6, 7, 8 | 2 |
| 3 | Providers 1 and 4 | 2, 3, 5, 6, 7, 8 | 1 |

- **Fairness:** round-robin per service, skipping inactive or full providers.
- **Pending allocation:** if a mandatory provider is inactive or full, or the pool cannot fill
  every slot, nothing is assigned. The lead is saved with the reason and can be retried.
- **Monthly quota:** 10 leads per provider per UTC month. A successful payment restarts the count.

## Concurrency and recovery

Each enquiry is saved and allocated in **one database transaction**:

1. Insert the lead. The unique constraint rejects duplicates, including simultaneous ones.
2. Lock the service's rotation row (`SELECT ... FOR UPDATE`).
3. Lock the candidate provider rows in ascending ID order, which prevents deadlocks.
4. Check eligibility, create three assignments, update quotas and rotation, and commit.

Any failure rolls back everything, so there are no partial allocations.

**Notification failures:** email delivery is **simulated**. Notifications are recorded after the
allocation commits, so a failure never loses a lead. Retrying updates the notification and creates
no new assignment. It also repairs assignments whose notification was never recorded.

## Webhook security and duplicate prevention

- HMAC-SHA256 over the raw body, compared in constant time. A missing or wrong signature gets `401`.
- A unique `event_id` means a repeated event is ignored, so quota is not reset twice.
- Payment and provider rows are locked while an event is applied.
- A payment that already succeeded cannot reset quota again, even with a new `event_id`.
- Subscriptions activate only through a signed webhook. The testing panel signs on the server, so
  the secret never reaches the browser.
- Validly signed events are kept as history; duplicates and invalid signatures are not stored.

## Assumptions and limitations

- Section 5 of the brief says customers submit "without selecting any Service", yet requires a
  Service Type field. This is read as **"without logging in"**.
- There is no login: the brief asks for a common dashboard and describes provider login as future
  work.
