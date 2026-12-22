"""Standalone check of the distribution engine against the database in .env.

It resets quotas and rotation when done, so it refuses to run on a database with data.
"""
import sys
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta
from threading import Barrier

from sqlalchemy import delete, func, select, update

from database import SessionLocal
from distribution import (
    DuplicateLeadError,
    create_and_allocate_lead,
    retry_failed_notifications,
)
from models import Lead, LeadAssignment, Notification, Provider, RotationState

PREFIX = "TEST-"
failures = []


def check(label, condition, detail=""):
    print(f"  [{'PASS' if condition else 'FAIL'}] {label} {detail}")
    if not condition:
        failures.append(label)


def submit(number, service_id, **kwargs):
    with SessionLocal() as db:
        return create_and_allocate_lead(
            db, "Test Customer", f"{PREFIX}{number}", "Mumbai", service_id, "test lead", **kwargs
        )


def ids(result):
    return [p["id"] for p in result["providers"]]


def assert_clean_database():
    with SessionLocal() as db:
        leads = db.scalar(select(func.count()).select_from(Lead))
        used = db.scalar(select(func.sum(Provider.used_quota)))
        rotated = db.scalar(select(func.sum(RotationState.next_index)))
        inactive = db.scalar(select(func.count()).where(Provider.is_active.is_(False)))
    if leads or used or rotated or inactive:
        sys.exit(
            f"Refusing to run: database is not freshly seeded (leads={leads}, used_quota={used}, "
            f"rotation={rotated}, inactive={inactive})."
        )


def cleanup():
    with SessionLocal.begin() as db:
        lead_ids = select(Lead.id).where(Lead.mobile_number.startswith(PREFIX))
        assignment_ids = select(LeadAssignment.id).where(LeadAssignment.lead_id.in_(lead_ids))
        db.execute(delete(Notification).where(Notification.assignment_id.in_(assignment_ids)))
        db.execute(delete(LeadAssignment).where(LeadAssignment.lead_id.in_(lead_ids)))
        db.execute(delete(Lead).where(Lead.mobile_number.startswith(PREFIX)))
        db.execute(update(Provider).values(used_quota=0))
        db.execute(update(RotationState).values(next_index=0))
    print("\nCleanup done: test rows deleted, quotas and rotation reset.")


def run():
    print("1. Three Service 1 leads")
    results = [submit(n, 1) for n in (1, 2, 3)]
    counts = Counter(i for r in results for i in ids(r))
    check("Provider 1 gets all 3", counts[1] == 3, dict(counts))
    check("Providers 2, 3, 4 get 2 each", [counts[i] for i in (2, 3, 4)] == [2, 2, 2])

    print("2. Duplicate mobile + service")
    try:
        submit(1, 1)
        check("DuplicateLeadError raised", False)
    except DuplicateLeadError as exc:
        check("DuplicateLeadError raised", True, f"({exc})")

    print("3. Same mobile, Service 2")
    result = submit(1, 2)
    check("Allocated with Provider 5", result["status"] == "ALLOCATED" and 5 in ids(result), ids(result))

    print("4. Service 3 lead")
    result = submit(4, 3)
    got = ids(result)
    check("Providers 1 and 4 plus one from pool",
          len(got) == 3 and {1, 4} <= set(got) and len(set(got) & {2, 3, 5, 6, 7, 8}) == 1, got)

    print("5. Email failure and retry")
    result = submit(5, 1, simulate_email_failure=True)
    lead_id = result["lead_id"]
    check("Lead saved with 3 FAILED notifications",
          [p["notification_status"] for p in result["providers"]] == ["FAILED"] * 3)
    with SessionLocal() as db:
        retried = retry_failed_notifications(db)
        rows = db.execute(
            select(Notification.status, Notification.attempts)
            .join(LeadAssignment, LeadAssignment.id == Notification.assignment_id)
            .where(LeadAssignment.lead_id == lead_id)
        ).all()
        total = db.scalar(select(func.count()).where(LeadAssignment.lead_id == lead_id))
    check("3 retried", retried == 3, retried)
    check("All SENT with attempts=2", [tuple(r) for r in rows] == [("SENT", 2)] * 3)
    check("Still exactly 3 assignments", total == 3, total)

    print("6. 15 concurrent Service 1 leads")
    barrier = Barrier(15)

    def worker(n):
        barrier.wait()
        try:
            return submit(100 + n, 1)
        except Exception as exc:
            return exc

    with ThreadPoolExecutor(max_workers=15) as executor:
        results = list(executor.map(worker, range(15)))
    errors = [r for r in results if isinstance(r, Exception)]
    check("Zero crashes", not errors, errors[:1])
    ok = [r for r in results if not isinstance(r, Exception)]
    allocated = [r for r in ok if r["status"] == "ALLOCATED"]
    pending = [r for r in ok if r["status"] == "PENDING_ALLOCATION"]
    # Provider 1 already holds 5 leads from steps 1, 4 and 5.
    check("5 allocated, 10 pending", (len(allocated), len(pending)) == (5, 10),
          f"({len(allocated)}/{len(pending)})")
    check("Zero partial allocations",
          all(len(ids(r)) == 3 for r in allocated) and all(not ids(r) for r in pending))
    check("Pending reason names Provider 1",
          all("Provider 1 is out of monthly quota" in (r["pending_reason"] or "") for r in pending))
    with SessionLocal() as db:
        providers = db.scalars(select(Provider).order_by(Provider.id)).all()
        actual = dict(db.execute(
            select(LeadAssignment.provider_id, func.count()).group_by(LeadAssignment.provider_id)
        ).all())
    check("Provider 1 caps at 10", providers[0].used_quota == 10, providers[0].used_quota)
    check("No provider over quota", all(p.used_quota <= p.monthly_quota for p in providers))
    check("used_quota matches assignments",
          all(p.used_quota == actual.get(p.id, 0) for p in providers),
          {p.id: p.used_quota for p in providers})

    print("7. Previous month's assignments do not count")
    with SessionLocal.begin() as db:  # only test rows exist
        db.execute(update(LeadAssignment).values(
            assigned_at=LeadAssignment.assigned_at - timedelta(days=40)))
    result = submit(200, 1)
    with SessionLocal() as db:
        used = db.get(Provider, 1).used_quota
    check("Provider 1 receives leads again", result["status"] == "ALLOCATED" and 1 in ids(result))
    check("Provider 1 used_quota restarts at 1", used == 1, used)

    print("8. Unrecorded notifications are recovered")
    mine = select(LeadAssignment.id).where(LeadAssignment.lead_id == result["lead_id"])
    with SessionLocal.begin() as db:
        db.execute(delete(Notification).where(Notification.assignment_id.in_(mine)))
    with SessionLocal() as db:
        check("Fresh assignments are left alone", retry_failed_notifications(db) == 0)
    with SessionLocal.begin() as db:
        db.execute(update(LeadAssignment).where(LeadAssignment.lead_id == result["lead_id"])
                   .values(assigned_at=LeadAssignment.assigned_at - timedelta(minutes=1)))
    with SessionLocal() as db:
        recovered = retry_failed_notifications(db)
        statuses = db.scalars(select(Notification.status)
                              .where(Notification.assignment_id.in_(mine))).all()
        total = db.scalar(select(func.count()).where(LeadAssignment.lead_id == result["lead_id"]))
    check("3 SENT notifications created", recovered == 3 and statuses == ["SENT"] * 3, recovered)
    check("Still exactly 3 assignments", total == 3, total)


if __name__ == "__main__":
    assert_clean_database()
    try:
        run()
    finally:
        cleanup()
    print(f"\n{'ALL CHECKS PASSED' if not failures else f'{len(failures)} CHECK(S) FAILED: {failures}'}")
    sys.exit(1 if failures else 0)
