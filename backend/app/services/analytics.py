from datetime import date, datetime, time, timedelta
from zoneinfo import ZoneInfo

from fastapi import HTTPException
from sqlalchemy import Numeric, String, cast, func, select, true

from app.core.config import settings
from app.models import tables as t
from app.services.finance import ZERO, money


def outstanding(ctx):
    balance = func.sum(t.invoices.c.total - t.invoices.c.received)
    return select(t.shops.c.id, t.shops.c.name, balance.label("amount")).select_from(
        t.invoices.join(t.shops, t.invoices.c.shop_id == t.shops.c.id)
    ).where(ctx.scope(t.invoices), t.invoices.c.total > t.invoices.c.received).group_by(
        t.shops.c.id, t.shops.c.name
    ).order_by(balance.desc())


def dashboard(ctx, start: date | None, end: date | None):
    zone = ZoneInfo(settings().app_timezone)
    today = datetime.now(zone).date()
    month = today.replace(day=1)
    start, end = start or month, end or today
    if start > end or (end - start).days > 366 or end == date.max:
        raise HTTPException(422, "Choose a valid date range of up to 367 days")

    def between(table, first, last):
        return (table.c.created_at >= datetime.combine(first, time.min, zone)) & (
            table.c.created_at < datetime.combine(last + timedelta(days=1), time.min, zone)
        )

    def sum_during(table, column, first, last):
        return func.coalesce(func.sum(column).filter(between(table, first, last)), 0)

    def money_text(column, name):
        return cast(column, String).label(name)

    def packed(query):
        # SQL numeric values are projected as strings before encoding JSON.
        records = query.subquery()
        return select(func.jsonb_agg(func.to_jsonb(records.table_valued()))).scalar_subquery()

    def recent(table):
        columns = [money_text(column, column.name) if isinstance(column.type, Numeric) else column
                   for column in table.c if column.name not in {"request_hash", "idempotency_key"}]
        return packed(ctx.query(table).with_only_columns(*columns)
                      .order_by(table.c.created_at.desc(), table.c.id).limit(5))

    order_summary = select(
        sum_during(t.orders, t.orders.c.total, today, today).label("today_sales"),
        func.count().filter(between(t.orders, today, today)).label("today_orders"),
        sum_during(t.orders, t.orders.c.total - t.orders.c.initial_payment, today, today).label("today_credit_sales"),
        sum_during(t.orders, t.orders.c.total, month, today).label("monthly_revenue"),
        sum_during(t.orders, t.orders.c.total, start, end).label("range_sales"),
    ).where(ctx.scope(t.orders), between(t.orders, min(month, start), max(today, end))).subquery()
    payment_summary = select(
        sum_during(t.payments, t.payments.c.amount, today, today).label("today_collections"),
        sum_during(t.payments, t.payments.c.amount, start, end).label("range_collections"),
    ).where(ctx.scope(t.payments), between(t.payments, min(today, start), max(today, end))).subquery()
    balances = outstanding(ctx).cte("balances")
    quantity = func.sum(t.order_items.c.quantity)
    best = select(t.order_items.c.product_id, t.order_items.c.name, money_text(quantity, "quantity")).select_from(
        t.order_items.join(t.orders, t.order_items.c.order_id == t.orders.c.id)
    ).where(ctx.scope(t.order_items), ctx.scope(t.orders), between(t.orders, start, end)).group_by(
        t.order_items.c.product_id, t.order_items.c.name
    ).order_by(quantity.desc(), t.order_items.c.product_id).limit(8)
    day = func.date(func.timezone(settings().app_timezone, t.orders.c.created_at))
    trend = select(day.label("day"), money_text(func.sum(t.orders.c.total), "revenue")).where(
        ctx.scope(t.orders), between(t.orders, start, end)
    ).group_by(day).order_by(day)
    target = select(t.targets.c.amount).where(ctx.scope(t.targets), t.targets.c.day == today).scalar_subquery()
    query = select(
        *order_summary.c, *payment_summary.c,
        func.coalesce(target, 0).label("daily_target"),
        select(func.coalesce(func.sum(balances.c.amount), 0)).scalar_subquery().label("outstanding"),
        packed(select(balances.c.id, balances.c.name, money_text(balances.c.amount, "amount"))
               .order_by(balances.c.amount.desc(), balances.c.id).limit(8)).label("shop_balances"),
        packed(best).label("top_products"),
        packed(trend).label("trend"),
        packed(ctx.query(t.products).with_only_columns(
            t.products.c.id, t.products.c.name, money_text(t.products.c.stock, "stock")
        ).where(t.products.c.stock <= t.products.c.low_stock)
               .order_by(t.products.c.stock, t.products.c.id).limit(8)).label("low_stock"),
        recent(t.orders).label("recent_orders"),
        (recent(t.payments) if ctx.role != "Salesperson" else select(None).scalar_subquery())
        .label("recent_payments"),
    ).select_from(order_summary.join(payment_summary, true()))
    summary = dict(ctx.db.execute(query).mappings().one())
    target = summary["daily_target"]
    sales = summary["today_sales"]
    for field in ("shop_balances", "top_products", "trend", "low_stock", "recent_orders", "recent_payments"):
        summary[field] = summary[field] or []
    return {
        **summary, "today": today, "start": start, "end": end,
        "target_achievement": money(sales / target * 100) if target else ZERO,
        "remaining_target": max(target - sales, ZERO),
    }

