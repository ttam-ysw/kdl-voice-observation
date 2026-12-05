/** Approved homepage motion v1. Milliseconds and visual-only scale factors. */
export const introTokens = Object.freeze({
  total: 2000, logoHold: 300, logoTravel: 750, logoWidthRatio: .7, logoMaxWidth: 290,
  buttonDelay: 500, buttonDuration: 500, buttonPeak: 1.14,
  splashDelay: 720, splashDuration: 430, particleCount: 12, particleMin: 20, particleMax: 44,
  titleDelay: 880, titleDuration: 280, titlePeak: 1.04,
  textDelay: 1050, textDuration: 300, textPeak: 1.08,
  fieldDelay: 1350, fieldDuration: 500, fieldStagger: 120,
  settleDelay: 1820, settleDuration: 180, decodeLimit: 600, watchdog: 2800,
  glide: 'cubic-bezier(.4, 0, .18, 1)', land: 'cubic-bezier(.16, 1, .3, 1)',
});

export function splashParticles(radius) {
  return Array.from({ length: introTokens.particleCount }, (_, index) => {
    const angle = (index * 30 - 102 + (index % 3) * 5) * Math.PI / 180;
    const distance = introTokens.particleMin + (index * 7 % (introTokens.particleMax - introTokens.particleMin + 1));
    return { x: Math.cos(angle) * radius, y: Math.sin(angle) * radius,
      dx: Math.cos(angle) * distance, dy: Math.sin(angle) * distance,
      angle: angle * 180 / Math.PI + 90, width: 3 + index % 3, height: index % 3 ? 7 : 4 };
  });
}
