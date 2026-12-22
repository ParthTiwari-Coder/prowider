"""Create the tables and seed the initial data. Safe to run repeatedly."""
from sqlalchemy import func, select, text
from sqlalchemy.dialects.postgresql import insert

from database import Base, SessionLocal, engine
from models import Provider, ProviderService, RotationState, Service

SERVICE_IDS = [1, 2, 3]
PROVIDER_SERVICES = {
    **{provider_id: [1, 3] for provider_id in (1, 2, 3, 4)},
    **{provider_id: [2, 3] for provider_id in (5, 6, 7, 8)},
}


def insert_missing(db, model, rows):
    # Existing rows are left untouched, so quotas and rotation survive a re-run.
    db.execute(insert(model).values(rows).on_conflict_do_nothing())


def seed():
    Base.metadata.create_all(bind=engine)

    with SessionLocal.begin() as db:
        insert_missing(db, Service, [{"id": i, "name": f"Service {i}"} for i in SERVICE_IDS])
        insert_missing(db, Provider, [
            {"id": i, "name": f"Provider {i}", "monthly_quota": 10, "used_quota": 0, "is_active": True,
             "subscription_status": "INACTIVE"}
            for i in PROVIDER_SERVICES
        ])
        insert_missing(db, ProviderService, [
            {"provider_id": provider_id, "service_id": service_id}
            for provider_id, service_ids in PROVIDER_SERVICES.items()
            for service_id in service_ids
        ])
        insert_missing(db, RotationState, [{"service_id": i, "next_index": 0} for i in SERVICE_IDS])

        # Explicit ids do not advance Postgres sequences, so move them past the seeded rows.
        for table in ("services", "providers"):
            db.execute(text(
                f"SELECT setval(pg_get_serial_sequence('{table}', 'id'), "
                f"(SELECT MAX(id) FROM {table}))"
            ))


def verify():
    with SessionLocal() as db:
        for model in (Service, Provider, ProviderService, RotationState):
            count = db.scalar(select(func.count()).select_from(model))
            print(f"{model.__tablename__}: {count}")


if __name__ == "__main__":
    seed()
    verify()
