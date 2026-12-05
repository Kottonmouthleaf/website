// Website switches. Change a value and commit to update the site.
window.SITE = {
  // Leafious downloads, one switch per platform:
  //   false = invite-only beta (button sends a beta application email)
  //   true  = public (button downloads the newest installer for that platform)
  leafious: {
    windows: false,
    android: false,
    ios: false
  },

  // iOS can't download an installer from a website. When ios is true,
  // the iOS button opens this link (your App Store or TestFlight link).
  iosLink: '',

  // Where beta applications go.
  betaEmail: 'carleaf94@gmail.com'
};
