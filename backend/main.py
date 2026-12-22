"""Prowider FastAPI application."""
import hashlib
import hmac
import json
import os
import uuid
from contextlib import asynccontextmanager
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, FastAPI, Header, HTTPException, Query, Request
from fastapi.concurrency import run_in_threadpool
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field, StringConstraints, ValidationError, field_validator
from sqlalchemy import delete, func, or_, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from database import get_db  # also loads backend/.env
from distribution import (
    PENDING,
    DuplicateLeadError,
    InvalidServiceError,
    create_and_allocate_lead,
    retry_failed_notifications,
    retry_pending_leads,
    sync_locked_quotas,
    sync_quotas,
)
from models import (
    Lead, LeadAssignment, Notification, Payment, PaymentEvent, Provider,
    ProviderService, RotationState, Service,
)
from seed import seed as seed_database

# Fail closed: never run with an empty secret.
WEBHOOK_SECRET = os.getenv("WEBHOOK_SECRET")
TEST_ADMIN_KEY = os.getenv("TEST_ADMIN_KEY")
if not WEBHOOK_SECRET or not TEST_ADMIN_KEY:
    raise RuntimeError("WEBHOOK_SECRET and TEST_ADMIN_KEY must be set (backend/.env)")

MAX_INT = 2_147_483_647
DbId = Annotated[int, Field(ge=1, le=MAX_INT)]
EventId = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=100)]


def required_text(max_length):
    return Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=max_length)]


class EnquiryIn(BaseModel):
    customer_name: required_text(150)
    mobile_number: str
    city: required_text(100)
    service_id: int
    description: required_text(2000)
    simulate_email_failure: bool = False

    @field_validator("mobile_number")
    @classmethod
    def ten_digits(cls, value):
        value = "".join(value.split())
        if len(value) != 10 or not (value.isascii() and value.isdigit()):
            raise ValueError("mobile_number must be exactly 10 digits")
        return value

    @field_validator("service_id")
    @classmethod
    def known_service(cls, value):
        if value not in (1, 2, 3):
            raise ValueError("service_id must be 1, 2 or 3")
        return value


class SubscribeIn(BaseModel):
    provider_id: DbId
    amount: int = Field(default=999, ge=1, le=1_000_000)


class WebhookEvent(BaseModel):
    event_id: EventId
    payment_id: DbId
    event_type: Literal["payment.succeeded", "payment.failed"]


class SimulateIn(BaseModel):
    provider_id: DbId
    mode: Literal["success", "failed", "duplicate", "invalid_signature"]
    payment_id: DbId | None = None
    event_id: EventId | None = None


def provider_dict(p):
    return {
        "id": p.id,
        "name": p.name,
        "monthly_quota": p.monthly_quota,
        "used_quota": p.used_quota,
        "remaining_quota": p.monthly_quota - p.used_quota,
        "is_active": p.is_active,
        "subscription_status": p.subscription_status,
    }


def row_dict(obj):
    return {c.name: getattr(obj, c.name) for c in obj.__table__.columns}


@asynccontextmanager
async def lifespan(_app):
    seed_database()
    yield


app = FastAPI(title="Prowider API", lifespan=lifespan)
# Comma-separated list of frontend origins, e.g. https://your-app.vercel.app
CORS_ORIGINS = [
    origin.strip().rstrip("/")
    for origin in os.getenv("CORS_ORIGINS", "http://localhost:3000").split(",")
    if origin.strip()
]
app.add_middleware(
    CORSMiddleware,
    allow_origins=CORS_ORIGINS,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/api/health")
def health():
    return {"status": "ok"}


def is_admin_key(value: str | None) -> bool:
    return bool(value) and hmac.compare_digest(value.encode(), TEST_ADMIN_KEY.encode())


# ---------- Enquiries and dashboard ----------

@app.post("/api/enquiries", status_code=201)
def create_enquiry(
    body: EnquiryIn,
    x_admin_key: str | None = Header(default=None),
    db: Session = Depends(get_db),
):
    data = body.model_dump()
    # Failure simulation is a test tool: ordinary visitors cannot trigger it.
    data["simulate_email_failure"] = is_admin_key(x_admin_key) and (
        body.simulate_email_failure or "[FAIL_EMAIL]" in body.description
    )
    try:
        return create_and_allocate_lead(db, **data)
    except DuplicateLeadError:
        raise HTTPException(409, "An enquiry for this service already exists for this mobile number")
    except InvalidServiceError as exc:
        raise HTTPException(400, str(exc))


@app.get("/api/dashboard")
def dashboard(
    search: str | None = None,
    service_id: int | None = None,
    page: int = Query(1, ge=1, le=1_000_000),
    page_size: int = Query(5, ge=1, le=100),
    db: Session = Depends(get_db),
):
    filters = []
    if search and search.strip():
        term = search.strip()
        filters.append(or_(*(
            column.icontains(term, autoescape=True)
            for column in (Lead.customer_name, Lead.mobile_number, Lead.city, Lead.description)
        )))
    if service_id is not None:
        filters.append(Lead.service_id == service_id)

    sync_quotas(db)
    providers = db.scalars(select(Provider).order_by(Provider.id)).all()

    services = {}
    for provider_id, name in db.execute(
        select(ProviderService.provider_id, Service.name)
        .join(Service, Service.id == ProviderService.service_id)
        .order_by(Service.id)
    ):
        services.setdefault(provider_id, []).append(name)

    totals = dict(db.execute(
        select(LeadAssignment.provider_id, func.count())
        .join(Lead, Lead.id == LeadAssignment.lead_id)
        .where(*filters)
        .group_by(LeadAssignment.provider_id)
    ).all())

    # Unfiltered history: ignores search, service filter and quota resets.
    lifetime = dict(db.execute(
        select(LeadAssignment.provider_id, func.count()).group_by(LeadAssignment.provider_id)
    ).all())

    # One query pages every provider's leads at once, instead of one query per provider.
    ranked = (
        select(
            LeadAssignment.provider_id,
            Lead.id.label("lead_id"),
            Lead.customer_name,
            Lead.mobile_number,
            Lead.city,
            Lead.service_id,
            Service.name.label("service_name"),
            Lead.description,
            LeadAssignment.assigned_at,
            Notification.status.label("notification_status"),
            func.row_number().over(
                partition_by=LeadAssignment.provider_id,
                order_by=(LeadAssignment.assigned_at.desc(), LeadAssignment.id.desc()),
            ).label("position"),
        )
        .join(Lead, Lead.id == LeadAssignment.lead_id)
        .join(Service, Service.id == Lead.service_id)
        .outerjoin(Notification, Notification.assignment_id == LeadAssignment.id)
        .where(*filters)
        .subquery()
    )
    start = (page - 1) * page_size
    leads = {}
    for row in db.execute(
        select(ranked)
        .where(ranked.c.position > start, ranked.c.position <= start + page_size)
        .order_by(ranked.c.provider_id, ranked.c.position)
    ).mappings():
        lead = dict(row)
        lead.pop("position")
        leads.setdefault(lead.pop("provider_id"), []).append(lead)

    return {
        "providers": [
            {
                **provider_dict(p),
                "services": services.get(p.id, []),
                "total_leads": lifetime.get(p.id, 0),
                "leads": leads.get(p.id, []),
                "pagination": {
                    "page": page,
                    "page_size": page_size,
                    "total_matching_leads": totals.get(p.id, 0),
                    "total_pages": -(-totals.get(p.id, 0) // page_size),
                },
            }
            for p in providers
        ],
        "pending_leads_count": db.scalar(select(func.count()).where(Lead.status == PENDING)),
        "failed_notifications_count": db.scalar(
            select(func.count()).where(Notification.status == "FAILED")
        ),
    }


# ---------- Subscription and webhook ----------

def create_payment(db, provider_id, amount=999):
    if db.get(Provider, provider_id) is None:
        raise HTTPException(404, "Provider not found")
    payment = Payment(provider_id=provider_id, amount=amount, status="PENDING")
    db.add(payment)
    db.commit()
    return payment


@app.post("/api/subscribe", status_code=201)
def subscribe(body: SubscribeIn, db: Session = Depends(get_db)):
    payment = create_payment(db, body.provider_id, body.amount)
    return {
        "payment_id": payment.id,
        "provider_id": payment.provider_id,
        "amount": int(payment.amount),
        "status": payment.status,
    }


def sign(raw_body: bytes) -> str:
    return hmac.new(WEBHOOK_SECRET.encode(), raw_body, hashlib.sha256).hexdigest()


def process_webhook(db, raw_body: bytes, signature: str | None):
    """Verify and apply one webhook call. Returns (http_status, response_body)."""
    if not signature or not hmac.compare_digest(signature.encode(), sign(raw_body).encode()):
        return 401, {"detail": "Invalid webhook signature"}
    try:
        text = raw_body.decode("utf-8")
        data = WebhookEvent.model_validate(json.loads(text))
    except (UnicodeDecodeError, json.JSONDecodeError, ValidationError):
        return 400, {"detail": "Invalid webhook payload"}

    try:
        # The payment is locked BEFORE the event insert. Inserting first takes a shared FK lock,
        # and two events for one payment would then deadlock upgrading to FOR UPDATE.
        payment = db.scalars(
            select(Payment).where(Payment.id == data.payment_id).with_for_update()
            .execution_options(populate_existing=True)
        ).one_or_none()
        event = PaymentEvent(
            event_id=data.event_id,
            payment_id=payment.id if payment else None,
            event_type=data.event_type,
            status="PROCESSING",
            payload=text,
        )
        db.add(event)
        try:
            db.flush()
        except IntegrityError as exc:
            if exc.orig.diag.constraint_name != "payment_events_event_id_key":
                raise
            db.rollback()
            return 200, {
                "processed": False,
                "duplicate": True,
                "message": "Duplicate webhook event ignored",
            }

        if payment is None:
            event.status = "IGNORED"
            db.commit()
            return 404, {"detail": "Payment not found"}

        provider = db.scalars(
            select(Provider).where(Provider.id == payment.provider_id).with_for_update()
            .execution_options(populate_existing=True)
        ).one()

        sync_locked_quotas(db, [provider])
        if payment.status == "SUCCESS":
            # A new event_id for an already paid payment must not reset the quota again.
            event.status = "IGNORED"
            message = "Payment already succeeded; event ignored"
        elif data.event_type == "payment.succeeded":
            payment.status = "SUCCESS"
            payment.updated_at = func.clock_timestamp()  # quota counts restart from here
            provider.subscription_status = "ACTIVE"
            provider.is_active = True
            provider.used_quota = 0
            event.status = "PROCESSED_SUCCESS"
            message = "Subscription activated and quota reset"
        else:
            payment.status = "FAILED"
            event.status = "PROCESSED_FAILED"
            message = "Payment failure recorded; quota unchanged"

        result = {
            "processed": event.status != "IGNORED",
            "duplicate": False,
            "message": message,
            "payment_status": payment.status,
            "provider": provider_dict(provider),
        }
        db.commit()
        return 200, result
    except Exception:
        db.rollback()
        raise


@app.post("/api/webhook/payment-success")
async def payment_webhook(
    request: Request,
    x_webhook_signature: str | None = Header(default=None),
    db: Session = Depends(get_db),
):
    raw_body = await request.body()
    status, body = await run_in_threadpool(process_webhook, db, raw_body, x_webhook_signature)
    return JSONResponse(body, status_code=status)


# ---------- Admin / test tools ----------

def verify_admin_key(x_admin_key: str | None = Header(default=None)):
    if not is_admin_key(x_admin_key):
        raise HTTPException(401, "Invalid or missing admin key")


admin = APIRouter(prefix="/api/admin", dependencies=[Depends(verify_admin_key)])


@admin.get("/overview")
def overview(db: Session = Depends(get_db)):
    sync_quotas(db)
    pending = db.scalars(select(Lead).where(Lead.status == PENDING).order_by(Lead.id))
    failed = db.execute(
        select(
            Notification.id,
            LeadAssignment.lead_id,
            Provider.name.label("provider_name"),
            Notification.attempts,
            Notification.error_message,
        )
        .join(LeadAssignment, LeadAssignment.id == Notification.assignment_id)
        .join(Provider, Provider.id == LeadAssignment.provider_id)
        .where(Notification.status == "FAILED")
        .order_by(Notification.id)
    ).mappings()

    def latest(model):
        return [row_dict(x) for x in db.scalars(select(model).order_by(model.id.desc()).limit(20))]

    return {
        "providers": [provider_dict(p) for p in db.scalars(select(Provider).order_by(Provider.id))],
        "pending_leads": [
            {k: getattr(x, k) for k in
             ("id", "customer_name", "mobile_number", "service_id", "pending_reason", "created_at")}
            for x in pending
        ],
        "failed_notifications": [dict(row) for row in failed],
        "payments": latest(Payment),
        "payment_events": latest(PaymentEvent),
    }


@admin.post("/providers/{provider_id}/toggle-active")
def toggle_active(provider_id: int, db: Session = Depends(get_db)):
    if not 1 <= provider_id <= MAX_INT:
        raise HTTPException(404, "Provider not found")
    provider = db.scalars(
        select(Provider).where(Provider.id == provider_id).with_for_update()
    ).one_or_none()
    if provider is None:
        raise HTTPException(404, "Provider not found")
    provider.is_active = not provider.is_active
    sync_locked_quotas(db, [provider])
    db.commit()
    return provider_dict(provider)


@admin.post("/retry-notifications")
def admin_retry_notifications(db: Session = Depends(get_db)):
    return {"retried": retry_failed_notifications(db)}


@admin.post("/retry-pending-leads")
def admin_retry_pending(db: Session = Depends(get_db)):
    return retry_pending_leads(db)


@admin.post("/simulate-webhook")
def simulate_webhook(body: SimulateIn, db: Session = Depends(get_db)):
    if db.get(Provider, body.provider_id) is None:
        raise HTTPException(404, "Provider not found")

    payment_id = body.payment_id
    if payment_id is None and body.event_id:
        # Replaying a known event: reuse its payment instead of creating a stray one.
        payment_id = db.scalar(
            select(PaymentEvent.payment_id).where(PaymentEvent.event_id == body.event_id)
        )
    if payment_id is None:
        payment_id = create_payment(db, body.provider_id).id
    else:
        payment = db.get(Payment, payment_id)
        if payment and payment.provider_id != body.provider_id:
            raise HTTPException(400, "Payment belongs to a different provider")
    db.rollback()  # end the read transaction before processing

    event_id = body.event_id or f"evt_{uuid.uuid4().hex}"
    event_type = "payment.failed" if body.mode == "failed" else "payment.succeeded"
    raw_body = json.dumps(
        {"event_id": event_id, "payment_id": payment_id, "event_type": event_type}
    ).encode()
    signature = "invalid_sig_123" if body.mode == "invalid_signature" else sign(raw_body)

    status, response = process_webhook(db, raw_body, signature)
    result = {"event_id": event_id, "payment_id": payment_id}
    if body.mode == "duplicate" and body.event_id is None:
        # Send the identical call twice so the tester sees processed, then ignored.
        result["first_attempt"] = {"http_status": status, "response": response}
        status, response = process_webhook(db, raw_body, signature)
    return {**result, "http_status": status, "response": response}


@admin.post("/reset-demo")
def reset_demo(db: Session = Depends(get_db)):
    # Same lock order as allocation, so a reset waits for in-flight allocations.
    db.execute(select(RotationState).order_by(RotationState.service_id).with_for_update())
    db.execute(select(Provider).order_by(Provider.id).with_for_update())
    for model in (Notification, LeadAssignment, Lead, PaymentEvent, Payment):
        db.execute(delete(model))
    db.execute(update(Provider).values(used_quota=0, is_active=True, subscription_status="INACTIVE"))
    db.execute(update(RotationState).values(next_index=0))
    db.commit()
    return {"message": "Demo data reset"}


app.include_router(admin)
