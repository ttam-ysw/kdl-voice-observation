export const motionTokens = Object.freeze({
  fast: 140, pressIn: 170, releaseBounce: 620, pageTransition: 2560,
  enterPop: 360, enterStagger: 170, pageRevealDelay: 1280, pageEnterDelay: 1400, pageEnterDuration: 460, pageEnterStartScale: .94, pageEnterPeak: 1.018, sheetEnter: 380, sheetStagger: 70,
  historyPopoverEnter: 460, historyPopoverCharge: 90, historyPopoverRelease: 116, historyPopoverExit: 460, historyPopoverContentDelay: 150, historyPopoverContentDuration: 260,
  recoveryCardDuration: 620, recoveryCardPeak: 1.045, recoveryCardPeakAt: .34,
  exportStatusMorph: 640, exportPreparingPreview: 1800,
  // The run itself keeps the r2 68% speed; the added time is a visible vertical charge.
  letterSpeed: .68, letterDuration: 1860, letterChargeStart: .27, letterRunStart: .55, recorderRevealDelay: 110,
  playerIconSwitch: 300,
  goPeak: 1.14, pressPeak: 1.085, softPressPeak: 1.05, releaseDip: .985, enterPeak: 1.04,
  glide: 'cubic-bezier(.4,0,.18,1)', land: 'cubic-bezier(.16,1,.3,1)',
  releaseScales: [1.085, .985, 1.014, 1],
  releaseOffsets: [0, .42, .7, 1],
  releaseEase: 'cubic-bezier(.33,0,.67,1)',
  softReleaseScales: [1.05, .993, 1.007, 1],
});
