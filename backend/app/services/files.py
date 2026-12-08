import re
from functools import lru_cache
from io import BytesIO
from urllib.parse import urlencode
from uuid import uuid4
from xml.sax.saxutils import escape
from zoneinfo import ZoneInfo

from fastapi import HTTPException
from openpyxl import Workbook
from PIL import Image, UnidentifiedImageError
from reportlab.graphics.barcode import createBarcodeDrawing
from reportlab.lib import colors
from reportlab.lib.enums import TA_RIGHT
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from reportlab.lib.units import mm
from reportlab.lib.utils import ImageReader
from reportlab.platypus import KeepTogether, Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle
from reportlab.platypus import Image as PDFImage
from storage3 import SyncStorageClient
from supabase import create_client

from app.core.config import settings
from app.models import tables as t
from app.services.finance import money


@lru_cache
def storage():
    conf = settings()
    if not conf.supabase_url or not (conf.supabase_secret_key or conf.supabase_service_role_key):
        raise HTTPException(503, "Private storage is not configured")
    if conf.supabase_secret_key:
        return SyncStorageClient(
            conf.supabase_url.rstrip("/") + "/storage/v1/",
            {"apikey": conf.supabase_secret_key},
        )
    return create_client(conf.supabase_url, conf.supabase_service_role_key).storage


def put(bucket, path, content, mime):
    storage().from_(bucket).upload(path, content, {"content-type": mime})
    return signed(bucket, path)


def signed(bucket, path):
    return storage().from_(bucket).create_signed_url(path, 300)["signedURL"]


def invoice_filename(invoice, paper):
    shop = invoice["shop_snapshot"].get("name", "")
    shop = re.sub(r'[<>:"/\\|?*&\s\x00-\x1f]+', "-", shop).strip("._-")[:72] or "Shop"
    return f"{shop}-{invoice['number']}-{paper}.pdf"


def image_upload(bucket, ctx, file):
    content = file.file.read(5_242_881)
    if len(content) > 5_242_880:
        raise HTTPException(413, "Image size limit is 5 MiB")
    try:
        with Image.open(BytesIO(content)) as image:
            mime = {"JPEG": "image/jpeg", "PNG": "image/png", "WEBP": "image/webp"}.get(image.format)
            if mime is None or image.width * image.height > 20_000_000:
                raise ValueError()
            image.load()
            clean = BytesIO()
            image.convert("RGBA" if mime == "image/png" else "RGB").save(clean, format=image.format)
    except (OSError, UnidentifiedImageError, ValueError, Image.DecompressionBombError):
        raise HTTPException(422, "Upload a valid JPEG, PNG, or WebP image") from None
    if clean.tell() > 5_242_880:
        raise HTTPException(413, "Processed image exceeds 5 MiB")
    path = f"{ctx.id}/{uuid4().hex}.{mime.split('/')[1]}"
    return path, put(bucket, path, clean.getvalue(), mime)


def invoice_pdf(ctx, invoice, paper):
    thermal = paper == "thermal"
    width = 80 * mm if thermal else A4[0]
    margin = 11 if thermal else 35
    bottom = 25 if thermal else 39
    frame = width - 2 * margin - 12
    rows = ctx.db.execute(ctx.query(t.invoice_items).where(t.invoice_items.c.invoice_id == invoice["id"])
                          .order_by(t.invoice_items.c.created_at, t.invoice_items.c.id)).mappings()
    shop, company = invoice["shop_snapshot"], invoice["company_snapshot"]
    ink = colors.HexColor("#21172f") if not thermal else colors.black
    accent = colors.HexColor("#503775") if not thermal else colors.black
    muted = colors.HexColor("#60546d") if not thermal else colors.HexColor("#333333")
    pale = colors.HexColor("#f0eaf7") if not thermal else colors.HexColor("#eeeeee")
    stripe = colors.HexColor("#f8f5fb") if not thermal else colors.white
    rule = colors.HexColor("#ded5e9") if not thermal else colors.HexColor("#c7c7c7")
    base = 9 if thermal else 11
    styles = {
        "body": ParagraphStyle("InvoiceBody", fontSize=base, leading=base + 4, textColor=ink),
        "small": ParagraphStyle("InvoiceSmall", fontSize=base - 1, leading=base + 2, textColor=muted),
        "label": ParagraphStyle("InvoiceLabel", fontName="Helvetica-Bold", fontSize=base - 1,
                                leading=base + 2, textColor=accent),
        "bold": ParagraphStyle("InvoiceBold", fontName="Helvetica-Bold", fontSize=base, leading=base + 4, textColor=ink),
        "company": ParagraphStyle("InvoiceCompany", fontName="Helvetica-Bold", fontSize=13 if thermal else 18,
                                  leading=16 if thermal else 22, textColor=ink),
        "title": ParagraphStyle("InvoiceTitle", fontName="Helvetica-Bold", fontSize=16 if thermal else 28,
                                leading=20 if thermal else 33, textColor=accent),
        "white": ParagraphStyle("InvoiceWhite", fontName="Helvetica-Bold", fontSize=base - 1,
                                leading=base + 2, textColor=colors.white),
        "due": ParagraphStyle("InvoiceDue", fontName="Helvetica-Bold", fontSize=12 if thermal else 16,
                              leading=16 if thermal else 20, textColor=accent),
    }
    styles.update({f"{key}-right": ParagraphStyle(f"{key}Right", parent=style, alignment=TA_RIGHT)
                   for key, style in tuple(styles.items())})

    def line(value, style="body"):
        return Paragraph(escape(str(value)).replace("\n", "<br/>"), styles[style])

    def number(value):
        whole, fraction = f"{value:.2f}".split(".")
        prefix = "-" if whole.startswith("-") else ""
        digits = whole.lstrip("-")
        tail = digits[-3:]
        head = digits[:-3]
        groups = []
        while head:
            groups.append(head[-2:])
            head = head[:-2]
        return prefix + ",".join([*reversed(groups), tail]) + "." + fraction

    def currency(value):
        return f"INR {number(value)}"

    def grid(data, widths, padding, commands=(), repeat_rows=0):
        table = Table(data, colWidths=widths, repeatRows=repeat_rows, hAlign="LEFT")
        table.setStyle(TableStyle([
            ("VALIGN", (0, 0), (-1, -1), "TOP"),
            ("LEFTPADDING", (0, 0), (-1, -1), padding),
            ("RIGHTPADDING", (0, 0), (-1, -1), padding),
            ("TOPPADDING", (0, 0), (-1, -1), padding),
            ("BOTTOMPADDING", (0, 0), (-1, -1), padding),
            *commands,
        ]))
        return table

    def party(details, heading="bold"):
        return [line(details["name"], heading), line(details["address"], "small"),
                line(f"GSTIN {details['gstin']}" if details.get("gstin") else "GSTIN not provided", "small")]

    balance = invoice["total"] - invoice["received"]
    status = "PAID" if not balance else "PART PAID" if invoice["received"] else "UNPAID"
    issue_date = invoice["created_at"].astimezone(ZoneInfo(settings().app_timezone)).strftime("%d %b %Y")
    seller = party(company, "company")
    if company.get("logo_path"):
        logo = storage().from_("company-logos").download(company["logo_path"])
        w, h = ImageReader(BytesIO(logo)).getSize()
        ratio = min((76 if thermal else 108) / w, (30 if thermal else 42) / h)
        seller = [PDFImage(BytesIO(logo), w * ratio, h * ratio, hAlign="LEFT"), Spacer(1, 5), *seller]

    info = [
        line("TAX INVOICE", "title" if thermal else "title-right"),
        line(invoice["number"], "bold" if thermal else "bold-right"),
        line(f"Issued {issue_date}", "small" if thermal else "small-right"),
        line(status, "label" if thermal else "label-right"),
    ]
    buyer = [line("BILL TO", "label"), Spacer(1, 3), *party(shop)]
    if thermal:
        header = grid([[info], [seller], [buyer]], [frame], 7,
                      [("LINEBELOW", (0, 0), (-1, -2), .5, rule)])
        headings = ["Item", "Qty / price", "Total"]
        widths = (.44, .26, .30)
    else:
        header = grid([[seller, info], [buyer, ""]], [frame * .56, frame * .44], 12, [
            ("LINEABOVE", (0, 0), (-1, 0), 3, accent),
            ("SPAN", (0, 1), (-1, 1)),
            ("BACKGROUND", (0, 1), (-1, 1), pale),
        ])
        headings = ["Product / HSN", "Qty", "Unit price", "Discount", "GST", "Total"]
        widths = (.30, .085, .155, .135, .145, .18)

    entries = [[line(label, "white" if index == 0 else "white-right") for index, label in enumerate(headings)]]
    for item in rows:
        name = [line(item["name"], "bold"), line(f"HSN {item['hsn'] or '-'}", "small")]
        quantity = format(item["quantity"], "f").rstrip("0").rstrip(".") if item["quantity"].as_tuple().exponent < 0 else str(item["quantity"])
        rate = format(item["tax_rate"].normalize(), "f")
        if thermal:
            name.extend([line(f"Discount {number(item['discount'])}", "small"),
                         line(f"GST {number(item['tax'])} ({rate}%)", "small")])
            entries.append([name, [line(quantity, "body-right"), line(number(item["unit_price"]), "small-right")],
                            line(number(item["total"]), "bold-right")])
        else:
            entries.append([name, line(quantity, "body-right"), line(number(item["unit_price"]), "body-right"),
                            line(number(item["discount"]), "body-right"),
                            [line(number(item["tax"]), "body-right"), line(f"{rate}%", "small-right")],
                            line(number(item["total"]), "bold-right")])

    items_table = grid(entries, [frame * fraction for fraction in widths], 5 if thermal else 8, [
        ("BACKGROUND", (0, 0), (-1, 0), accent),
        ("ROWBACKGROUNDS", (0, 1), (-1, -1), [colors.white, stripe]),
        ("LINEBELOW", (0, 0), (-1, -1), .4, rule),
    ], repeat_rows=1)

    totals = [
        ("Subtotal", invoice["subtotal"]),
        ("Discount", invoice["discount"]),
    ]
    if company.get("gstin") and shop.get("gstin"):
        if company["gstin"][:2] == shop["gstin"][:2]:
            central = money(invoice["tax"] / 2)
            totals.extend([("CGST", central), ("SGST", invoice["tax"] - central)])
        else:
            totals.append(("IGST", invoice["tax"]))
    else:
        totals.append(("GST", invoice["tax"]))
    totals.extend([("Grand total", invoice["total"]), ("Amount received", invoice["received"])])
    values = [[line(label, "bold" if label == "Grand total" else "body"),
               line(currency(value), "bold-right" if label == "Grand total" else "body-right")] for label, value in totals]
    values.append([line("Amount due", "due"), line(currency(balance), "due-right")])
    summary_width = frame if thermal else frame * .59
    summary = grid(values, [summary_width * .44, summary_width * .56], 5 if thermal else 8, [
        ("LINEABOVE", (0, -3), (-1, -3), .5, rule),
        ("BACKGROUND", (0, -1), (-1, -1), pale),
        ("LINEABOVE", (0, -1), (-1, -1), .8, accent),
    ])
    payment = []
    if company.get("upi_id") and balance > 0:
        link = "upi://pay?" + urlencode(dict(pa=company["upi_id"], pn=company["name"], am=str(balance), cu="INR"))
        qr = createBarcodeDrawing("QR", value=link, width=78, height=78)
        qr.hAlign = "LEFT"
        payment = [line("PAY BY UPI", "label"), qr, line(company["upi_id"], "small")]
    if thermal:
        closing = [summary, *([Spacer(1, 10), *payment] if payment else [])]
    else:
        closing = [grid([[payment or "", summary]], [frame - summary_width, summary_width], 0)]
    content = [header, Spacer(1, 10 if thermal else 21), items_table,
               Spacer(1, 10 if thermal else 18), KeepTogether(closing)]

    def footer(canvas, doc):
        canvas.saveState()
        y = 15 if thermal else 24
        left, right = margin + 6, width - margin - 6
        canvas.setStrokeColor(rule)
        canvas.line(left, y + 8, right, y + 8)
        canvas.setFont("Helvetica", 7 if thermal else 9)
        canvas.setFillColor(muted)
        canvas.drawString(left, y, invoice["number"])
        canvas.drawRightString(right, y, f"Page {doc.page}")
        canvas.restoreState()

    page_size = A4
    if thermal:
        content_height = sum(flowable.wrap(frame, 720)[1] for flowable in content[:-1])
        closing_height = sum(flowable.wrap(frame, 720)[1] for flowable in closing)
        page_size = width, min(740, max(250, content_height + closing_height + margin + bottom + 16))
    output = BytesIO()
    SimpleDocTemplate(output, pagesize=page_size, leftMargin=margin, rightMargin=margin,
                      topMargin=margin, bottomMargin=bottom).build(content, onFirstPage=footer, onLaterPages=footer)
    return output.getvalue()


def payment_pdf(payment, invoice, company, allocations=()):
    output = BytesIO()
    styles = getSampleStyleSheet()
    fields = [
        company["name"], f"Receipt {payment['id']}",
        f"Shop {invoice['shop_snapshot']['name']}", f"Payment method {payment['method']}",
        f"Received INR {payment['amount']:,.2f}",
        str(payment["created_at"].astimezone(ZoneInfo(settings().app_timezone)).date()),
    ]
    if len(allocations) > 1:
        fields.extend(f"Invoice {row['number']} — INR {row['applied_amount']:,.2f}" for row in allocations)
    else:
        fields.insert(2, f"Invoice {invoice['number']}")
    SimpleDocTemplate(output, pagesize=A4).build([
        Paragraph("Payment receipt", styles["Heading1"]),
        *(Paragraph(escape(value), styles["BodyText"]) for value in fields),
    ])
    return output.getvalue()


def export_orders(rows):
    workbook = Workbook(write_only=True)
    sheet = workbook.create_sheet("Orders")
    sheet.append(["Order ID", "Shop ID", "Created", "Revenue INR", "GST INR", "Estimated profit INR"])
    for row in rows:
        sheet.append([str(row["id"]), str(row["shop_id"]), row["created_at"].isoformat(),
                      str(row["total"]), str(row["tax"]), str(row["estimated_profit"])])
    output = BytesIO()
    workbook.save(output)
    return output.getvalue()

