#!/usr/bin/env python3
"""Option A Step 1: Waste Audit API & cockpit summary extension tests.

Run: python3 tests/test_waste_audit.py
"""
from __future__ import annotations

import contextlib
import json
import math
import os
import sqlite3
import sys
import tempfile
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path
from unittest import mock

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
for _p in (ROOT, os.path.join(ROOT, "adsdesk"), os.path.join(ROOT, "engine")):
    if _p not in sys.path:
        sys.path.insert(0, _p)

CST = timezone(timedelta(hours=8))


def _iso(dt: datetime) -> str:
    return dt.isoformat(timespec="seconds")


def _make_mem_db() -> sqlite3.Connection:
    """Create an in-memory SQLite DB with full ingest + engine + adsdesk schemas."""
    conn = sqlite3.connect(":memory:")
    conn.row_factory = sqlite3.Row
    for rel in ("ingest/schema.sql", "engine/schema_v2.sql", "adsdesk/api/schema.sql"):
        sql_text = (Path(ROOT) / rel).read_text(encoding="utf-8")
        # Strip PRAGMA journal_mode = WAL for :memory:
        lines = [ln for ln in sql_text.splitlines() if "journal_mode" not in ln.lower()]
        conn.executescript("\n".join(lines))
    import api.migrate as migrate
    for table, col, decl in migrate.ALTERS:
        have = {r["name"] for r in conn.execute(f"pragma table_info({table})")}
        if col not in have:
            conn.execute(f"alter table {table} add column {col} {decl}")
    conn.commit()
    return conn


def _add_campaign_day(
    conn: sqlite3.Connection,
    *,
    report_date: str,
    campaign_id: str,
    campaign_name: str,
    portfolio_name: str | None,
    impressions: int = 1000,
    clicks: int = 20,
    cost: float = 20.0,
    orders: int = 1,
    sales: float = 100.0,
) -> None:
    acos = round(cost / sales, 4) if sales else 0.0  # mimics Jijia quirk (0.0 when no sales)
    conn.execute(
        """INSERT INTO fact_campaign_daily
           (market_id, report_date, campaign_id, campaign_name, portfolio_name,
            impressions, clicks, cost, ads_sales, ads_orders, acos, ingested_at)
           VALUES (1,?,?,?,?,?,?,?,?,?,?, '2026-11-30T00:00:00Z')""",
        (report_date, campaign_id, campaign_name, portfolio_name,
         impressions, clicks, cost, sales, orders, acos),
    )


def _add_keyword_day(
    conn: sqlite3.Connection,
    *,
    report_date: str,
    keyword_id: str,
    keyword_text: str,
    campaign_id: str,
    campaign_name: str = "Camp",
    match_type: str = "0",
    impressions: int = 500,
    clicks: int = 10,
    cost: float = 10.0,
    orders: int = 0,
    sales: float = 0.0,
) -> None:
    conn.execute(
        """INSERT INTO fact_keyword_daily
           (market_id, report_date, keyword_id, keyword_text, match_type,
            ad_group_id, campaign_id, campaign_name, bid, impressions, clicks,
            cost, ads_sales, ads_orders, acos, ingested_at)
           VALUES (1,?,?,?,?, 'AG1',?,?, 1.0, ?,?,?,?,?,?, '2026-11-30T00:00:00Z')""",
        (report_date, keyword_id, keyword_text, match_type,
         campaign_id, campaign_name, impressions, clicks, cost, sales, orders,
         round(cost / sales, 4) if sales else None),
    )


def _add_search_term_day(
    conn: sqlite3.Connection,
    *,
    report_date: str,
    search_term: str,
    campaign_id: str,
    ad_group_id: str = "AG1",
    keyword_id: str = "KW1",
    keyword_text: str = "kw",
    match_type: str = "2",
    impressions: int = 200,
    clicks: int = 5,
    cost: float = 5.0,
    orders: int = 0,
    sales: float = 0.0,
) -> None:
    conn.execute(
        """INSERT INTO fact_search_term_daily
           (market_id, report_date, campaign_id, ad_group_id, keyword_id,
            keyword_text, match_type, search_term, impressions, clicks,
            cost, ads_sales, ads_orders, acos, ingested_at)
           VALUES (1,?,?,?,?,?,?,?,?,?,?,?,?,?, '2026-11-30T00:00:00Z')""",
        (report_date, campaign_id, ad_group_id, keyword_id, keyword_text,
         match_type, search_term, impressions, clicks, cost, sales, orders,
         round(cost / sales, 4) if sales else None),
    )


def _add_decision(
    conn: sqlite3.Connection,
    *,
    rule_id: str = "R01",
    entity_type: str = "keyword",
    entity_id: str = "KW1",
    entity_label: str = "kw1",
    campaign_id: str | None = "C1",
    action_type: str = "reduce_bid",
    status: str = "proposed",
    decided_at: str | None = None,
    expires_at: str | None = None,
    cooldown_until: str | None = None,
    gate_reason: str | None = None,
) -> int:
    now_str = decided_at or _iso(datetime.now(CST))
    cur = conn.execute(
        """INSERT INTO decision_log
           (run_id, decided_at, rule_id, rule_version, entity_type, entity_id,
            entity_label, market_id, campaign_id, action_type, current_value,
            proposed_value, confidence, context_json, calculation_json,
            significance_json, rationale, spend_impact, status, expires_at,
            cooldown_until, gate_reason)
           VALUES (1, ?,?, '1.0', ?,?,?, 1, ?,?, '$1.00', '$0.80', 'high',
                   '{}', '[]', '{}', 'test rationale', 10.0, ?,?,?,?)""",
        (now_str, rule_id, entity_type, entity_id, entity_label, campaign_id,
         action_type, status, expires_at, cooldown_until, gate_reason),
    )
    conn.commit()
    return int(cur.lastrowid)


class WasteAuditApiVersionAndSummaryTest(unittest.TestCase):
    def setUp(self):
        from adsdesk.api import main
        from adsdesk.api.routes import cockpit
        self.main = main
        self.cockpit = cockpit

    def test_api_version_bumped_to_4(self):
        self.assertEqual(self.main.API_VERSION, 4)
        with mock.patch("api.db.DB_PATH", Path("/tmp/nonexistent_health_check.sqlite3")):
            h = self.main.health()
        self.assertEqual(h["api_version"], 4)

    def test_summary_forwards_days_and_portfolio_and_stays_backwards_compatible(self):
        with mock.patch.object(self.cockpit, "funnel", return_value={"ok": 1}) as m_funnel, \
             mock.patch.object(self.cockpit, "portfolios", return_value={"ok": 2}) as m_pf, \
             mock.patch.object(self.cockpit, "conflicts", return_value={"ok": 3}) as m_conf, \
             mock.patch.object(self.cockpit, "keywords", return_value={"ok": 4}) as m_kw, \
             mock.patch.object(self.cockpit, "market", return_value={"ok": 5}) as m_mkt, \
             mock.patch.object(self.cockpit, "attribution", return_value={"ok": 6}) as m_attr:
            res_default = self.cockpit.summary()
            self.assertEqual(set(res_default.keys()),
                             {"funnel", "portfolios", "conflicts", "keywords", "market", "attribution"})
            m_funnel.assert_called_with(days=30, portfolio=None)
            m_pf.assert_called_with(days=30)
            m_kw.assert_called_with(days=30)
            m_conf.assert_called_once()
            m_mkt.assert_called_once()
            m_attr.assert_called_once()

            self.cockpit.summary(days=14, portfolio="JL-高位下拉")
            m_funnel.assert_called_with(days=14, portfolio="JL-高位下拉")
            m_pf.assert_called_with(days=14)
            m_kw.assert_called_with(days=14)

    def test_funnel_supports_unassigned_portfolio_sentinel(self):
        conn = _make_mem_db()
        try:
            today = datetime.now(CST).date()
            d = (today - timedelta(days=3)).isoformat()
            _add_campaign_day(conn, report_date=d, campaign_id="C_NULL",
                              campaign_name="NullCamp", portfolio_name=None,
                              clicks=10, cost=15.0, orders=1, sales=50.0)
            _add_campaign_day(conn, report_date=d, campaign_id="C_NAMED",
                              campaign_name="NamedCamp", portfolio_name="JL-高位下拉",
                              clicks=30, cost=45.0, orders=2, sales=120.0)
            conn.commit()

            @contextlib.contextmanager
            def fake_rc():
                yield conn

            with mock.patch.object(self.cockpit, "read_conn", fake_rc):
                res = self.cockpit.funnel(days=14, portfolio="(无)")
            self.assertEqual(res["totals"]["clicks"], 10)
            self.assertEqual(res["totals"]["cost"], 15.0)
        finally:
            conn.close()


class WasteAuditEndpointTest(unittest.TestCase):
    def setUp(self):
        from adsdesk.api.routes import cockpit
        self.cockpit = cockpit
        self.conn = _make_mem_db()

    def tearDown(self):
        self.conn.close()

    def _call(self, **kwargs):
        @contextlib.contextmanager
        def fake_rc():
            yield self.conn

        with mock.patch.object(self.cockpit, "read_conn", fake_rc):
            return self.cockpit.waste_audit(**kwargs)

    def test_no_data_on_empty_db(self):
        res = self._call()
        self.assertEqual(res["status"], "no_data")
        self.assertIsNone(res["window"]["latest_data_date"])
        self.assertEqual(res["window"]["excluded_tail_days"], 2)
        self.assertEqual(res["items"], [])
        self.assertEqual(res["roots"], [])
        self.assertEqual(res["portfolios"], [])
        self.assertIsNone(res["baseline"]["aov"])
        self.assertIsNone(res["baseline"]["aov_source"])
        self.assertIsNone(res["baseline"]["unit_cost"])
        self.assertIsNone(res["summary"]["excess_above_unit_cost"])
        self.assertEqual(
            set(res.keys()),
            {"status", "note", "window", "scope", "baseline", "summary", "items", "roots", "portfolios"},
        )

    def test_invalid_query_params_raise_422(self):
        for bad in ({"days": 0}, {"days": 61}, {"limit": 0}, {"limit": 201},
                    {"granularity": "invalid"}, {"risk": "bad"}, {"sort": "bad"}):
            with self.subTest(bad=bad):
                with self.assertRaises(self.cockpit.HTTPException) as ctx:
                    self._call(**bad)
                self.assertEqual(ctx.exception.status_code, 422)

    def test_no_row_inflation_and_tail_exclusion_and_i5_invariants(self):
        # Populate 5 days in fact_campaign_daily up to 2026-11-29 (excluded tail: 11-28, 11-29)
        for day in ("2026-11-25", "2026-11-26", "2026-11-27", "2026-11-28", "2026-11-29"):
            _add_campaign_day(
                self.conn, report_date=day, campaign_id="C1",
                campaign_name="Camp-JL", portfolio_name="JL-高位下拉",
                impressions=1000, clicks=50, cost=50.0, orders=1, sales=200.0,
            )
        # Keyword 1: 1 day in window, zero orders, above stop_loss (aov=200 -> unit=60 -> threshold=180)
        _add_keyword_day(
            self.conn, report_date="2026-11-26", keyword_id="KW_SL",
            keyword_text="lat pulldown", campaign_id="C1", campaign_name="Camp-JL",
            match_type="0", impressions=2000, clicks=100, cost=190.0, orders=0, sales=0.0,
        )
        # Tail day 2026-11-29 MUST be excluded
        _add_keyword_day(
            self.conn, report_date="2026-11-29", keyword_id="KW_SL",
            keyword_text="lat pulldown", campaign_id="C1", campaign_name="Camp-JL",
            match_type="0", impressions=999, clicks=99, cost=99.0, orders=0, sales=0.0,
        )
        # Keyword 2: zero clicks, zero cost (I5: cpc=None, cvr=None, acos=None, cpa=None)
        _add_keyword_day(
            self.conn, report_date="2026-11-26", keyword_id="KW_ZERO_CK",
            keyword_text="lat", campaign_id="C1", campaign_name="Camp-JL",
            match_type="0", impressions=50, clicks=0, cost=0.0, orders=0, sales=0.0,
        )
        # Keyword 3: high ACOS (1 order, $200 sales, $90 cost -> ACOS = 0.45 > 0.30)
        _add_keyword_day(
            self.conn, report_date="2026-11-27", keyword_id="KW_HI",
            keyword_text="cable pulldown", campaign_id="C1", campaign_name="Camp-JL",
            match_type="1", impressions=800, clicks=40, cost=90.0, orders=1, sales=200.0,
        )
        self.conn.commit()

        res = self._call(granularity="keyword", days=14, portfolio="JL-高位下拉")
        self.assertEqual(res["status"], "ok")
        self.assertEqual(res["window"], {
            "start": "2026-11-14", "end": "2026-11-27",
            "days": 14, "excluded_tail_days": 2, "latest_data_date": "2026-11-29",
        })
        self.assertEqual(res["scope"]["in_engine_scope"], True)
        self.assertEqual(res["baseline"]["aov"], 200.0)
        self.assertEqual(res["baseline"]["aov_source"], "portfolio")
        self.assertEqual(res["baseline"]["unit_cost"], 60.0)
        self.assertEqual(res["baseline"]["stop_loss_multiple"], 3.0)
        self.assertEqual(res["baseline"]["stop_loss_threshold"], 180.0)
        # cvr_baseline = 3 orders / 150 clicks = 0.02 (from 11-25..11-27 campaign rows)
        self.assertAlmostEqual(res["baseline"]["cvr_baseline"], 0.02, places=6)

        by_key = {it["key"]: it for it in res["items"]}
        kw_sl = by_key["KW_SL"]
        # Must NOT be multiplied by 5 days of fact_campaign_daily, and tail 11-29 excluded!
        self.assertEqual(kw_sl["clicks"], 100)
        self.assertEqual(kw_sl["cost"], 190.0)
        self.assertEqual(kw_sl["orders"], 0)
        self.assertIsNone(kw_sl["acos"])
        self.assertIsNone(kw_sl["cpa"])
        self.assertEqual(kw_sl["cpc"], 1.9)
        self.assertEqual(kw_sl["cvr"], 0.0)
        self.assertEqual(kw_sl["stop_loss_units"], round(190.0 / 60.0, 2))
        self.assertEqual(kw_sl["excess_vs_unit"], 130.0)
        self.assertEqual(kw_sl["zero_order_prob"], round(math.exp(-100 * 0.02), 4))
        self.assertEqual(set(kw_sl["risk_flags"]), {"stop_loss", "zero_orders"})
        self.assertEqual(kw_sl["match_types"], ["EXACT"])

        kw_zero = by_key["KW_ZERO_CK"]
        self.assertIsNone(kw_zero["cpc"])
        self.assertIsNone(kw_zero["cvr"])
        self.assertIsNone(kw_zero["acos"])
        self.assertIsNone(kw_zero["cpa"])
        self.assertEqual(kw_zero["risk_flags"], [])

        kw_hi = by_key["KW_HI"]
        self.assertEqual(kw_hi["acos"], 0.45)
        self.assertEqual(kw_hi["cpa"], 90.0)
        self.assertIsNone(kw_hi["excess_vs_unit"])
        self.assertEqual(kw_hi["risk_flags"], ["high_acos"])

        self.assertEqual(res["summary"]["total_matched"], 3)
        self.assertEqual(res["summary"]["zero_order_count"], 1)
        self.assertEqual(res["summary"]["stop_loss_count"], 1)
        self.assertEqual(res["summary"]["high_acos_count"], 1)
        self.assertEqual(res["summary"]["zero_order_spend"], 190.0)
        self.assertEqual(res["summary"]["high_acos_spend"], 90.0)
        self.assertEqual(res["summary"]["excess_above_unit_cost"], 130.0)

    def test_aov_account_fallback_and_unassigned_portfolio_and_empty_risk_filter(self):
        # Anchor latest_data_date at 2026-11-29 so 2026-11-26 is inside [11-14, 11-27]
        _add_campaign_day(
            self.conn, report_date="2026-11-29", campaign_id="C_JL",
            campaign_name="Camp-JL", portfolio_name="JL-高位下拉",
            clicks=1, cost=1.0, orders=0, sales=0.0,
        )
        # Portfolio with 0 orders falls back to account AOV
        _add_campaign_day(
            self.conn, report_date="2026-11-26", campaign_id="C_JL",
            campaign_name="Camp-JL", portfolio_name="JL-高位下拉",
            clicks=50, cost=50.0, orders=2, sales=200.0,  # AOV = 100
        )
        _add_campaign_day(
            self.conn, report_date="2026-11-26", campaign_id="C_NULL",
            campaign_name="Camp-Null", portfolio_name=None,
            clicks=10, cost=15.0, orders=0, sales=0.0,
        )
        _add_keyword_day(
            self.conn, report_date="2026-11-26", keyword_id="KW_NULL",
            keyword_text="dumbbells", campaign_id="C_NULL", campaign_name="Camp-Null",
            clicks=10, cost=15.0, orders=0, sales=0.0,
        )
        self.conn.commit()

        res = self._call(granularity="keyword", portfolio="(无)")
        self.assertEqual(res["status"], "ok")
        self.assertEqual(res["scope"]["portfolio"], "(无)")
        self.assertFalse(res["scope"]["in_engine_scope"])
        self.assertEqual(res["baseline"]["aov"], 100.0)
        self.assertEqual(res["baseline"]["aov_source"], "account_fallback")
        self.assertEqual(res["baseline"]["unit_cost"], 30.0)
        self.assertEqual(len(res["items"]), 1)
        self.assertEqual(res["items"][0]["portfolios"], ["(无)"])
        self.assertEqual(res["items"][0]["excess_vs_unit"], 0.0)

        # Filtering risk='stop_loss' when data exists but none qualify -> status='empty'
        res_empty = self._call(granularity="keyword", portfolio="(无)", risk="stop_loss")
        self.assertEqual(res_empty["status"], "empty")
        self.assertEqual(res_empty["items"], [])
        self.assertEqual(res_empty["summary"]["total_matched"], 0)

    def test_human_gate_decision_linking_priority_expiry_scope_and_suppressed(self):
        # Anchor latest_data_date at 2026-11-29 so 11-26..11-27 are in [11-14, 11-27]
        _add_campaign_day(
            self.conn, report_date="2026-11-29", campaign_id="C_JL",
            campaign_name="Camp-JL", portfolio_name="JL-高位下拉",
            clicks=1, cost=1.0, orders=0, sales=0.0,
        )
        for day in ("2026-11-26", "2026-11-27"):
            _add_campaign_day(
                self.conn, report_date=day, campaign_id="C_JL",
                campaign_name="Camp-JL", portfolio_name="JL-高位下拉",
                clicks=40, cost=40.0, orders=1, sales=150.0,
            )
            _add_campaign_day(
                self.conn, report_date=day, campaign_id="C_OUT",
                campaign_name="Camp-Out", portfolio_name="HR-力量泵",
                clicks=40, cost=40.0, orders=1, sales=100.0,
            )

        _add_keyword_day(
            self.conn, report_date="2026-11-26", keyword_id="KW_PRIO",
            keyword_text="lat pulldown", campaign_id="C_JL", campaign_name="Camp-JL",
            clicks=50, cost=70.0, orders=0, sales=0.0,
        )
        _add_keyword_day(
            self.conn, report_date="2026-11-26", keyword_id="KW_OBS",
            keyword_text="pulldown bar", campaign_id="C_JL", campaign_name="Camp-JL",
            clicks=30, cost=40.0, orders=0, sales=0.0,
        )
        _add_keyword_day(
            self.conn, report_date="2026-11-26", keyword_id="KW_OUT",
            keyword_text="lat pulldown", campaign_id="C_OUT", campaign_name="Camp-Out",
            clicks=30, cost=40.0, orders=0, sales=0.0,
        )
        _add_search_term_day(
            self.conn, report_date="2026-11-26", search_term="Pull Down Machine",
            campaign_id="C_JL", clicks=25, cost=30.0, orders=0, sales=0.0,
        )
        _add_search_term_day(
            self.conn, report_date="2026-11-26", search_term="Pull Down Machine",
            campaign_id="C_OUT", clicks=15, cost=20.0, orders=0, sales=0.0,
        )

        future = _iso(datetime.now(CST) + timedelta(days=2))
        past = _iso(datetime.now(CST) - timedelta(days=2))
        # KW_PRIO: has expired row, executed row (cooldown), observing row, AND valid proposed row -> proposed wins!
        _add_decision(self.conn, entity_type="keyword", entity_id="KW_PRIO",
                      campaign_id="C_JL", status="expired", expires_at=past)
        _add_decision(self.conn, entity_type="keyword", entity_id="KW_PRIO",
                      campaign_id="C_JL", status="executed", expires_at=past, cooldown_until=future)
        d_prop = _add_decision(self.conn, entity_type="keyword", entity_id="KW_PRIO",
                               campaign_id="C_JL", status="proposed", expires_at=future)
        # KW_PRIO also has an expired proposed row (expires_at <= now) that must be ignored
        _add_decision(self.conn, entity_type="keyword", entity_id="KW_PRIO",
                      campaign_id="C_JL", status="proposed", expires_at=past)
        # KW_OBS: active observing row whose initial expires_at was in the past (per engine/run.py)
        d_obs = _add_decision(self.conn, entity_type="keyword", entity_id="KW_OBS",
                              campaign_id="C_JL", status="observing", expires_at=past,
                              gate_reason="证据不够：30 击 0 单")
        # Search term decision (lowercase entity_id)
        d_st = _add_decision(self.conn, rule_id="R21", entity_type="search_term",
                             entity_id="pull down machine", entity_label="pull down machine",
                             campaign_id=None, action_type="observe", status="approved",
                             expires_at=future)
        # Memorial suppressed reasons
        pack = {
            "suppressed": [
                {"rule_id": "R03", "entity": "lat pulldown", "reason": "CVR 低于盈亏平衡",
                 "detail": {"note": "below breakeven"}},
                {"rule_id": "R01", "entity": "lat pulldown", "reason": "花费闸门",
                 "detail": {"cost": 70.0, "note": "same-rule fallback must not override active R01 decision"}},
                {"rule_id": "R32", "entity": "pulldown bar", "reason": "冷却期内",
                 "detail": {"keyword_id": "KW_OBS", "note": "cooldown"}},
                {"rule_id": "R31", "entity": "lat pulldown", "reason": "不在本次作业范围内",
                 "detail": {"keyword_id": "KW_OUT", "portfolio": "HR-力量泵", "note": "out of scope"}},
                {"rule_id": "R02", "entity": "pull down machine", "reason": "与其他出单词重叠",
                 "detail": {"note": "overlap"}},
            ]
        }
        self.conn.execute(
            "INSERT INTO memorial (run_id, business_day, pack_json, created_at) VALUES (1,'2026-11-27',?,?)",
            (json.dumps(pack, ensure_ascii=False), _iso(datetime.now(CST))),
        )
        self.conn.commit()

        # 1) In-scope keyword view
        res_jl = self._call(granularity="keyword", portfolio="JL-高位下拉")
        items_jl = {it["key"]: it for it in res_jl["items"]}
        self.assertEqual(items_jl["KW_PRIO"]["decision"]["decision_id"], d_prop)
        self.assertEqual(items_jl["KW_PRIO"]["decision"]["status"], "proposed")
        self.assertEqual(items_jl["KW_PRIO"]["cooldown_until"], future)
        self.assertEqual(items_jl["KW_OBS"]["decision"]["decision_id"], d_obs)
        self.assertEqual(items_jl["KW_OBS"]["decision"]["status"], "observing")
        self.assertEqual(items_jl["KW_OBS"]["suppressed_reasons"][0]["reason"], "冷却期内")
        # KW_PRIO gets R03 CVR 低于盈亏平衡 (different rule), NOT same-rule R01 花费闸门 (contradicts R01 proposed) or KW_OUT's R31!
        self.assertEqual([s["reason"] for s in items_jl["KW_PRIO"]["suppressed_reasons"]], ["CVR 低于盈亏平衡"])
        self.assertEqual(res_jl["summary"]["in_decision_count"], 2)
        self.assertEqual(res_jl["summary"]["cooldown_count"], 1)

        # 2) Out-of-scope portfolio MUST NOT get decision_id or in-scope entity-only suppressions
        res_out = self._call(granularity="keyword", portfolio="HR-力量泵")
        self.assertFalse(res_out["scope"]["in_engine_scope"])
        kw_out = res_out["items"][0]
        self.assertIsNone(kw_out["decision"])
        self.assertEqual([s["reason"] for s in kw_out["suppressed_reasons"]], ["不在本次作业范围内"])

        # 3) Search term: in-scope links by lower(entity_id), out-of-scope does NOT link
        res_st_in = self._call(granularity="search_term", portfolio="JL-高位下拉")
        self.assertEqual(res_st_in["items"][0]["decision"]["decision_id"], d_st)
        self.assertEqual([s["reason"] for s in res_st_in["items"][0]["suppressed_reasons"]], ["与其他出单词重叠"])

        res_st_out = self._call(granularity="search_term", portfolio="HR-力量泵")
        self.assertIsNone(res_st_out["items"][0]["decision"])
        self.assertEqual(res_st_out["items"][0]["suppressed_reasons"], [])

    def test_search_term_cross_campaign_and_root_tokenization_and_sorting(self):
        _add_campaign_day(
            self.conn, report_date="2026-11-29", campaign_id="C1",
            campaign_name="Camp-1", portfolio_name="JL-高位下拉",
            clicks=1, cost=1.0, orders=0, sales=0.0,
        )
        for cid, cname in (("C1", "Camp-1"), ("C2", "Camp-2")):
            _add_campaign_day(
                self.conn, report_date="2026-11-26", campaign_id=cid,
                campaign_name=cname, portfolio_name="JL-高位下拉",
                clicks=40, cost=40.0, orders=2, sales=200.0,  # AOV = 100 -> unit_cost = 30
            )
        # Same search term across C1 and C2 (mixed case)
        _add_search_term_day(
            self.conn, report_date="2026-11-26", search_term="Lat Pulldown for Home",
            campaign_id="C1", ad_group_id="AG1", match_type="2",
            impressions=300, clicks=20, cost=45.0, orders=0, sales=0.0,
        )
        _add_search_term_day(
            self.conn, report_date="2026-11-26", search_term="lat pulldown for home",
            campaign_id="C2", ad_group_id="AG2", match_type="1",
            impressions=200, clicks=15, cost=35.0, orders=0, sales=0.0,
        )
        # Repeated token + punctuation inside same term must strip punctuation and NOT double-count root
        _add_search_term_day(
            self.conn, report_date="2026-11-26", search_term="machine, pulldown! (machine)",
            campaign_id="C1", ad_group_id="AG1", match_type="0",
            impressions=100, clicks=10, cost=20.0, orders=1, sales=100.0,
        )
        self.conn.commit()

        res = self._call(granularity="root", portfolio="JL-高位下拉", sort="excess")
        self.assertEqual(res["status"], "ok")
        self.assertEqual(len(res["items"]), 2)
        first = res["items"][0]
        self.assertEqual(first["key"], "lat pulldown for home")
        self.assertEqual(first["campaign_count"], 2)
        self.assertEqual(first["clicks"], 35)
        self.assertEqual(first["cost"], 80.0)
        self.assertEqual(first["excess_vs_unit"], 50.0)
        self.assertEqual(first["match_types"], ["BROAD", "PHRASE"])

        roots_map = {r["root"]: r for r in res["roots"]}
        # Stop word "for" must be excluded
        self.assertNotIn("for", roots_map)
        # "pulldown" appears in both terms -> cost = 80 + 20 = 100, cost_share = 1.0
        pd = roots_map["pulldown"]
        self.assertEqual(pd["term_count"], 2)
        self.assertEqual(pd["zero_order_term_count"], 1)
        self.assertEqual(pd["cost"], 100.0)
        self.assertEqual(pd["zero_order_cost"], 80.0)
        self.assertEqual(pd["sales"], 100.0)
        self.assertEqual(pd["acos"], 1.0)
        self.assertEqual(pd["cost_share"], 1.0)
        self.assertEqual(len(pd["sample_terms"]), 2)
        # "machine" repeated twice in one term must only count once (cost=20, clicks=10)
        mc = roots_map["machine"]
        self.assertEqual(mc["term_count"], 1)
        self.assertEqual(mc["clicks"], 10)
        self.assertEqual(mc["cost"], 20.0)
        self.assertEqual(mc["cost_share"], 0.2)
        # "lat" has sales == 0 -> acos MUST be None
        self.assertIsNone(roots_map["lat"]["acos"])

    def test_limit_sorting_risk_filters_zero_aov_and_zero_sales_with_orders(self):
        # Account with ZERO orders -> aov=None, unit_cost=None, excess_above_unit_cost=None
        _add_campaign_day(
            self.conn, report_date="2026-11-29", campaign_id="C_JL",
            campaign_name="Camp-JL", portfolio_name="JL-高位下拉",
            clicks=1, cost=1.0, orders=0, sales=0.0,
        )
        _add_campaign_day(
            self.conn, report_date="2026-11-26", campaign_id="C_JL",
            campaign_name="Camp-JL", portfolio_name="JL-高位下拉",
            clicks=60, cost=60.0, orders=0, sales=0.0,
        )
        _add_keyword_day(
            self.conn, report_date="2026-11-26", keyword_id="KW1",
            keyword_text="kw one", campaign_id="C_JL", clicks=10, cost=30.0, orders=0, sales=0.0,
        )
        _add_keyword_day(
            self.conn, report_date="2026-11-26", keyword_id="KW2",
            keyword_text="kw two", campaign_id="C_JL", clicks=40, cost=20.0, orders=0, sales=0.0,
        )
        # Edge case: orders > 0 but sales == 0.0 -> acos MUST be None, cpa computed, NOT high_acos
        _add_keyword_day(
            self.conn, report_date="2026-11-26", keyword_id="KW3",
            keyword_text="kw promo", campaign_id="C_JL", clicks=10, cost=10.0, orders=1, sales=0.0,
        )
        self.conn.commit()

        res_clicks = self._call(granularity="keyword", portfolio="JL-高位下拉", sort="clicks", limit=2)
        self.assertIsNone(res_clicks["baseline"]["aov"])
        self.assertIsNone(res_clicks["baseline"]["aov_source"])
        self.assertIsNone(res_clicks["baseline"]["unit_cost"])
        self.assertIsNone(res_clicks["summary"]["excess_above_unit_cost"])
        self.assertEqual(res_clicks["summary"]["total_matched"], 3)
        self.assertEqual(len(res_clicks["items"]), 2)
        self.assertEqual([it["key"] for it in res_clicks["items"]], ["KW2", "KW1"])
        self.assertIsNone(res_clicks["items"][0]["stop_loss_units"])
        self.assertIsNone(res_clicks["items"][0]["excess_vs_unit"])

        res_all = self._call(granularity="keyword", portfolio="JL-高位下拉")
        promo = {it["key"]: it for it in res_all["items"]}["KW3"]
        self.assertIsNone(promo["acos"])
        self.assertEqual(promo["cpa"], 10.0)
        self.assertEqual(promo["risk_flags"], [])

        # Now add an order so unit_cost exists, and test high_acos, zero_orders, sort=units
        _add_campaign_day(
            self.conn, report_date="2026-11-25", campaign_id="C_JL",
            campaign_name="Camp-JL", portfolio_name="JL-高位下拉",
            clicks=20, cost=20.0, orders=1, sales=100.0,
        )
        _add_keyword_day(
            self.conn, report_date="2026-11-25", keyword_id="KW4",
            keyword_text="kw high acos", campaign_id="C_JL", clicks=20, cost=50.0, orders=1, sales=100.0,
        )
        self.conn.commit()

        res_ha = self._call(granularity="keyword", portfolio="JL-高位下拉", risk="high_acos")
        self.assertEqual([it["key"] for it in res_ha["items"]], ["KW4"])
        res_zo = self._call(granularity="keyword", portfolio="JL-高位下拉", risk="zero_orders", sort="units")
        self.assertEqual([it["key"] for it in res_zo["items"]], ["KW1", "KW2"])

    def test_exact_keyword_id_suppressed_prevents_same_rule_fallback_leak(self):
        _add_campaign_day(
            self.conn, report_date="2026-11-29", campaign_id="C_JL",
            campaign_name="Camp-JL", portfolio_name="JL-高位下拉",
            clicks=1, cost=1.0, orders=0, sales=0.0,
        )
        _add_campaign_day(
            self.conn, report_date="2026-11-26", campaign_id="C_JL",
            campaign_name="Camp-JL", portfolio_name="JL-高位下拉",
            clicks=50, cost=50.0, orders=1, sales=150.0,
        )
        _add_keyword_day(
            self.conn, report_date="2026-11-26", keyword_id="KW_A",
            keyword_text="lat pulldown", campaign_id="C_JL", clicks=40, cost=80.0, orders=0, sales=0.0,
        )
        _add_keyword_day(
            self.conn, report_date="2026-11-26", keyword_id="KW_B",
            keyword_text="lat pulldown", campaign_id="C_JL", clicks=2, cost=1.0, orders=0, sales=0.0,
        )
        pack = {
            "suppressed": [
                {"rule_id": "R01", "entity": "lat pulldown", "reason": "卡位接管",
                 "detail": {"keyword_id": "KW_A", "note": "owned by rank"}},
                {"rule_id": "R01", "entity": "lat pulldown", "reason": "花费闸门",
                 "detail": {"cost": 1.0, "gate": 45.0, "note": "below gate"}},
            ]
        }
        self.conn.execute(
            "INSERT INTO memorial (run_id, business_day, pack_json, created_at) VALUES (1,'2026-11-27',?,?)",
            (json.dumps(pack, ensure_ascii=False), _iso(datetime.now(CST))),
        )
        self.conn.commit()
        res = self._call(granularity="keyword", portfolio="JL-高位下拉")
        by_key = {it["key"]: it for it in res["items"]}
        self.assertEqual([s["reason"] for s in by_key["KW_A"]["suppressed_reasons"]], ["卡位接管"])
        self.assertEqual([s["reason"] for s in by_key["KW_B"]["suppressed_reasons"]], ["花费闸门"])

    def test_suppressed_fallback_disambiguates_rank_target_decision_and_cost(self):
        """Regression for verifier real-DB check (#11):
        - R31 fallback without keyword_id must only attach to active rank_target keyword_ids.
        - Fallback must skip rule_id if item already has proposed/observing decision for same rule_id.
        - Fallback with detail.cost disambiguates multiple keyword_ids sharing keyword_text.
        """
        _add_campaign_day(
            self.conn, report_date="2026-11-29", campaign_id="C_JL",
            campaign_name="Camp-JL", portfolio_name="JL-高位下拉",
            clicks=1, cost=1.0, orders=0, sales=0.0,
        )
        _add_campaign_day(
            self.conn, report_date="2026-11-26", campaign_id="C_JL",
            campaign_name="Camp-JL", portfolio_name="JL-高位下拉",
            clicks=50, cost=50.0, orders=2, sales=380.0,
        )
        # 3 keyword_ids sharing 'lat pulldown' + 2 sharing 'lat pulldown machines'
        _add_keyword_day(
            self.conn, report_date="2026-11-26", keyword_id="KW_RANK_LP",
            keyword_text="lat pulldown", campaign_id="C_JL", clicks=136, cost=136.56, orders=2, sales=359.98,
        )
        _add_keyword_day(
            self.conn, report_date="2026-11-26", keyword_id="KW_OBS_LP",
            keyword_text="lat pulldown", campaign_id="C_JL", clicks=46, cost=80.00, orders=0, sales=0.0,
        )
        _add_keyword_day(
            self.conn, report_date="2026-11-26", keyword_id="KW_TINY_LP",
            keyword_text="lat pulldown", campaign_id="C_JL", clicks=1, cost=0.77, orders=0, sales=0.0,
        )
        _add_keyword_day(
            self.conn, report_date="2026-11-26", keyword_id="KW_RANK_LPM",
            keyword_text="lat pulldown machines", campaign_id="C_JL", clicks=153, cost=102.88, orders=1, sales=219.99,
        )
        _add_keyword_day(
            self.conn, report_date="2026-11-26", keyword_id="KW_TINY_LPM",
            keyword_text="lat pulldown machines", campaign_id="C_JL", clicks=5, cost=2.50, orders=0, sales=0.0,
        )
        # Only KW_RANK_LP and KW_RANK_LPM are active rank targets
        for kid, ktxt in (("KW_RANK_LP", "lat pulldown"), ("KW_RANK_LPM", "lat pulldown machines")):
            self.conn.execute(
                """INSERT INTO rank_target
                   (market_id, keyword_id, keyword_text, campaign_id, status, created_at)
                   VALUES (1,?,?,'C_JL','active','2026-11-01T00:00:00Z')""",
                (kid, ktxt),
            )
        # KW_OBS_LP has active R01 observing decision
        _add_decision(
            self.conn, rule_id="R01", entity_type="keyword", entity_id="KW_OBS_LP",
            entity_label="lat pulldown", campaign_id="C_JL", action_type="observe",
            status="observing", gate_reason="证据不够：46 击 0 单",
        )
        pack = {
            "suppressed": [
                {"rule_id": "R01", "entity": "lat pulldown", "reason": "卡位接管",
                 "detail": {"keyword_id": "KW_RANK_LP"}},
                {"rule_id": "R01", "entity": "lat pulldown", "reason": "花费闸门",
                 "detail": {"cost": 0.77, "gate": 57.0}},
                {"rule_id": "R31", "entity": "lat pulldown", "reason": "排名观测过期",
                 "detail": {"age_hours": 54.7}},
                {"rule_id": "R01", "entity": "lat pulldown machines", "reason": "卡位接管",
                 "detail": {"keyword_id": "KW_RANK_LPM"}},
                {"rule_id": "R01", "entity": "lat pulldown machines", "reason": "花费闸门",
                 "detail": {"cost": 2.50, "gate": 57.0}},
                {"rule_id": "R31", "entity": "lat pulldown machines", "reason": "排名观测过期",
                 "detail": {"age_hours": 155.6}},
            ]
        }
        self.conn.execute(
            "INSERT INTO memorial (run_id, business_day, pack_json, created_at) VALUES (1,'2026-11-27',?,?)",
            (json.dumps(pack, ensure_ascii=False), _iso(datetime.now(CST))),
        )
        self.conn.commit()

        res = self._call(granularity="keyword", portfolio="JL-高位下拉")
        by_key = {it["key"]: it for it in res["items"]}
        self.assertEqual(
            [(s["rule_id"], s["reason"]) for s in by_key["KW_RANK_LP"]["suppressed_reasons"]],
            [("R01", "卡位接管"), ("R31", "排名观测过期")],
        )
        self.assertEqual(by_key["KW_OBS_LP"]["suppressed_reasons"], [])
        self.assertEqual(
            [(s["rule_id"], s["reason"]) for s in by_key["KW_TINY_LP"]["suppressed_reasons"]],
            [("R01", "花费闸门")],
        )
        self.assertEqual(
            [(s["rule_id"], s["reason"]) for s in by_key["KW_RANK_LPM"]["suppressed_reasons"]],
            [("R01", "卡位接管"), ("R31", "排名观测过期")],
        )
        self.assertEqual(
            [(s["rule_id"], s["reason"]) for s in by_key["KW_TINY_LPM"]["suppressed_reasons"]],
            [("R01", "花费闸门")],
        )

    def test_openapi_registers_waste_audit_and_summary_params(self):
        from adsdesk.api import main
        schema = main.app.openapi()
        wa = schema["paths"]["/api/cockpit/waste-audit"]["get"]
        param_names = {p["name"] for p in wa["parameters"]}
        self.assertEqual(
            param_names,
            {"granularity", "days", "portfolio", "risk", "sort", "limit"},
        )
        sm = schema["paths"]["/api/cockpit/summary"]["get"]
        sm_names = {p["name"] for p in sm["parameters"]}
        self.assertEqual(sm_names, {"days", "portfolio"})


if __name__ == "__main__":
    unittest.main(verbosity=2)
