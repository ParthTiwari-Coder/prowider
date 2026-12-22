"""API check against the database in .env. Wipes demo data when done, so needs an empty one."""
import json
import sys
from concurrent.futures import ThreadPoolExecutor

from fastapi.testclient import TestClient
from sqlalchemy import func, select

from database import SessionLocal
from main import TEST_ADMIN_KEY, app, sign
from models import Lead, Payment, PaymentEvent

failures = []
ADMIN = {"X-Admin-Key": TEST_ADMIN_KEY}


def check(label, condition, detail=""):
    print(f"  [{'PASS' if condition else 'FAIL'}] {label} {detail}")
    if not condition:
        failures.append(label)


def run(client):
    def enquiry(mobile, service_id, name="Test User", **extra):
        return client.post("/api/enquiries", json={
            "customer_name": name, "mobile_number": mobile, "city": "Mumbai",
            "service_id": service_id, "description": "test lead", **extra,
        })

    def dashboard(**params):
        return client.get("/api/dashboard", params=params).json()

    def provider1():
        return dashboard()["providers"][0]

    def webhook(event_id, payment_id, event_type="payment.succeeded", signature=None):
        raw = json.dumps(
            {"event_id": event_id, "payment_id": payment_id, "event_type": event_type}
        ).encode()
        return client.post("/api/webhook/payment-success", content=raw,
                           headers={"X-Webhook-Signature": signature or sign(raw)})

    def subscribe():
        return client.post("/api/subscribe", json={"provider_id": 1})

    def statuses():
        return [p["subscription_status"] for p in dashboard()["providers"]]

    check("All providers start INACTIVE", statuses() == ["INACTIVE"] * 8)

    print("1. Enquiries")
    r = enquiry("99999 00001", 1)
    check("Created (201) with 3 providers", r.status_code == 201 and len(r.json()["providers"]) == 3)
    check("Duplicate blocked (409)", enquiry("9999900001", 1).status_code == 409)
    check("Same mobile, other service (201)", enquiry("9999900001", 2).status_code == 201)
    check("Bad mobile rejected (422)", enquiry("12345", 1).status_code == 422)
    check("Blank name rejected (422)", enquiry("9999900009", 1, name="  ").status_code == 422)
    check("Unknown service rejected (422)", enquiry("9999900009", 4).status_code == 422)

    def statuses_of(response):
        return {p["notification_status"] for p in response.json()["providers"]}

    r = enquiry("9999900010", 2, simulate_email_failure=True, description="[FAIL_EMAIL]")
    check("Visitor cannot simulate email failure", statuses_of(r) == {"SENT"})
    r = client.post("/api/enquiries", headers=ADMIN, json={
        "customer_name": "Test User", "mobile_number": "9999900011", "city": "Mumbai",
        "service_id": 2, "description": "test lead", "simulate_email_failure": True,
    })
    check("Admin can simulate email failure", statuses_of(r) == {"FAILED"})

    print("2. Dashboard")
    enquiry("9999900002", 1, name="Asha Verma")
    enquiry("9999900003", 3)
    data = dashboard()
    check("8 providers in order", [p["id"] for p in data["providers"]] == list(range(1, 9)))
    check("Search is case-insensitive",
          dashboard(search="asha")["providers"][0]["pagination"]["total_matching_leads"] == 1)
    check("% is searched literally",
          dashboard(search="%")["providers"][0]["pagination"]["total_matching_leads"] == 0)
    leads = dashboard(service_id=3)["providers"][0]["leads"]
    check("Service filter", [x["service_id"] for x in leads] == [3])
    first = dashboard(page=1, page_size=2)["providers"][0]
    second = dashboard(page=2, page_size=2)["providers"][0]
    check("Pagination",
          (len(first["leads"]), len(second["leads"]), first["pagination"]["total_pages"]) == (2, 1, 2)
          and second["leads"][0]["lead_id"] not in [x["lead_id"] for x in first["leads"]])

    filtered = dashboard(service_id=3, search="no-such-lead")["providers"][0]
    check("total_leads ignores search and filter",
          (filtered["total_leads"], filtered["pagination"]["total_matching_leads"]) == (3, 0),
          filtered["total_leads"])

    print("3. Admin auth")
    check("No key (401)", client.get("/api/admin/overview").status_code == 401)
    check("Wrong key (401)",
          client.get("/api/admin/overview", headers={"X-Admin-Key": "nope"}).status_code == 401)
    r = client.get("/api/admin/overview", headers=ADMIN)
    check("Right key (200)", r.status_code == 200 and len(r.json()["providers"]) == 8)

    print("4. Subscribe")
    before = provider1()["used_quota"]
    r = subscribe()
    payment_id = r.json()["payment_id"]
    check("PENDING payment (201)", r.status_code == 201 and r.json()["status"] == "PENDING")
    check("Quota not reset", before > 0 and provider1()["used_quota"] == before)
    check("Still INACTIVE before payment", provider1()["subscription_status"] == "INACTIVE")

    print("5. Webhook")
    r = webhook("evt-1", payment_id, signature="bad")
    check("Invalid signature (401)", r.status_code == 401 and provider1()["used_quota"] == before)
    r = webhook("evt-1", payment_id)
    check("Success resets quota", r.status_code == 200 and provider1()["used_quota"] == 0)
    check("Payment activates only Provider 1", statuses() == ["ACTIVE"] + ["INACTIVE"] * 7)
    p1 = dashboard(service_id=3)["providers"][0]
    check("total_leads survives quota reset",
          (p1["used_quota"], p1["total_leads"]) == (0, before), (p1["used_quota"], p1["total_leads"]))
    enquiry("9999900004", 1)
    check("total_leads keeps counting",
          (provider1()["used_quota"], provider1()["total_leads"]) == (1, before + 1))
    r = webhook("evt-1", payment_id)
    check("Duplicate event ignored", r.json()["duplicate"] and provider1()["used_quota"] == 1)
    r = webhook("evt-2", payment_id)
    check("New event, paid payment: no reset",
          not r.json()["processed"] and provider1()["used_quota"] == 1)
    failed_id = subscribe().json()["payment_id"]
    r = webhook("evt-3", failed_id, "payment.failed")
    check("Failed payment keeps quota",
          r.json()["payment_status"] == "FAILED" and provider1()["used_quota"] == 1)
    check("Unknown payment (404)", webhook("evt-4", 999999).status_code == 404)

    race_id = subscribe().json()["payment_id"]
    with ThreadPoolExecutor(10) as executor:
        results = list(executor.map(
            lambda n: webhook("evt-race" if n < 5 else f"evt-race-{n}", race_id), range(10)))
    check("10 concurrent calls: processed once",
          all(x.status_code == 200 for x in results)
          and sum(x.json()["processed"] for x in results) == 1)

    print("6. Simulator")
    for mode, status in (("success", 200), ("failed", 200), ("duplicate", 200),
                         ("invalid_signature", 401)):
        r = client.post("/api/admin/simulate-webhook", headers=ADMIN,
                        json={"provider_id": 2, "mode": mode})
        check(f"mode={mode}", r.status_code == 200 and r.json()["http_status"] == status)
        if mode == "duplicate":
            body = r.json()
            check("first processed, second ignored",
                  body["first_attempt"]["response"]["processed"] and body["response"]["duplicate"])


if __name__ == "__main__":
    with TestClient(app) as client:  # runs the startup seed
        with SessionLocal() as db:
            existing = sum(db.scalar(select(func.count()).select_from(m))
                           for m in (Lead, Payment, PaymentEvent))
        if existing:
            sys.exit("Refusing to run: the database already has leads or payment records.")
        client.post("/api/admin/reset-demo", headers=ADMIN)  # safe: no data to lose
        try:
            run(client)
        finally:
            ok = client.post("/api/admin/reset-demo", headers=ADMIN).status_code == 200
            print("\nCleanup: demo data reset." if ok else "\nCleanup FAILED.")
    print("ALL CHECKS PASSED" if not failures else f"FAILED: {failures}")
    sys.exit(1 if failures else 0)
