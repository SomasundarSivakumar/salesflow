from datetime import date, datetime
from decimal import Decimal
from typing import Annotated, Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, StrictBool, StringConstraints

Money = Annotated[Decimal, Field(ge=0, max_digits=16, decimal_places=2)]
PositiveMoney = Annotated[Decimal, Field(gt=0, max_digits=16, decimal_places=2)]
Quantity = Annotated[Decimal, Field(gt=0, max_digits=12, decimal_places=3)]
Name = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)]
Address = Annotated[str, StringConstraints(max_length=1000)]
GSTIN = Annotated[str, StringConstraints(pattern=r"^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][A-Z0-9]Z[A-Z0-9]$")]
Method = Literal["cash", "upi", "bank", "card", "cheque"]


class Input(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)


class Category(Input):
    name: Name


class Tax(Category):
    rate: Annotated[Decimal, Field(ge=0, le=100, decimal_places=4)]


class Product(Category):
    sku: Annotated[str, StringConstraints(min_length=1, max_length=80)]
    hsn: Annotated[str, StringConstraints(max_length=20)] = ""
    category_id: UUID | None = None
    tax_rate_id: UUID
    price: Money
    cost: Money = Decimal(0)
    low_stock: Annotated[Decimal, Field(ge=0, max_digits=12, decimal_places=3)] = Decimal(0)


class NewProduct(Product):
    opening_stock: Annotated[Decimal, Field(ge=0, max_digits=12, decimal_places=3)] = Decimal(0)


class Shop(Category):
    address: Address
    gstin: GSTIN | None = None
    phone: Annotated[str, StringConstraints(max_length=40)] | None = None


class Price(Input):
    shop_id: UUID
    product_id: UUID
    price: Money


class Item(Input):
    product_id: UUID
    quantity: Quantity
    discount: Money = Decimal(0)


class OrderDelivery(Input):
    delivered: StrictBool


class Order(Input):
    shop_id: UUID
    items: list[Item] = Field(min_length=1, max_length=100)
    initial_payment: Money = Decimal(0)
    method: Method = "cash"


class OrderEdit(Input):
    items: list[Item] = Field(min_length=1, max_length=100)
    version: datetime


class Payment(Input):
    invoice_id: UUID
    amount: PositiveMoney
    method: Method


class ShopCollection(Input):
    shop_id: UUID
    amount: PositiveMoney
    method: Method


class Adjustment(Input):
    product_id: UUID
    quantity: Annotated[Decimal, Field(max_digits=12, decimal_places=3)]
    reason: Name


class Target(Input):
    day: date
    amount: PositiveMoney


class Company(Category):
    address: Address
    gstin: GSTIN | None = None
    upi_id: Annotated[str, StringConstraints(max_length=100, pattern=r"^[\w.\-]+@[\w.\-]+$")] | None = None


class Member(Input):
    user_id: UUID
    role: Literal["Admin", "Salesperson", "Accountant"]
    active: bool = True

