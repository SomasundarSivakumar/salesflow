"""Start the local API after checking access to Supabase Auth."""

import sys

import jwt
import uvicorn

from app.core.config import settings
from app.dependencies.access import jwks, supabase_issuer
from app.main import app


def main():
    config = settings()
    issuer = supabase_issuer(config)
    if not issuer:
        sys.exit("Set SUPABASE_URL or SUPABASE_JWT_ISSUER in backend/.env.")
    if not config.supabase_legacy_jwt_secret:
        try:
            jwks(issuer).get_jwk_set()
        except jwt.PyJWKClientConnectionError:
            sys.exit("Cannot reach the Supabase signing-key endpoint. Start the backend from a terminal with outbound HTTPS access.")
        except (jwt.PyJWTError, ValueError):
            sys.exit("The Supabase signing-key endpoint did not return a valid key set. Check SUPABASE_JWT_ISSUER.")
    uvicorn.run(app, host="127.0.0.1", port=8000)


if __name__ == "__main__":
    main()
