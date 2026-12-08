from decimal import Decimal

import pytest
from fastapi import HTTPException

from app.schemas.inputs import Order
from app.services.finance import line_total


def test_line_rounds_in_decimal_after_discount():
    assert line_total(Decimal("10.01"), Decimal("2.5"), Decimal("0.02"), Decimal("18")) == (
        Decimal("25.03"), Decimal("4.50"), Decimal("29.51")
    )


def test_over_discount_is_rejected():
    with pytest.raises(HTTPException) as error:
        line_total(Decimal("10"), Decimal("1"), Decimal("11"), Decimal("18"))
    assert error.value.status_code == 422


def test_order_schema_rejects_client_price_and_organization():
    from pydantic import ValidationError
    from uuid import uuid4

    with pytest.raises(ValidationError):
        Order.model_validate({
            "shop_id": str(uuid4()), "organization_id": str(uuid4()),
            "items": [{"product_id": str(uuid4()), "quantity": "1", "unit_price": "1.00"}],
        })

