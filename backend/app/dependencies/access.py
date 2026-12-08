from functools import lru_cache
from uuid import UUID

import jwt
from fastapi import Depends, Header, HTTPException
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy import String, cast, create_engine, func, select, text

from app.core.config import postgres_url, settings
from app.models.tables import members, organizations, roles

bearer = HTTPBearer(auto_error=False)
ADMIN = {"Super Admin", "Admin"}
FINANCE = ADMIN | {"Accountant"}
SALES = ADMIN | {"Salesperson"}


@lru_cache
def engine():
    if not settings().database_url:
        raise HTTPException(503, "Database connection is not configured")
    return create_engine(postgres_url(settings().database_url), pool_pre_ping=True)


@lru_cache
def jwks(issuer):
    return jwt.PyJWKClient(f"{issuer}/.well-known/jwks.json", timeout=5)


def supabase_issuer(config):
    return config.supabase_jwt_issuer or (
        config.supabase_url.rstrip("/") + "/auth/v1" if config.supabase_url else ""
    )


def identity(credentials: HTTPAuthorizationCredentials | None = Depends(bearer)):
    config = settings()
    issuer = supabase_issuer(config)
    if not issuer:
        raise HTTPException(503, "Supabase Auth is not configured")
    if not credentials:
        raise HTTPException(401, "Sign in to continue")
    token = credentials.credentials
    try:
        algorithm = jwt.get_unverified_header(token).get("alg")
        if algorithm == "HS256" and config.supabase_legacy_jwt_secret:
            key = config.supabase_legacy_jwt_secret
        elif algorithm in {"ES256", "RS256"}:
            key = jwks(issuer).get_signing_key_from_jwt(token).key
        else:
            raise jwt.InvalidAlgorithmError()
        claims = jwt.decode(token, key, algorithms=[algorithm], issuer=issuer,
                            audience=config.supabase_jwt_audience,
                            options={"require": ["exp", "iss", "aud", "sub"]})
        if claims.get("role") != "authenticated" or claims.get("is_anonymous"):
            raise jwt.InvalidTokenError()
        return UUID(claims["sub"])
    except jwt.PyJWKClientConnectionError:
        raise HTTPException(503, "Could not reach Supabase to verify your session. Try again shortly.") from None
    except (jwt.PyJWTError, ValueError):
        raise HTTPException(401, "Invalid or expired access token") from None


def membership_query(user):
    return (select(organizations.c.id, organizations.c.name, roles.c.name.label("role"))
        .select_from(members.join(roles).join(organizations))
        .where(members.c.profile_id == user, members.c.active)
    )


def memberships(db, user):
    return db.execute(membership_query(user).order_by(organizations.c.name)).mappings().all()


def scoped_membership(db, user, organization):
    scope = func.set_config("salesflow.organization_id", cast(organizations.c.id, String), True)
    query = membership_query(user).where(organizations.c.id == organization).add_columns(scope.label("scope"))
    return db.execute(query).mappings().first()


class Tenant:
    def __init__(self, db, user, membership):
        self.db = db
        self.user = user
        self.id = membership["id"]
        self.role = membership["role"]

    def require(self, allowed):
        if self.role not in allowed:
            raise HTTPException(403, "Your role does not allow this operation")

    def lock(self):
        self.db.execute(text("SELECT pg_advisory_xact_lock(hashtextextended(:key, 0))"),
                        {"key": str(self.id)})

    def scope(self, table):
        condition = table.c.organization_id == self.id
        if "archived_at" in table.c:
            condition &= table.c.archived_at.is_(None)
        return condition

    def query(self, table):
        return select(table).where(self.scope(table))

    def find(self, table, row_id):
        row = self.db.execute(self.query(table).where(table.c.id == row_id)).mappings().first()
        if row is None:
            raise HTTPException(404, "Record not found")
        return dict(row)

    def insert(self, table, **values):
        return dict(self.db.execute(table.insert().values(organization_id=self.id, **values)
                                    .returning(*table.c)).mappings().one())

    def update(self, table, row_id, **values):
        row = self.db.execute(table.update().where(self.scope(table), table.c.id == row_id)
                              .values(**values).returning(*table.c)).mappings().first()
        if row is None:
            raise HTTPException(404, "Record not found")
        return dict(row)


def tenant(user: UUID = Depends(identity), organization: UUID | None = Header(None, alias="X-Organization-ID")):
    with engine().begin() as db:
        if organization is not None:
            membership = scoped_membership(db, user, organization)
        else:
            available = memberships(db, user)
            membership = available[0] if len(available) == 1 else None
            if membership:
                db.execute(text("SELECT set_config('salesflow.organization_id', :organization, true)"),
                           {"organization": str(membership["id"])})
        if membership is None:
            raise HTTPException(403, "Select an organization you belong to")
        yield Tenant(db, user, membership)

