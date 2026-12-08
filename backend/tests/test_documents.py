from datetime import datetime, timezone
from decimal import Decimal
from io import BytesIO
from uuid import uuid4

from openpyxl import load_workbook

from app.services.files import export_orders, invoice_filename, invoice_pdf, payment_pdf


class InvoiceRows:
    @property
    def db(self):
        return self

    def where(self, *filters):
        return self

    def order_by(self, *fields):
        return self

    def mappings(self):
        return [{
            "name": "Clay brick", "hsn": "6904", "quantity": Decimal("5"), "unit_price": Decimal("20"),
            "discount": Decimal("0"), "tax_rate": Decimal("18"), "tax": Decimal("18"), "total": Decimal("118"),
        }]

    def query(self, table):
        return self

    def execute(self, statement):
        return self


def test_invoice_filename_uses_shop_and_invoice_number():
    invoice = {"shop_snapshot": {"name": "A&B / Main Shop"}, "number": "SF-001"}
    assert invoice_filename(invoice, "a4") == "A-B-Main-Shop-SF-001-a4.pdf"
    invoice["shop_snapshot"]["name"] = "தமிழ் கடை"
    assert invoice_filename(invoice, "thermal") == "தமிழ்-கடை-SF-001-thermal.pdf"


def test_invoice_formats_and_payment_receipt():
    company = {"name": "Trading & Co", "address": "Chennai", "gstin": "33ABCDE1234F1Z5", "upi_id": "pay@example"}
    now = datetime.now(timezone.utc)
    invoice = {
        "id": uuid4(), "number": "SF-TEST", "shop_snapshot": company, "company_snapshot": company,
        "created_at": now, "subtotal": Decimal(100), "discount": Decimal(0), "tax": Decimal(18),
        "total": Decimal(118), "received": Decimal(59),
    }
    for paper in ("a4", "thermal"):
        assert invoice_pdf(InvoiceRows(), invoice, paper).startswith(b"%PDF-")
    payment = {"id": uuid4(), "method": "cash", "created_at": now, "amount": Decimal(59)}
    assert payment_pdf(payment, invoice, company).startswith(b"%PDF-")


def test_report_contains_order_totals():
    order = {
        "id": uuid4(), "shop_id": uuid4(), "created_at": datetime.now(timezone.utc),
        "total": Decimal("118.00"), "tax": Decimal("18.00"), "estimated_profit": Decimal("25.00"),
    }
    workbook = load_workbook(BytesIO(export_orders([order])), read_only=True)
    assert list(workbook["Orders"].values)[1][-3:] == ("118.00", "18.00", "25.00")
    workbook.close()

