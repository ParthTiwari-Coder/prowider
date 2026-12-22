from sqlalchemy import (
    Boolean, CheckConstraint, Column, DateTime, ForeignKey, Integer, Numeric,
    String, Text, UniqueConstraint, func, text,
)

from database import Base


def timestamp_column(**kwargs):
    return Column(DateTime(timezone=True), nullable=False, server_default=func.now(), **kwargs)


class Service(Base):
    __tablename__ = "services"

    id = Column(Integer, primary_key=True)
    name = Column(String(100), nullable=False, unique=True)


class Provider(Base):
    __tablename__ = "providers"
    __table_args__ = (
        CheckConstraint("used_quota >= 0", name="ck_providers_used_quota_non_negative"),
        CheckConstraint("used_quota <= monthly_quota", name="ck_providers_used_within_quota"),
    )

    id = Column(Integer, primary_key=True)
    name = Column(String(100), nullable=False, unique=True)
    monthly_quota = Column(Integer, nullable=False, default=10, server_default=text("10"))
    used_quota = Column(Integer, nullable=False, default=0, server_default=text("0"))
    is_active = Column(Boolean, nullable=False, default=True, server_default=text("true"))
    subscription_status = Column(String(20), nullable=False, default="ACTIVE", server_default="ACTIVE")


class ProviderService(Base):
    __tablename__ = "provider_services"
    __table_args__ = (
        UniqueConstraint("provider_id", "service_id", name="uq_provider_service"),
    )

    id = Column(Integer, primary_key=True)
    provider_id = Column(Integer, ForeignKey("providers.id"), nullable=False)
    service_id = Column(Integer, ForeignKey("services.id"), nullable=False)


class RotationState(Base):
    __tablename__ = "rotation_state"

    service_id = Column(Integer, ForeignKey("services.id"), primary_key=True, autoincrement=False)
    next_index = Column(Integer, nullable=False, default=0, server_default=text("0"))


class Lead(Base):
    __tablename__ = "leads"
    __table_args__ = (
        UniqueConstraint("mobile_number", "service_id", name="uq_lead_mobile_service"),
        CheckConstraint("status IN ('ALLOCATED', 'PENDING_ALLOCATION')", name="ck_leads_status"),
    )

    id = Column(Integer, primary_key=True)
    customer_name = Column(String(150), nullable=False)
    mobile_number = Column(String(20), nullable=False)
    city = Column(String(100), nullable=False)
    service_id = Column(Integer, ForeignKey("services.id"), nullable=False)
    description = Column(Text, nullable=False)
    status = Column(String(30), nullable=False)
    pending_reason = Column(Text, nullable=True)
    created_at = timestamp_column()


class LeadAssignment(Base):
    __tablename__ = "lead_assignments"
    __table_args__ = (
        UniqueConstraint("lead_id", "provider_id", name="uq_assignment_lead_provider"),
    )

    id = Column(Integer, primary_key=True)
    lead_id = Column(Integer, ForeignKey("leads.id"), nullable=False)
    provider_id = Column(Integer, ForeignKey("providers.id"), nullable=False, index=True)
    assigned_at = timestamp_column()


class Notification(Base):
    __tablename__ = "notifications"
    __table_args__ = (
        CheckConstraint("status IN ('SENT', 'FAILED')", name="ck_notifications_status"),
    )

    id = Column(Integer, primary_key=True)
    assignment_id = Column(Integer, ForeignKey("lead_assignments.id"), nullable=False, unique=True)
    status = Column(String(20), nullable=False)
    attempts = Column(Integer, nullable=False, default=1, server_default=text("1"))
    error_message = Column(Text, nullable=True)
    updated_at = timestamp_column(onupdate=func.now())


class Payment(Base):
    __tablename__ = "payments"
    __table_args__ = (
        CheckConstraint("status IN ('PENDING', 'SUCCESS', 'FAILED')", name="ck_payments_status"),
    )

    id = Column(Integer, primary_key=True)
    provider_id = Column(Integer, ForeignKey("providers.id"), nullable=False)
    amount = Column(Numeric(10, 2), nullable=False)
    status = Column(String(20), nullable=False, default="PENDING", server_default="PENDING")
    created_at = timestamp_column()
    updated_at = timestamp_column(onupdate=func.now())


class PaymentEvent(Base):
    __tablename__ = "payment_events"

    id = Column(Integer, primary_key=True)
    event_id = Column(String(100), nullable=False, unique=True)
    payment_id = Column(Integer, ForeignKey("payments.id"), nullable=True)
    event_type = Column(String(50), nullable=False)
    status = Column(String(20), nullable=False)
    payload = Column(Text, nullable=False)
    processed_at = timestamp_column()
