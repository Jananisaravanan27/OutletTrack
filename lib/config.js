// Everything that is an ASSUMPTION lives here so it is easy to change and easy to point at in the README.
export const APP_TODAY = process.env.APP_TODAY || '2026-08-07';   // demo clock: Friday of the week after the data ends (31 Jul 2026)
export const DEMO_MODE = process.env.DEMO_MODE !== '0';           // show the owner's code on screen (simulated SMS)
export const PLAN_SIZE = 25;          // visits suggested per week (5 a day)
export const TOP_N = 20;              // "priority list" per BDM used for coverage
export const WEIGHTS = { value: 0.40, state: 0.35, due: 0.25 };
export const STATE_WEIGHT = { declining: 1.0, lapsed_recent: 0.9, active: 0.5, lapsed_old: 0.3, never: 0.1 };
export const DUE_DAYS = 30;           // a priority outlet is "due" after 30 days without a real visit
export const NOT_REAL = ['shop closed', 'owner not available']; // visits that did not include a conversation
export const MONTHS = ['2026-02', '2026-03', '2026-04', '2026-05', '2026-06', '2026-07'];

// ASSUMED checklists (max 5 each, tap answers). The brief says they differ by outlet type but did not supply them.
export const CHECKLISTS = {
  'General Trade': [
    'Went through last month\'s sales with the owner',
    'Asked what is holding sales back',
    'Agreed one support action (scheme, stock or display)',
    'Asked about payment due / collected',
    'Asked for the next order'],
  'Mobile Specialist': [
    'Went through last month\'s sales with the owner',
    'Checked stock and model mix (fast-moving iPhones in stock?)',
    'Asked about customer demand and competitor offers',
    'Agreed one support action',
    'Asked for the next order'],
  'Premium Reseller': [
    'Went through last month\'s sales with the owner',
    'Checked display and branding against norms',
    'Checked Pro / latest model availability',
    'Asked about payment due / collected',
    'Asked for the next order and discussed upcoming launches'],
  'Multi-Yard': [
    'Went through sales across the yards / branches',
    'Checked stock spread across yards',
    'Met the manager of each yard visited',
    'Asked about payment due / collected',
    'Asked for the next order']
};
export const UNVERIFIED_REASONS = {
  owner_not_available: 'Owner not available', no_phone: 'No working owner phone number',
  owner_refused: 'Owner declined the code', network: 'Network / SMS problem' };
