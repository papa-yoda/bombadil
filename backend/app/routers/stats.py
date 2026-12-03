from __future__ import annotations

import sqlite3
from datetime import date, datetime, timedelta

from fastapi import APIRouter, Depends, Query

from app.database import get_db

router = APIRouter(prefix="/api/stats", tags=["stats"])


@router.get("/overview")
def stats_overview(conn: sqlite3.Connection = Depends(get_db)):
    total = conn.execute("SELECT COUNT(*) FROM books").fetchone()[0]
    total_pages = conn.execute(
        "SELECT COALESCE(SUM(pages), 0) FROM reading_log"
    ).fetchone()[0]
    total_finished = conn.execute(
        "SELECT COUNT(*) FROM books WHERE status = 'Finished'"
    ).fetchone()[0]
    avg_rating_row = conn.execute(
        "SELECT AVG(rating) FROM books WHERE rating IS NOT NULL"
    ).fetchone()
    avg_rating = round(avg_rating_row[0], 2) if avg_rating_row[0] else None

    status_rows = conn.execute(
        "SELECT status, COUNT(*) as cnt FROM books GROUP BY status"
    ).fetchall()
    by_status = {r["status"]: r["cnt"] for r in status_rows}

    return {
        "total": total,
        "by_status": by_status,
        "total_pages": total_pages,
        "total_finished": total_finished,
        "avg_rating": avg_rating,
    }


@router.get("/by-month")
def stats_by_month(conn: sqlite3.Connection = Depends(get_db)):
    rows = conn.execute(
        """SELECT
               strftime('%Y-%m', date) AS month,
               COALESCE(SUM(pages), 0) AS pages
           FROM reading_log
           GROUP BY month
           ORDER BY month"""
    ).fetchall()

    # Also get books finished per month
    book_rows = conn.execute(
        """SELECT
               strftime('%Y-%m', date_finished) AS month,
               COUNT(*) AS books
           FROM books
           WHERE date_finished IS NOT NULL AND status = 'Finished'
           GROUP BY month"""
    ).fetchall()
    books_map = {r["month"]: r["books"] for r in book_rows}

    return [
        {"month": r["month"], "pages": r["pages"], "books": books_map.get(r["month"], 0)}
        for r in rows
    ]


def _date_range(range_param: str) -> tuple[str | None, str | None]:
    today = date.today()
    if range_param == "current_year":
        return f"{today.year}-01-01", None
    elif range_param == "previous_year":
        return f"{today.year - 1}-01-01", f"{today.year - 1}-12-31"
    elif range_param == "trailing_1y":
        start = today - timedelta(days=365)
        return start.isoformat(), None
    return None, None  # "all"


def _group_expr(resolution: str) -> str:
    if resolution == "day":
        return "date"
    elif resolution == "week":
        return "strftime('%Y-W%W', date)"
    return "strftime('%Y-%m', date)"


def _books_group_expr(resolution: str) -> str:
    if resolution == "day":
        return "date_finished"
    elif resolution == "week":
        return "strftime('%Y-W%W', date_finished)"
    return "strftime('%Y-%m', date_finished)"


def _fill_gaps(data: list[dict], resolution: str, start_date: str | None, end_date: str | None) -> list[dict]:
    """Fill in missing periods with zero values."""
    if not data:
        return data

    existing = {d["period"]: d for d in data}

    if resolution == "day":
        first = datetime.fromisoformat(start_date or data[0]["period"]).date()
        last_entry = data[-1]["period"] if data else None
        last = datetime.fromisoformat(end_date or last_entry or date.today().isoformat()).date()
        if last > date.today():
            last = date.today()
        result = []
        cur = first
        while cur <= last:
            key = cur.isoformat()
            result.append(existing.get(key, {"period": key, "pages": 0, "books": 0}))
            cur += timedelta(days=1)
        return result

    elif resolution == "week":
        # Don't fill gaps for weeks - just return sorted data
        return sorted(data, key=lambda d: d["period"])

    else:  # month
        first_str = start_date or data[0]["period"]
        first = datetime.fromisoformat(first_str[:7] + "-01").date()
        last_str = end_date or (data[-1]["period"] if data else date.today().isoformat()[:7])
        last = datetime.fromisoformat(last_str[:7] + "-01").date()
        if last > date.today().replace(day=1):
            last = date.today().replace(day=1)
        result = []
        cur = first
        while cur <= last:
            key = f"{cur.year}-{cur.month:02d}"
            result.append(existing.get(key, {"period": key, "pages": 0, "books": 0}))
            if cur.month == 12:
                cur = cur.replace(year=cur.year + 1, month=1)
            else:
                cur = cur.replace(month=cur.month + 1)
        return result


@router.get("/reading-activity")
def reading_activity(
    resolution: str = Query("month", pattern="^(day|week|month)$"),
    time_range: str = Query("all", alias="range", pattern="^(current_year|previous_year|trailing_1y|all)$"),
    include_book_ids: bool = Query(False),
    conn: sqlite3.Connection = Depends(get_db),
):
    start_date, end_date = _date_range(time_range)
    group = _group_expr(resolution)
    books_group = _books_group_expr(resolution)

    # Build WHERE clause for reading_log
    where = "1=1"
    params: list = []
    if start_date:
        where += " AND date >= ?"
        params.append(start_date)
    if end_date:
        where += " AND date <= ?"
        params.append(end_date)

    rows = conn.execute(
        f"SELECT {group} AS period, COALESCE(SUM(pages), 0) AS pages FROM reading_log WHERE {where} GROUP BY period ORDER BY period",
        params,
    ).fetchall()

    pages_map = {r["period"]: r["pages"] for r in rows}

    # Books finished in same period
    bwhere = "date_finished IS NOT NULL AND status = 'Finished'"
    bparams: list = []
    if start_date:
        bwhere += " AND date_finished >= ?"
        bparams.append(start_date)
    if end_date:
        bwhere += " AND date_finished <= ?"
        bparams.append(end_date)

    book_ids_column = ", GROUP_CONCAT(id) AS book_ids" if include_book_ids else ""
    book_rows = conn.execute(
        f"SELECT {books_group} AS period, COUNT(*) AS books{book_ids_column} "
        f"FROM books WHERE {bwhere} GROUP BY period ORDER BY period",
        bparams,
    ).fetchall()
    books_map = {r["period"]: r["books"] for r in book_rows}

    # Merge all periods
    all_periods = sorted(set(list(pages_map.keys()) + list(books_map.keys())))
    result = [
        {"period": p, "pages": pages_map.get(p, 0), "books": books_map.get(p, 0)}
        for p in all_periods
    ]

    result = _fill_gaps(result, resolution, start_date, end_date)
    if include_book_ids:
        book_ids_by_period = {
            row["period"]: [int(book_id) for book_id in row["book_ids"].split(",")]
            for row in book_rows
        }
        for entry in result:
            entry["book_ids"] = book_ids_by_period.get(entry["period"], [])
    return result


@router.get("/by-genre")
def stats_by_genre(conn: sqlite3.Connection = Depends(get_db)):
    rows = conn.execute(
        """SELECT g.name AS genre, COUNT(*) AS count
           FROM book_genres bg
           JOIN genres g ON g.id = bg.genre_id
           GROUP BY g.name
           ORDER BY count DESC"""
    ).fetchall()
    return [dict(r) for r in rows]


@router.get("/by-year")
def stats_by_year(conn: sqlite3.Connection = Depends(get_db)):
    rows = conn.execute(
        """SELECT year_published AS year, COUNT(*) AS count
           FROM books
           WHERE year_published IS NOT NULL
           GROUP BY year_published
           ORDER BY year_published"""
    ).fetchall()
    return [dict(r) for r in rows]


@router.get("/reading-pace")
def stats_reading_pace(conn: sqlite3.Connection = Depends(get_db)):
    rows = conn.execute(
        """SELECT title,
               CAST(julianday(date_finished) - julianday(date_started) AS INTEGER) AS days
           FROM books
           WHERE date_started IS NOT NULL
             AND date_finished IS NOT NULL
             AND status = 'Finished'
             AND julianday(date_finished) > julianday(date_started)"""
    ).fetchall()

    if not rows:
        return {"avg_days_to_finish": None, "fastest_book": None, "slowest_book": None}

    data = [(r["title"], r["days"]) for r in rows]
    avg = round(sum(d for _, d in data) / len(data), 1)
    fastest = min(data, key=lambda x: x[1])
    slowest = max(data, key=lambda x: x[1])

    return {
        "avg_days_to_finish": avg,
        "fastest_book": fastest[0],
        "fastest_days": fastest[1],
        "slowest_book": slowest[0],
        "slowest_days": slowest[1],
        "books_with_dates": len(data),
    }


@router.get("/rating-distribution")
def stats_rating_distribution(conn: sqlite3.Connection = Depends(get_db)):
    rows = conn.execute(
        """SELECT rating, COUNT(*) AS count
           FROM books
           WHERE rating IS NOT NULL
           GROUP BY rating
           ORDER BY rating"""
    ).fetchall()
    result = {i: 0 for i in range(1, 6)}
    for r in rows:
        result[r["rating"]] = r["count"]
    return [{"rating": k, "count": v} for k, v in result.items()]
