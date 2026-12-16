// Tax rules in ONE place. Update a number here and every report follows.
// Research notes (Dec 2026, not a CPA's sign-off) are in the "4Leaf Tax & Compliance" plan.

// Where 4Leaf sells from. Illinois sellers charge the rate of their own location
// (86 Ill. Adm. Code 270.115) to every Illinois buyer. Buyers outside Illinois pay no tax
// until 4Leaf passes that state's threshold below.
export const HOME = {
  state: 'Illinois',
  location: 'Lansing, IL 60438 (Cook County)',
  // 6.25% state + 1.75% Cook County + 0.50% Lansing + 1.25% transit district (raised Aug 1, 2026).
  // Check it any time with the MyTax Illinois "Tax Rate Finder".
  defaultRate: '9.75'
};

// Program names for reports (the website's products.js ids). Programs sold in the store
// also have a name in products.js next to this file.
export const PROGRAM_NAMES = { leafious: 'Leafious', gearleaf: 'Gearleaf', codex: 'The Enigma Codex', leafcast: 'Leafcast', ringside: 'Ringside', chip: 'Chip' };

// Economic nexus: sales into a state above these numbers (most states: the last 12 months or
// this/last calendar year) mean registering there. As of Aug 2026. tx = transaction count,
// both = both tests must be passed. 0 = no state sales tax.
const T = (usd, tx, both) => ({ usd, tx: tx || null, both: !!both });
export const NEXUS = {
  Alabama: T(250000), Alaska: T(100000), Arizona: T(100000), Arkansas: T(100000, 200), California: T(500000),
  Colorado: T(100000), Connecticut: T(100000, 200, true), Delaware: T(0), 'District of Columbia': T(100000, 200),
  Florida: T(100000), Georgia: T(100000, 200), Hawaii: T(100000, 200), Idaho: T(100000), Illinois: T(100000),
  Indiana: T(100000), Iowa: T(100000), Kansas: T(100000), Kentucky: T(100000, 200), Louisiana: T(100000),
  Maine: T(100000), Maryland: T(100000, 200), Massachusetts: T(100000), Michigan: T(100000, 200), Minnesota: T(100000, 200),
  Mississippi: T(250000), Missouri: T(100000), Montana: T(0), Nebraska: T(100000, 200), Nevada: T(100000, 200),
  'New Hampshire': T(0), 'New Jersey': T(100000, 200), 'New Mexico': T(100000), 'New York': T(500000, 100, true),
  'North Carolina': T(100000), 'North Dakota': T(100000), Ohio: T(100000, 200), Oklahoma: T(100000), Oregon: T(0),
  Pennsylvania: T(100000), 'Puerto Rico': T(100000, 200), 'Rhode Island': T(100000, 200), 'South Carolina': T(100000),
  'South Dakota': T(100000), Tennessee: T(100000), Texas: T(500000), Utah: T(100000), Vermont: T(100000, 200),
  Virginia: T(100000, 200), Washington: T(100000), 'West Virginia': T(100000, 200), Wisconsin: T(100000), Wyoming: T(100000)
};
export const NEXUS_NOTES = {
  California: 'Starts taxing downloaded software and SaaS on Jan 1, 2027.',
  Colorado: 'Starts taxing downloaded software and SaaS on Jan 1, 2027.',
  Illinois: 'Home state: no threshold applies to your own Illinois sales.'
};
export const WATCH_AT = 0.7; // show "Watch" from 70% of a threshold

// Form 1099-K: PayPal files one only when BOTH are passed in a year.
export const FORM_1099K = { usd: 20000, tx: 200 };

// IRS estimated-tax periods (not the same as calendar quarters). Months are 1-12, due is next to the period.
export const IRS_PERIODS = [
  { name: 'Period 1', from: [1, 1], to: [3, 31], due: [4, 15, 0] },
  { name: 'Period 2', from: [4, 1], to: [5, 31], due: [6, 15, 0] },
  { name: 'Period 3', from: [6, 1], to: [8, 31], due: [9, 15, 0] },
  { name: 'Period 4', from: [9, 1], to: [12, 31], due: [1, 15, 1] }
];

// Schedule C lines the totals usually go on. The preparer has the final say.
export const SCHEDULE_C = {
  gross: 'Part I, line 1: Gross receipts',
  refunds: 'Part I, line 2: Returns and allowances',
  net_receipts: 'Part I, line 3',
  fees: 'Part II, line 10: Commissions and fees (PayPal)',
  sales_tax: 'Sales tax collected (owed to Illinois, not income)'
};
