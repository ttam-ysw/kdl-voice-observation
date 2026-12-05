const tones = ['green', 'blue', 'red'] as const;
/** Stable classroom order keeps the same student color on preparation and capture pages. */
export function studentCardTone(index: number): typeof tones[number] {
  return tones[Math.max(0, index) % tones.length] ?? 'green';
}
