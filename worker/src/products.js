// Products sold through the 4Leaf store. To sell another program, add a block.
//
//   name            shown on receipts and in PayPal
//   keyPrefix       start of the license key, e.g. GL -> GL-XXXX-XXXX-XXXX
//   liveFlag        the switch in the website's config.js. Nobody can buy while it's false.
//   lifetimePrice   one-time price in US dollars, as text ('149.00')
//   updatesPrice    yearly Update & Priority Support price, as text
//   updatesInterval 'YEAR' or 'MONTH'
//   maxActivations  how many PCs one license can run on at once
export const PRODUCTS = {
  gearleaf: {
    name: 'Gearleaf',
    keyPrefix: 'GL',
    liveFlag: 'GEARLEAF_LIVE',
    lifetimePrice: '149.00',
    updatesPrice: '49.00',
    updatesInterval: 'YEAR',
    maxActivations: 2
  }
};
