// Website switches. Change a value and commit to update the site.
window.SITE = {
  // Gearleaf store switch.
  //   false = "Coming soon": the card button is disabled and the /gearleaf
  //           store page shows no buy or download buttons.
  //   true  = live: the card opens the store and people can buy and download.
  GEARLEAF_LIVE: false,

  // Leafious paid plans switch.
  //   false = Leafious is in beta: free, no trial or prices shown, and the
  //           Leafious subscribe page says there's nothing to buy right now.
  //   true  = paid: the card shows the free trial and prices, and people can subscribe.
  LEAFIOUS_PAID: false,

  // Leafious downloads, one switch per platform:
  //   false = invite-only beta (button sends a beta application email)
  //   true  = public (button downloads the newest installer for that platform,
  //           through 4leafsoftware.com/download/windows or /download/android)
  // Another product can get download switches the same way: add a block like
  // this one with its own name, then put  downloads: 'thatname'  on it in products.js.
  leafious: {
    windows: true,
    android: true,
    ios: false
  },

  // Street Folk download (Windows only). false = no download button.
  streetfolk: { windows: true },

  // iOS can't download an installer from a website. When ios is true,
  // the iOS button opens this link (your App Store or TestFlight link).
  iosLink: '',

  // Where the "Get in touch" button sends email. Leave empty to use betaEmail.
  contactEmail: '',

  // Where beta applications go.
  betaEmail: 'carleaf94@gmail.com'
};
