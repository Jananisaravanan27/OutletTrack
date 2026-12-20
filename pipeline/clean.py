"""Clean the four raw CSVs. Raw files are never edited; clean/ is fully rebuilt on every run.
Usage: python3 pipeline/clean.py
Every rule here is also written up in data/clean/CLEANING_REPORT.md."""
import re, math, json
from pathlib import Path
import pandas as pd

ROOT = Path(__file__).resolve().parent.parent
RAW, OUT = ROOT/'data/raw', ROOT/'data/clean'
OUT.mkdir(parents=True, exist_ok=True)
rep = []            # report lines
def say(s=''): rep.append(s)

TOWN = {'karur':'Karur','vellore':'Vellore','trichy':'Trichy','tiruchirappalli':'Trichy',
 'tirunelveli':'Tirunelveli','nellai':'Tirunelveli','erode':'Erode','coimbatore':'Coimbatore','cbe':'Coimbatore',
 'salem':'Salem','dindigul':'Dindigul','thanjavur':'Thanjavur','tanjore':'Thanjavur','tirupur':'Tirupur',
 'tiruppur':'Tirupur','chennai':'Chennai','madras':'Chennai','madurai':'Madurai','mdu':'Madurai'}

def parse_date(s):
    if pd.isna(s): return pd.NaT
    s = str(s).strip()
    for f in ('%Y-%m-%d','%d/%m/%Y','%d-%b-%y'):
        try: return pd.to_datetime(s, format=f)
        except ValueError: pass
    return pd.NaT

def clean_phone(p):
    if pd.isna(p): return None
    d = re.sub(r'\D','',str(p))
    if len(d) >= 12 and d.startswith('91'): d = d[2:]
    if len(d) == 11 and d.startswith('0'): d = d[1:]
    return d if len(d)==10 and d[0] in '6789' else None

def credit(c):
    if pd.isna(c): return None
    c = str(c).strip().lower()
    if c == 'cod': return 0
    m = re.match(r'(\d+)', c); return int(m.group(1)) if m else None

# ---------------- BDMs ----------------
bd = pd.read_csv(RAW/'bdms.csv', dtype=str)
bd.columns = ['bdm_code','name','territory','phone','joined']
bd['phone'] = bd['phone'].map(clean_phone)
bd['joined'] = bd['joined'].map(parse_date).dt.date
bd['territory'] = bd['territory'].str.strip().str.title()
say('## BDMs'); say(f'- {len(bd)} BDMs, one territory each (territory name = town name). Phones normalised to 10 digits; {bd.phone.isna().sum()} unusable ({", ".join(bd[bd.phone.isna()].bdm_code)}).')

# ---------------- Outlets ----------------
o = pd.read_csv(RAW/'outlets.csv', dtype=str)
o.columns = ['outlet_code','name','type','town_raw','owner','phone','onboarded','credit_raw','lat','lon','status_raw']
n0 = len(o)
o['town'] = o.town_raw.str.strip().str.lower().map(TOWN)
assert o.town.notna().all(), 'unmapped town'
say('\n## Outlets'); say(f'- {n0} rows. Town: {o.town_raw.nunique()} spellings -> {o.town.nunique()} towns.')
o['status'] = o.status_raw.str.strip().str.lower().fillna('unknown')
say(f'- Status: {o.status_raw.nunique()} spellings -> {o.status.nunique()} values; {(o.status=="unknown").sum()} blank kept as "unknown". Status is NOT trusted for priority (billing is used instead).')
o['credit_days'] = o.credit_raw.map(credit)
say(f'- Credit days: "COD"/"0" -> 0, "30 days" -> 30; {o.credit_days.isna().sum()} blank kept as unknown (NOT assumed 0).')
o['onboarded'] = o.onboarded.map(parse_date).dt.date
o['phone'] = o.phone.map(clean_phone)
say(f'- Owner phone: normalised to 10 digits; {o.phone.isna().sum()} unusable/missing -> these outlets cannot get an owner code (fallback path in app).')
o['lat'] = pd.to_numeric(o.lat); o['lon'] = pd.to_numeric(o.lon)
say(f'- Coordinates missing for {o.lat.isna().sum()} outlets: left blank, NOT guessed. They are routed by town and flagged "no map pin".')
o['name'] = o.name.str.strip()
miss = o.name.isna() | (o.name=='')
vl = pd.read_csv(RAW/'visit-log.csv', dtype=str)
fill = vl.dropna(subset=['Outlet Name']).drop_duplicates('Outlet Code').set_index('Outlet Code')['Outlet Name']
o.loc[miss,'name'] = o.loc[miss,'outlet_code'].map(fill)
o['name'] = o.name.fillna('Unnamed outlet')
say(f'- Missing outlet name: {miss.sum()} blank; refilled from the visit log where possible, otherwise "Unnamed outlet".')

# --- duplicates: late codes OA0801+ that repeat an earlier outlet (same owner + town, and same pin or same phone)
o['num'] = o.outlet_code.str[2:].astype(int)
canon, merged = {}, []
early, late = o[o.num<801], o[o.num>=801]
for _, r in late.iterrows():
    m = early[(early.town==r.town)&(early.owner==r.owner)&(early.name.str.lower().str.replace(r'\s*-\s*branch','',regex=True)==r['name'].lower().replace(' - branch',''))]
    if len(m)==1: canon[r.outlet_code] = m.iloc[0].outlet_code; merged.append((r.outlet_code, m.iloc[0].outlet_code, r['name']))
say(f'- Duplicate outlets: {len(canon)} of the last 20 codes (OA0801-OA0820) repeat an earlier outlet (same name, owner, town). Merged into the earlier code; the old code is kept in `merged_from`. Billing and visits are re-pointed.')
for a,b_,n in merged: say(f'  - {a} -> {b_} ({n})')
o['merged_from'] = o.outlet_code.map({v:k for k,v in canon.items()})
dupe_codes = set(canon)
o = o[~o.outlet_code.isin(dupe_codes)].copy()
other = o[o.duplicated(['name','town'], keep=False)]
say(f'- {len(other)} further outlets share name+town with another but have a different owner; treated as separate shops (common names), not merged.')
# shared coordinates (the "shared wall" case)
pin = o.dropna(subset=['lat']); shared = pin[pin.duplicated(['lat','lon'], keep=False)]
say(f'- {len(shared)} outlets still share exact coordinates with another -> GPS cannot tell them apart; this is why proof of visit uses the owner code, not location.')
o['has_pin'] = o.lat.notna(); o['has_phone'] = o.phone.notna()
o = o.drop(columns=['town_raw','credit_raw','status_raw','num'])

# ---------------- Billing ----------------
b = pd.read_csv(RAW/'billing-monthly.csv', dtype={'Outlet Code':str})
b.columns = ['outlet_code','month','units','value']
b['outlet_code'] = b.outlet_code.replace(canon)
ov = b.duplicated(['outlet_code','month']).sum()
b = b.groupby(['outlet_code','month'], as_index=False).agg(units=('units','sum'), value=('value','sum'))
say('\n## Billing'); say(f'- {len(b)} outlet-month rows (Feb-Jul 2026). Rows re-pointed from merged duplicates; {ov} outlet-month collisions summed.')
say(f'- Meaning: units = phones invoiced to the outlet that month, value = invoice total in rupees (about Rs 62k-1.29 lakh per phone). It is SALES, not payments. There is no dues column.')
z = (b.value<=0).sum(); b = b[b.value>0]
say(f'- {z} zero-value rows dropped; a missing month means "no billing that month".')
assert b.outlet_code.isin(o.outlet_code).all()

# ---------------- Visits ----------------
v = pd.read_csv(RAW/'visit-log.csv', dtype=str)
v.columns = ['visit_id','bdm_code','bdm_name','outlet_code','outlet_name','date_raw','check_in','duration','purpose_raw','remarks']
v['outlet_code'] = v.outlet_code.replace(canon)
v['date'] = v.date_raw.map(parse_date)
v['duration'] = pd.to_numeric(v.duration)
PUR = {'routine visit':'Routine visit','routine':'Routine visit','followup':'Follow-up','follow up':'Follow-up',
       'new onboarding':'New onboarding','collection':'Collection','order':'Order','complaint':'Complaint','stock check':'Stock check'}
v['purpose'] = v.purpose_raw.str.strip().str.lower().map(PUR).fillna('Not recorded')
say('\n## Visit log (kept, never deleted: every row is flagged so the boss can see WHY it is doubtful)')
say(f'- {len(v)} rows. Dates: 2 formats -> one. Purpose: {v.purpose_raw.nunique()} spellings -> {v.purpose.nunique()} values; {(v.purpose=="Not recorded").sum()} blank.')
v = v.merge(o[['outlet_code','town']], on='outlet_code').merge(bd[['bdm_code','territory']], on='bdm_code')
hr = pd.to_datetime(v.check_in, format='%H:%M', errors='coerce').dt.hour
v['hour'] = hr
v['f_duplicate']   = v.duplicated(['bdm_code','outlet_code','date'], keep='first')
v['f_territory']   = v.town != v.territory
v['f_odd_hour']    = (hr<8)|(hr>=19)
v['f_sunday']      = v.date.dt.dayofweek==6
day_n = v.groupby(['bdm_code','date']).visit_id.transform('size'); v['f_overload'] = day_n>12
v['f_multi_town']  = v.groupby(['bdm_code','date']).town.transform('nunique')>1
v['f_closed_long'] = (v.remarks=='shop closed')&(v.duration>=15)
v['f_missing']     = v.check_in.isna()|v.duration.isna()|(v.purpose=='Not recorded')
v['f_verified']    = False   # the old log has no proof; every historical visit is unverified by definition
flags = [c for c in v.columns if c.startswith('f_') and c!='f_verified']
say('- Flags added (row kept, flag set):')
for c in flags: say(f'  - `{c}`: {int(v[c].sum())}')
say(f'- Rows with at least one flag: {int(v[flags].any(axis=1).sum())} of {len(v)}. `f_verified` is false for all: the old log has no proof of visit.')
v = v.drop(columns=['date_raw','purpose_raw','territory','hour'])
v['date'] = v.date.dt.date

# ---------------- Write ----------------
o.to_csv(OUT/'outlets.csv', index=False); b.to_csv(OUT/'billing.csv', index=False)
v.to_csv(OUT/'visits.csv', index=False); bd.to_csv(OUT/'bdms.csv', index=False)
(OUT/'CLEANING_REPORT.md').write_text('# Cleaning report\n\nGenerated by `pipeline/clean.py`. Raw files in `data/raw/` are untouched.\n\n'+'\n'.join(rep)+'\n')
print('\n'.join(rep)); print('\nfinal:', {'outlets':len(o),'billing':len(b),'visits':len(v),'bdms':len(bd)})
