import copy
import os
import sys
import unittest
from datetime import datetime, timezone, timedelta
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import update_market as m
import capitalstake_adapter as a

class MarketQualityTests(unittest.TestCase):
    def setUp(self):
        self.now = datetime.now(timezone.utc).isoformat(timespec="seconds")
        self.old = (datetime.now(timezone.utc)-timedelta(days=1)).isoformat(timespec="seconds")
        self.base = {"meta":{"lastSuccessfulRefresh":self.old},"market":{"kse100":10},
                     "stocks":[{"symbol":" a ","price":5,"high":9,"volume":50,"tactical":88,
                                "lowestValue":1,"highestValue":12,"historicalSource":"test"},
                               {"symbol":"B","price":6}]}
        self.feed = {"asOf":self.now,"stocks":[{"symbol":"A","price":7,"dayHigh":8}]}
    def merge(self, feed=None):
        return m.merge(copy.deepcopy(self.base), copy.deepcopy(feed or self.feed))[0]
    def test_partial_quote_clears_old_session_and_scores(self):
        result=self.merge(); row=result["stocks"][0]
        self.assertEqual(row["symbol"],"A")
        self.assertEqual(row["dayHigh"],8)
        self.assertNotIn("high",row)
        self.assertNotIn("volume",row)
        self.assertNotIn("tactical",row)
        self.assertEqual(row["lowestValue"],1)
        self.assertFalse(row["paperSignal"])
        self.assertNotIn("price",result["stocks"][1])
        self.assertEqual(result["market"],{})
    def test_missing_and_naive_timestamps(self):
        for value in (None,"2026-09-22","2026-09-22T10:00:00"):
            with self.assertRaises(ValueError): m.parse_as_of(value)
    def test_stale_or_future(self):
        for delta in (-5,1):
            with self.assertRaises(ValueError):
                m.validate_age((datetime.now(timezone.utc)+timedelta(days=delta)).isoformat())
    def test_duplicate(self):
        self.feed["stocks"].append({"symbol":" a ","price":2})
        with self.assertRaises(ValueError): self.merge()
    def test_empty_feed(self):
        self.feed["stocks"]=[]
        with self.assertRaises(ValueError): self.merge()
    def test_nonfinite_and_bad_range(self):
        for price in (float("nan"),float("inf"),-1):
            self.feed["stocks"][0]["price"]=price
            with self.assertRaises(ValueError): self.merge()
    def test_missing_credentials_fail(self):
        with patch.dict(os.environ,{"PSX_PROVIDER":"capitalstake"},clear=True):
            with self.assertRaises(RuntimeError): m.provider_feed()
    def test_generic_fallback(self):
        with patch.dict(os.environ,{"PSX_PROVIDER":"capitalstake","PSX_FEED_URL":"https://example.invalid"},clear=True),patch.object(m,"fetch_feed",return_value=self.feed):
            self.assertEqual(m.provider_feed(),self.feed)
    def test_provider_timestamp(self):
        self.assertEqual(a._timestamp("2026-09-22T10:00:00"),"2026-09-22T05:00:00+00:00")
        with self.assertRaises(ValueError): a._timestamp("2026-09-22")
    def test_lifetime_without_source_is_not_overwritten(self):
        self.feed["stocks"][0].update(lowestValue=2,highestValue=3)
        row=self.merge()["stocks"][0]
        self.assertEqual((row["lowestValue"],row["highestValue"]),(1,12))
if __name__=="__main__":unittest.main()
