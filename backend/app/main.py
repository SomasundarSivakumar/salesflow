import logging
from collections import OrderedDict
from threading import Lock
from time import monotonic

from fastapi import FastAPI, HTTPException, Request
from fastapi.encoders import jsonable_encoder
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from sqlalchemy.exc import IntegrityError

from app.api.routes import api
from app.core.config import settings

app = FastAPI(title="SalesFlow API", version="1.0")
log = logging.getLogger(__name__)
limits = OrderedDict()
guard = Lock()


@app.middleware("http")
async def rate_limit(request: Request, call_next):
    if request.method in {"POST", "PUT", "DELETE"} and request.url.path.startswith("/api/v1/"):
        size = request.headers.get("content-length", "")
        if size.isdecimal() and (len(size) > 12 or int(size) > 6 * 1024 * 1024):
            return JSONResponse({"error": {"message": "Request exceeds the size limit"}}, 413)
        key = request.client.host if request.client else "unknown"
        now = monotonic()
        with guard:
            while limits and next(iter(limits.values()))[0] <= now:
                limits.popitem(last=False)
            if key not in limits and len(limits) >= 10000:
                return JSONResponse({"error": {"message": "Try again later"}}, 429)
            expires, count = limits.get(key, (now + 60, 0))
            if count >= 90:
                return JSONResponse({"error": {"message": "Too many requests"}}, 429,
                                    headers={"Retry-After": str(max(1, int(expires - now)))})
            limits[key] = expires, count + 1
    return await call_next(request)


app.add_middleware(CORSMiddleware, allow_origins=[x.strip() for x in settings().cors_origins.split(",") if x.strip()],
                   allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
                   allow_headers=["Authorization", "Content-Type", "X-Organization-ID", "Idempotency-Key"])
app.include_router(api)


@app.get("/health")
def health():
    return {"status": "ok"}


@app.exception_handler(HTTPException)
async def request_error(request, error):
    return JSONResponse({"error": {"message": error.detail}}, error.status_code, headers=error.headers)


@app.exception_handler(RequestValidationError)
async def validation_error(request, error):
    fields = [{"field": ".".join(map(str, entry["loc"])), "message": entry["msg"]} for entry in error.errors()]
    return JSONResponse(jsonable_encoder({"error": {"message": "Check the submitted values", "fields": fields}}), 422)


@app.exception_handler(IntegrityError)
async def conflict(request, error):
    return JSONResponse({"error": {"message": "The change conflicts with an existing record or database rule"}}, 409)


@app.exception_handler(Exception)
async def unexpected_error(request, error):
    log.error("Unhandled %s on %s", type(error).__name__, request.url.path)
    return JSONResponse({"error": {"message": "The operation could not be completed"}}, 500)

