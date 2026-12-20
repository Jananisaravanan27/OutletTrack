"""Load data/clean/*.csv into SQLite (db/app.db). One command, no server needed.
Usage: python3 pipeline/build_db.py"""
import sqlite3, pandas as pd
from pathlib import Path
ROOT = Path(__file__).resolve().parent.parent
C, DB = ROOT/'data/clean', ROOT/'db/app.db'
DB.parent.mkdir(exist_ok=True); DB.unlink(missing_ok=True)
con = sqlite3.connect(DB)
con.executescript('''
PRAGMA foreign_keys=ON;
CREATE TABLE bdms(bdm_code TEXT PRIMARY KEY, name TEXT, territory TEXT, phone TEXT, joined TEXT);
CREATE TABLE outlets(outlet_code TEXT PRIMARY KEY, name TEXT, type TEXT, owner TEXT, phone TEXT, onboarded TEXT,
  lat REAL, lon REAL, status TEXT, credit_days INTEGER, town TEXT, merged_from TEXT, has_pin INTEGER, has_phone INTEGER);
CREATE TABLE billing_monthly(outlet_code TEXT REFERENCES outlets, month TEXT, units INTEGER, value INTEGER, PRIMARY KEY(outlet_code,month));
CREATE TABLE visits_history(visit_id TEXT PRIMARY KEY, bdm_code TEXT REFERENCES bdms, bdm_name TEXT, outlet_code TEXT REFERENCES outlets,
  outlet_name TEXT, check_in TEXT, duration REAL, remarks TEXT, date TEXT, purpose TEXT, town TEXT,
  f_duplicate INT, f_territory INT, f_odd_hour INT, f_sunday INT, f_overload INT, f_multi_town INT, f_closed_long INT, f_missing INT, f_verified INT);
CREATE INDEX ix_out_town ON outlets(town); CREATE INDEX ix_vis_out ON visits_history(outlet_code); CREATE INDEX ix_vis_bdm ON visits_history(bdm_code,date);
''')
def load(t, f):
    d = pd.read_csv(C/f); cols = [r[1] for r in con.execute(f'PRAGMA table_info({t})')]
    d = d[cols].astype(object).where(d[cols].notna(), None)
    for c in d.columns:
        if d[c].dtype==bool or set(d[c].dropna().unique())<= {True,False}: d[c]=d[c].map(lambda x: None if x is None else int(x))
    con.executemany(f'INSERT INTO {t} VALUES ({",".join("?"*len(cols))})', d.values.tolist()); print(t, len(d))
load('bdms','bdms.csv'); load('outlets','outlets.csv'); load('billing_monthly','billing.csv'); load('visits_history','visits.csv')
con.commit()
for q in ['select count(*) from outlets where credit_days is null','select town,count(*) from outlets group by 1 order by 2 desc limit 3','select count(*) from visits_history where f_verified=0']:
    print(q, con.execute(q).fetchall())
