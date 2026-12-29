import re
import httpx

CURATED_CATALOG: dict[str, list[dict[str, str]]] = {
    "equity": [
        {"name": "Reliance Industries", "code": "RELIANCE.NS", "source": "yahoo", "platform": "NSE"},
        {"name": "TCS (Tata Consultancy)", "code": "TCS.NS", "source": "yahoo", "platform": "NSE"},
        {"name": "HDFC Bank", "code": "HDFCBANK.NS", "source": "yahoo", "platform": "NSE"},
        {"name": "Infosys", "code": "INFY.NS", "source": "yahoo", "platform": "NSE"},
        {"name": "ICICI Bank", "code": "ICICIBANK.NS", "source": "yahoo", "platform": "NSE"},
        {"name": "State Bank of India (SBI)", "code": "SBIN.NS", "source": "yahoo", "platform": "NSE"},
        {"name": "Bharti Airtel", "code": "BHARTIARTL.NS", "source": "yahoo", "platform": "NSE"},
        {"name": "ITC Limited", "code": "ITC.NS", "source": "yahoo", "platform": "NSE"},
        {"name": "Larsen & Toubro", "code": "LT.NS", "source": "yahoo", "platform": "NSE"},
        {"name": "Tata Motors", "code": "TATAMOTORS.NS", "source": "yahoo", "platform": "NSE"},
        {"name": "Bajaj Finance", "code": "BAJFINANCE.NS", "source": "yahoo", "platform": "NSE"},
        {"name": "Titan Company", "code": "TITAN.NS", "source": "yahoo", "platform": "NSE"},
        {"name": "HCL Technologies", "code": "HCLTECH.NS", "source": "yahoo", "platform": "NSE"},
        {"name": "Sun Pharma", "code": "SUNPHARMA.NS", "source": "yahoo", "platform": "NSE"},
        {"name": "Kotak Mahindra Bank", "code": "KOTAKBANK.NS", "source": "yahoo", "platform": "NSE"},
        {"name": "Axis Bank", "code": "AXISBANK.NS", "source": "yahoo", "platform": "NSE"},
        {"name": "Wipro", "code": "WIPRO.NS", "source": "yahoo", "platform": "NSE"},
        {"name": "Asian Paints", "code": "ASIANPAINT.NS", "source": "yahoo", "platform": "NSE"},
        {"name": "Mahindra & Mahindra", "code": "M&M.NS", "source": "yahoo", "platform": "NSE"},
    ],
    "etf": [
        {"name": "Nippon India Nifty 50 BeES ETF", "code": "NIFTYBEES.NS", "source": "yahoo", "platform": "NSE"},
        {"name": "Nippon India Bank BeES ETF", "code": "BANKBEES.NS", "source": "yahoo", "platform": "NSE"},
        {"name": "Nippon India Nifty Next 50 Junior BeES", "code": "JUNIORBEES.NS", "source": "yahoo", "platform": "NSE"},
        {"name": "Nippon India Nifty IT ETF", "code": "ITBEES.NS", "source": "yahoo", "platform": "NSE"},
        {"name": "Motilal Oswal Nasdaq 100 ETF", "code": "MON100.NS", "source": "yahoo", "platform": "NSE"},
        {"name": "Mirae Asset Nifty Midcap 150 ETF", "code": "MIDCAPETF.NS", "source": "yahoo", "platform": "NSE"},
        {"name": "Nippon India CPSE ETF", "code": "CPSEETF.NS", "source": "yahoo", "platform": "NSE"},
        {"name": "SPDR S&P 500 ETF Trust", "code": "SPY", "source": "yahoo", "platform": "NYSE"},
    ],
    "mutual_fund": [
        {"name": "Parag Parikh Flexi Cap Fund - Direct Growth", "code": "122639", "source": "mfapi", "platform": "AMFI"},
        {"name": "UTI Nifty 50 Index Fund - Direct Growth", "code": "120716", "source": "mfapi", "platform": "AMFI"},
        {"name": "HDFC Mid-Cap Opportunities - Direct Growth", "code": "118989", "source": "mfapi", "platform": "AMFI"},
        {"name": "Nippon India Small Cap Fund - Direct Growth", "code": "118778", "source": "mfapi", "platform": "AMFI"},
        {"name": "SBI Small Cap Fund - Direct Growth", "code": "125497", "source": "mfapi", "platform": "AMFI"},
        {"name": "Quant Small Cap Fund - Direct Growth", "code": "120828", "source": "mfapi", "platform": "AMFI"},
        {"name": "Mirae Asset Large Cap Fund - Direct Growth", "code": "118825", "source": "mfapi", "platform": "AMFI"},
        {"name": "ICICI Prudential Bluechip - Direct Growth", "code": "120586", "source": "mfapi", "platform": "AMFI"},
    ],
    "debt": [
        {"name": "Nippon India ETF Liquid BeES", "code": "LIQUIDBEES.NS", "source": "yahoo", "platform": "NSE"},
        {"name": "HDFC Corporate Bond Fund - Direct Growth", "code": "119062", "source": "mfapi", "platform": "AMFI"},
        {"name": "ICICI Pru All Seasons Bond - Direct Growth", "code": "120251", "source": "mfapi", "platform": "AMFI"},
        {"name": "SBI Magnum Gilt Fund - Direct Growth", "code": "119823", "source": "mfapi", "platform": "AMFI"},
        {"name": "Public Provident Fund (PPF)", "code": "", "source": "manual", "platform": "Govt India"},
        {"name": "Employee Provident Fund (EPF)", "code": "", "source": "manual", "platform": "EPFO"},
        {"name": "Bank Fixed Deposit (FD)", "code": "", "source": "manual", "platform": "Bank"},
    ],
    "commodity": [
        {"name": "Nippon India Gold BeES ETF", "code": "GOLDBEES.NS", "source": "yahoo", "platform": "NSE"},
        {"name": "Nippon India Silver BeES ETF", "code": "SILVERBEES.NS", "source": "yahoo", "platform": "NSE"},
        {"name": "Gold Futures (COMEX)", "code": "GC=F", "source": "yahoo", "platform": "Market"},
        {"name": "Silver Futures (COMEX)", "code": "SI=F", "source": "yahoo", "platform": "Market"},
        {"name": "Crude Oil WTI Futures", "code": "CL=F", "source": "yahoo", "platform": "Market"},
        {"name": "Physical Gold / Sovereign Bullion", "code": "GC=F", "source": "yahoo", "platform": "Spot"},
    ],
    "bond": [
        {"name": "Bharat Bond ETF Apr 2030", "code": "EBBETF0430.NS", "source": "yahoo", "platform": "NSE"},
        {"name": "Bharat Bond ETF Apr 2033", "code": "EBBETF0433.NS", "source": "yahoo", "platform": "NSE"},
        {"name": "Nippon India Gilt 5Y ETF (GILT5YBEES)", "code": "GILT5YBEES.NS", "source": "yahoo", "platform": "NSE"},
        {"name": "Sovereign Gold Bond (SGB)", "code": "GOLDBEES.NS", "source": "yahoo", "platform": "RBI"},
        {"name": "RBI Floating Rate Savings Bond", "code": "", "source": "manual", "platform": "RBI Retail Direct"},
        {"name": "REC / NHAI 54EC Capital Gain Bond", "code": "", "source": "manual", "platform": "PSU Bond"},
    ],
}

YAHOO_HEADERS = {"User-Agent": "Mozilla/5.0"}


def get_catalog_options(asset_class: str, query: str = "") -> list[dict[str, str]]:
    base = list(CURATED_CATALOG.get(asset_class, []))
    q = query.strip()
    if len(q) < 2:
        return base

    q_lower = q.lower()
    filtered = [item for item in base if q_lower in item["name"].lower() or q_lower in item["code"].lower()]

    if asset_class == "mutual_fund":
        try:
            resp = httpx.get("https://api.mfapi.in/mf/search", params={"q": q}, timeout=5.0)
            if resp.status_code == 200:
                existing_codes = {i["code"] for i in filtered}
                for row in (resp.json() or [])[:12]:
                    code = str(row["schemeCode"])
                    if code not in existing_codes:
                        filtered.append({
                            "name": str(row["schemeName"]),
                            "code": code,
                            "source": "mfapi",
                            "platform": "AMFI",
                        })
        except Exception:
            pass
    elif asset_class == "debt":
        debt_keywords = (
            "bond", "gilt", "liquid", "debt", "overnight", "money market",
            "short term", "short duration", "treasury", "credit", "corporate",
            "psu", "ultra short", "low duration", "floating", "medium duration",
            "long duration", "dynamic bond",
        )
        try:
            resp = httpx.get("https://api.mfapi.in/mf/search", params={"q": q}, timeout=5.0)
            if resp.status_code == 200:
                existing_codes = {i["code"] for i in filtered}
                for row in (resp.json() or [])[:25]:
                    name = str(row["schemeName"])
                    code = str(row["schemeCode"])
                    if code not in existing_codes and any(k in name.lower() for k in debt_keywords):
                        filtered.append({
                            "name": name,
                            "code": code,
                            "source": "mfapi",
                            "platform": "AMFI",
                        })
        except Exception:
            pass
    elif asset_class in ("equity", "etf", "commodity", "bond"):
        commodity_keywords = (
            "gold", "silver", "crude", "oil", "copper", "metal", "commodity",
            "bullion", "natural gas", "gc=", "si=", "cl=", "hg=", "goldbees", "silverbees",
        )
        bond_keywords = (
            "bond", "gilt", "treasury", "sgb", "bharat bond", "gsec", "g-sec",
            "sdl", "debenture", "fixed",
        )
        excluded_equity_terms = ("mutual fund", "etf", "gold", "silver", "gilt", "bond", "liquid")
        try:
            resp = httpx.get(
                "https://query1.finance.yahoo.com/v1/finance/search",
                params={"q": q, "quotesCount": 12, "newsCount": 0},
                headers=YAHOO_HEADERS,
                timeout=5.0,
            )
            if resp.status_code == 200:
                existing_codes = {i["code"] for i in filtered}
                for quote in (resp.json().get("quotes") or []):
                    sym = str(quote.get("symbol") or "")
                    qtype = str(quote.get("quoteType") or "").upper()
                    nm = str(quote.get("shortname") or quote.get("longname") or sym)
                    hay = f"{nm} {sym}".lower()
                    if not sym or sym in existing_codes:
                        continue
                    if asset_class == "equity":
                        if qtype != "EQUITY" or sym.upper().startswith("0P"):
                            continue
                        if any(term in nm.lower() for term in excluded_equity_terms):
                            continue
                    elif asset_class == "etf":
                        if qtype != "ETF":
                            continue
                    elif asset_class == "commodity":
                        if qtype not in ("FUTURE", "ETF", "COMMODITY") or not any(k in hay for k in commodity_keywords):
                            continue
                    elif asset_class == "bond":
                        if qtype not in ("ETF", "BOND") or not any(k in hay for k in bond_keywords):
                            continue
                    filtered.append({
                        "name": f"{nm} ({sym})",
                        "code": sym,
                        "source": "yahoo",
                        "platform": str(quote.get("exchDisp") or "Market"),
                    })
                    existing_codes.add(sym)
        except Exception:
            pass

    return filtered


def fetch_live_price(code: str | None, source: str | None) -> tuple[float | None, str | None]:
    if not code or not code.strip():
        return None, None
    clean_code = code.strip()
    clean_source = (source or "").strip().lower()

    if clean_source == "mfapi" or (not clean_source and clean_code.isdigit()):
        if not re.fullmatch(r"[0-9]{4,12}", clean_code):
            return None, None
        try:
            resp = httpx.get(f"https://api.mfapi.in/mf/{clean_code}/latest", timeout=6.0)
            if resp.status_code == 200:
                rows = (resp.json() or {}).get("data") or []
                if rows:
                    return float(rows[0]["nav"]), str(rows[0].get("date") or "")
        except Exception:
            return None, None
        return None, None

    if clean_source == "yahoo" or ("." in clean_code or "=" in clean_code):
        if not re.fullmatch(r"[A-Za-z0-9.\-^=]{1,32}", clean_code):
            return None, None
        try:
            resp = httpx.get(
                f"https://query1.finance.yahoo.com/v8/finance/chart/{clean_code}",
                params={"interval": "1d", "range": "1d"},
                headers=YAHOO_HEADERS,
                timeout=6.0,
            )
            if resp.status_code == 200:
                result = ((resp.json() or {}).get("chart") or {}).get("result") or []
                if result:
                    meta = result[0].get("meta") or {}
                    price = meta.get("regularMarketPrice")
                    if price is not None:
                        from datetime import datetime, timezone
                        return float(price), datetime.now(timezone.utc).strftime("%d-%m-%Y %H:%M")
        except Exception:
            return None, None
    return None, None
