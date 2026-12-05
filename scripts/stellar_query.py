"""On-demand Gaia DR3 cone queries; no bulk downloads or repository writes."""
import csv
import io
import math
import urllib.parse
import urllib.request
from http_retry import read_bounded

ENDPOINT = "https://gea.esac.esa.int/tap-server/tap/sync"
FIELDS = "source_id,ref_epoch,ra,dec,parallax,parallax_error,pmra,pmdec,radial_velocity,ruwe,phot_g_mean_mag"

def query_url(ra, dec, radius, limit=1000):
    ra, dec, radius = map(float, (ra, dec, radius))
    if not (0 <= ra < 360 and -90 <= dec <= 90 and 0 < radius <= 5):
        raise ValueError("Invalid cone")
    if type(limit) is not int or not 1 <= limit <= 2000:
        raise ValueError("Invalid row limit")
    q = (f"SELECT TOP {limit+1} {FIELDS} FROM gaiadr3.gaia_source "
         f"WHERE 1=CONTAINS(POINT('ICRS',ra,dec),CIRCLE('ICRS',{ra},{dec},{radius})) "
         "ORDER BY phot_g_mean_mag,source_id")
    return ENDPOINT+"?"+urllib.parse.urlencode(dict(REQUEST="doQuery",LANG="ADQL",FORMAT="csv",QUERY=q))

def fetch_cone(ra, dec, radius, limit=1000):
    url = query_url(ra, dec, radius, limit)
    req = urllib.request.Request(url, headers={"Accept":"text/csv","User-Agent":"CosmosExplorer/3.4"})
    raw = read_bounded(req,max_bytes=2000000,timeout=60,attempts=2)
    reader = csv.DictReader(io.StringIO(raw.decode("utf-8-sig")))
    if set(FIELDS.split(","))-set(reader.fieldnames or []):
        raise ValueError("Unexpected provider schema")
    rows = []
    seen = set()
    for row in reader:
        sid = row["source_id"]
        if not sid.isdecimal() or sid in seen:
            raise ValueError("Invalid or duplicate source identifier")
        seen.add(sid)
        item = {"source_id":sid}
        for k in FIELDS.split(",")[1:]:
            v = row[k].strip()
            n = float(v) if v and v.lower() not in ("null","nan") else None
            if n is not None and not math.isfinite(n):
                raise ValueError("Nonfinite measurement")
            item[k] = n
        rows.append(item)
        if len(rows)>limit+1:
            raise ValueError("Provider exceeded requested bound")
    return {"provider":"gaia_dr3","frame":"ICRS","query_url":url,
            "truncated":len(rows)>limit,"records":rows[:limit]}

if __name__ == "__main__":
    assert "TOP+1001" in query_url(20, -10, 1)
    for args in [(360,0,1),(0,91,1),(0,0,6)]:
        try: query_url(*args)
        except ValueError: pass
        else: raise AssertionError("Invalid cone accepted")
    print("Query construction checks passed")
