"""Core lead distribution engine.

Lock order is always: lead (retries only) -> rotation_state -> providers by ascending id.
Every path uses the same order, so concurrent allocations queue instead of deadlocking.
"""
import logging
from datetime import timedelta

from sqlalchemy import func, or_, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.exc import IntegrityError

from models import Lead, LeadAssignment, Notification, Payment, Provider, RotationState

logger = logging.getLogger(__name__)

ALLOCATION_RULES = {
    1: {"mandatory": [1], "pool": [2, 3, 4], "needed_from_pool": 2},
    2: {"mandatory": [5], "pool": [6, 7, 8], "needed_from_pool": 2},
    3: {"mandatory": [1, 4], "pool": [2, 3, 5, 6, 7, 8], "needed_from_pool": 1},
}

ALLOCATED = "ALLOCATED"
PENDING = "PENDING_ALLOCATION"
# Younger assignments may still have their notification being written by the original request.
NOTIFICATION_GRACE = timedelta(seconds=10)


class DuplicateLeadError(Exception):
    """This mobile number already has an enquiry for this service."""


class InvalidServiceError(Exception):
    """service_id is not one of the configured services."""


def _is_eligible(provider):
    return provider.is_active and provider.used_quota < provider.monthly_quota


def quota_usage(db, provider_ids):
    """Assignments per provider this UTC month, after their latest successful payment."""
    paid = (
        select(Payment.provider_id, func.max(Payment.updated_at).label("paid_at"))
        .where(Payment.status == "SUCCESS")
        .group_by(Payment.provider_id)
        .subquery()
    )
    month_start = func.date_trunc("month", func.clock_timestamp(), "UTC")
    counts = dict(db.execute(
        select(LeadAssignment.provider_id, func.count())
        .outerjoin(paid, paid.c.provider_id == LeadAssignment.provider_id)
        .where(
            LeadAssignment.provider_id.in_(provider_ids),
            LeadAssignment.assigned_at >= month_start,
            or_(paid.c.paid_at.is_(None), LeadAssignment.assigned_at > paid.c.paid_at),
        )
        .group_by(LeadAssignment.provider_id)
    ).all())
    return {provider_id: counts.get(provider_id, 0) for provider_id in provider_ids}


def sync_locked_quotas(db, providers):
    """Refresh used_quota. The caller must already hold row locks on these providers."""
    usage = quota_usage(db, [p.id for p in providers])
    for provider in providers:
        provider.used_quota = min(usage[provider.id], provider.monthly_quota)


def sync_quotas(db):
    """For read endpoints: takes locks and writes only when a stored value is stale."""
    rows = db.execute(select(Provider.id, Provider.used_quota, Provider.monthly_quota)).all()
    usage = quota_usage(db, [row.id for row in rows])
    if all(row.used_quota == min(usage[row.id], row.monthly_quota) for row in rows):
        return
    providers = db.scalars(
        select(Provider).order_by(Provider.id).with_for_update()
        .execution_options(populate_existing=True)
    ).all()
    sync_locked_quotas(db, providers)
    db.commit()


def _allocate(db, lead):
    """Assign providers to a lead inside the caller's transaction. Does not commit.

    Returns the new assignments, or an empty list if the lead stays pending.
    """
    rules = ALLOCATION_RULES[lead.service_id]
    mandatory, pool, needed = rules["mandatory"], rules["pool"], rules["needed_from_pool"]

    # populate_existing: always use the freshly locked values, never cached ones.
    rotation = db.scalars(
        select(RotationState)
        .where(RotationState.service_id == lead.service_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    ).one()
    providers = {
        p.id: p
        for p in db.scalars(
            select(Provider)
            .where(Provider.id.in_(mandatory + pool))
            .order_by(Provider.id)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
    }

    sync_locked_quotas(db, list(providers.values()))

    blocked = [
        f"{providers[i].name} is " + ("inactive" if not providers[i].is_active else "out of monthly quota")
        for i in mandatory
        if not _is_eligible(providers[i])
    ]
    if blocked:
        lead.pending_reason = "Mandatory provider unavailable: " + "; ".join(blocked)
        return []

    picked = []  # (pool index, provider id)
    for offset in range(len(pool)):
        index = (rotation.next_index + offset) % len(pool)
        if _is_eligible(providers[pool[index]]):
            picked.append((index, pool[index]))
            if len(picked) == needed:
                break
    if len(picked) < needed:
        lead.pending_reason = (
            f"Not enough eligible pool providers: need {needed}, found {len(picked)} "
            "(others are inactive or out of monthly quota)"
        )
        return []

    rotation.next_index = (picked[-1][0] + 1) % len(pool)

    assignments = []
    for provider_id in mandatory + [pid for _, pid in picked]:
        providers[provider_id].used_quota += 1
        # clock_timestamp, not now(): stamped while locked, so it orders correctly against payments.
        assignments.append(LeadAssignment(
            lead_id=lead.id, provider_id=provider_id, assigned_at=func.clock_timestamp()
        ))
    db.add_all(assignments)
    lead.status = ALLOCATED
    lead.pending_reason = None
    return assignments


def _record_notifications(db, assignment_ids, fail):
    """Runs after the allocation commit, so a failure here never loses the lead."""
    try:
        db.add_all(
            Notification(
                assignment_id=assignment_id,
                status="FAILED" if fail else "SENT",
                attempts=1,
                error_message="Simulated email delivery failure" if fail else None,
            )
            for assignment_id in assignment_ids
        )
        db.commit()
    except Exception:
        db.rollback()
        logger.exception("Could not record notifications for assignments %s", assignment_ids)


def _serialize(db, lead):
    rows = db.execute(
        select(Provider.id, Provider.name, Notification.status)
        .select_from(LeadAssignment)
        .join(Provider, Provider.id == LeadAssignment.provider_id)
        .outerjoin(Notification, Notification.assignment_id == LeadAssignment.id)
        .where(LeadAssignment.lead_id == lead.id)
        .order_by(Provider.id)
    ).all()
    return {
        "lead_id": lead.id,
        "customer_name": lead.customer_name,
        "mobile_number": lead.mobile_number,
        "city": lead.city,
        "service_id": lead.service_id,
        "description": lead.description,
        "status": lead.status,
        "pending_reason": lead.pending_reason,
        "created_at": lead.created_at,
        "providers": [
            {"id": pid, "name": name, "notification_status": status}
            for pid, name, status in rows
        ],
    }


def create_and_allocate_lead(
    db, customer_name, mobile_number, city, service_id, description, simulate_email_failure=False
):
    mobile_number = "".join(mobile_number.split())
    if service_id not in ALLOCATION_RULES:
        raise InvalidServiceError(f"Unknown service_id: {service_id!r}")

    try:
        lead = Lead(
            customer_name=customer_name,
            mobile_number=mobile_number,
            city=city,
            service_id=service_id,
            description=description,
            status=PENDING,
        )
        db.add(lead)
        try:
            db.flush()
        except IntegrityError as exc:
            constraint = getattr(getattr(exc.orig, "diag", None), "constraint_name", None)
            if constraint != "uq_lead_mobile_service":
                raise
            raise DuplicateLeadError(
                f"{mobile_number} already has an enquiry for Service {service_id}"
            ) from exc

        assignments = _allocate(db, lead)
        db.flush()
        assignment_ids = [a.id for a in assignments]
        db.commit()
    except Exception:
        db.rollback()
        raise

    if assignment_ids:
        _record_notifications(db, assignment_ids, simulate_email_failure)
    return _serialize(db, lead)


def retry_pending_leads(db):
    lead_ids = db.scalars(select(Lead.id).where(Lead.status == PENDING).order_by(Lead.id)).all()
    allocated, still_pending = [], []

    for lead_id in lead_ids:
        try:
            lead = db.scalars(
                select(Lead)
                .where(Lead.id == lead_id)
                .with_for_update()
                .execution_options(populate_existing=True)
            ).one()
            existing = db.scalar(
                select(func.count()).select_from(LeadAssignment).where(LeadAssignment.lead_id == lead_id)
            )
            # Another request may have handled this lead since we listed it.
            if lead.status != PENDING or existing:
                db.rollback()
                continue

            assignments = _allocate(db, lead)
            db.flush()
            assignment_ids = [a.id for a in assignments]
            reason = lead.pending_reason
            db.commit()
        except Exception:
            db.rollback()
            raise

        if assignment_ids:
            _record_notifications(db, assignment_ids, False)
            allocated.append(lead_id)
        else:
            still_pending.append({"lead_id": lead_id, "reason": reason})

    return {"allocated": allocated, "still_pending": still_pending}


def retry_failed_notifications(db):
    try:
        # skip_locked: two simultaneous retries never process the same row.
        failed = db.scalars(
            select(Notification)
            .where(Notification.status == "FAILED")
            .order_by(Notification.id)
            .with_for_update(skip_locked=True)
            .execution_options(populate_existing=True)
        ).all()
        for notification in failed:
            notification.attempts += 1
            notification.status = "SENT"
            notification.error_message = None
            notification.updated_at = func.now()
        # Assignments whose notification was never saved (crash or failed insert).
        missing = db.scalars(
            select(LeadAssignment.id)
            .outerjoin(Notification, Notification.assignment_id == LeadAssignment.id)
            .where(
                Notification.id.is_(None),
                LeadAssignment.assigned_at < func.clock_timestamp() - NOTIFICATION_GRACE,
            )
        ).all()
        recovered = []
        if missing:
            recovered = db.scalars(
                insert(Notification)
                .values([{"assignment_id": i, "status": "SENT", "attempts": 1} for i in missing])
                .on_conflict_do_nothing(index_elements=["assignment_id"])
                .returning(Notification.id)
            ).all()
        count = len(failed) + len(recovered)
        db.commit()
    except Exception:
        db.rollback()
        raise
    return count
