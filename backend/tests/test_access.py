import os
from contextlib import contextmanager
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import text

from app.dependencies import access
from app.main import app


def test_health_and_openapi():
    client = TestClient(app)
    assert client.get("/health").json() == {"status": "ok"}
    spec = client.get("/openapi.json").json()
    assert "/api/v1/orders" in spec["paths"]
    create_product = spec["paths"]["/api/v1/products"]["post"]["requestBody"]
    assert create_product["content"]["application/json"]["schema"]["$ref"].endswith("/NewProduct")
    assert "opening_stock" in spec["components"]["schemas"]["NewProduct"]["properties"]


def test_cross_organization_header_is_rejected(monkeypatch):
    own, other, user = uuid4(), uuid4(), uuid4()

    class StubEngine:
        @contextmanager
        def begin(self):
            yield None

    monkeypatch.setattr(access, "engine", StubEngine)
    monkeypatch.setattr(access, "scoped_membership",
                        lambda db, user, organization: {"id": own, "role": "Admin"} if organization == own else None)
    app.dependency_overrides[access.identity] = lambda: user
    try:
        response = TestClient(app).get("/api/v1/products", headers={"X-Organization-ID": str(other)})
        assert response.status_code == 403
    finally:
        app.dependency_overrides.clear()


@pytest.mark.skipif(not os.getenv("SALESFLOW_TEST_ORG_ID"), reason="Requires a migrated Supabase test organization")
def test_runtime_sql_role_cannot_read_another_tenant():
    current = os.environ["SALESFLOW_TEST_ORG_ID"]
    decoy = str(uuid4())
    with access.engine().begin() as db:
        role = db.execute(text("SELECT rolbypassrls, rolsuper FROM pg_roles WHERE rolname = current_user")).one()
        assert not any(role)
        db.execute(text("SELECT set_config('salesflow.organization_id', :tenant, true)"), {"tenant": current})
        row_id = db.execute(text("INSERT INTO categories(organization_id, name) VALUES (:tenant, :name) RETURNING id"),
                            {"tenant": current, "name": "Isolation check " + str(uuid4())}).scalar_one()
        db.execute(text("SELECT set_config('salesflow.organization_id', :tenant, true)"), {"tenant": decoy})
        assert db.execute(text("SELECT id FROM categories WHERE id = :id"), {"id": row_id}).first() is None
        db.rollback()

