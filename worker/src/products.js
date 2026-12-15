// Products sold through the 4Leaf store. To sell another program, add a block.
// This is the ONE place prices live. A product on the website that is NOT listed here
// is free: its downloads use the $0 checkout at /get/. List it here with a price
// above 0 and /get/ sends people to its paid store page instead.
//
//   name            shown on receipts and in PayPal
//   keyPrefix       start of the license key
//   keySalt         if set, keys are PREFIX-XXXXX-XXXXX-XXXXX-CCCCC where CCCCC is a checksum
//                   the program checks offline (SHA-256 of keySalt + the 15 letters)
//   liveFlag        the switch in the website's config.js. Nobody can buy while it's false.
//   lifetimePrice   one-time price in US dollars, as text ('299.00')
//   updatesPrice    Update & Priority Support price, as text
//   updatesInterval 'YEAR' or 'MONTH'
//   maxActivations  how many PCs one license can run on at once
export const PRODUCTS = {
  gearleaf: {
    name: 'Gearleaf',
    keyPrefix: 'GL',
    keySalt: 'fourleaf-gearleaf:',
    liveFlag: 'GEARLEAF_LIVE',
    lifetimePrice: '299.00',
    updatesPrice: '99.00',
    updatesInterval: 'YEAR',
    maxActivations: 2
  }
};
