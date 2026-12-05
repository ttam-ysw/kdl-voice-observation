import type { FanPose } from './types.ts';
export interface FanDimensions { width: number; height: number; cardWidth: number; cardHeight: number; count: number }
/** The established fan includes the complete rotated 40px selection envelope. */
export function fanGeometry({ width, height, cardWidth: w, cardHeight: h, count }: FanDimensions): FanPose[] {
  if (![width, height, w, h, count].every(Number.isFinite) || width < 0 || height < 0 || w <= 0 || h <= 0 || !Number.isInteger(count) || count < 0 || count > 5) throw Error('CARD_FAN_DIMENSIONS_INVALID');
  if (!count) return [];
  const spread = Math.min(55, Math.max(0, (width - w - 24 - 2 * Math.sin(Math.PI / 15) * (h * .9 + 40)) / Math.max(1, count - 1)));
  const bounds = (angle: number, pull: number) => {
    const radians = angle * Math.PI / 180, c = Math.cos(radians), s = Math.sin(radians);
    return [[0, 0], [w, 0], [0, h], [w, h]].map(([x, y]) => ({ x: w / 2 + (x! - w / 2) * c - (y! - h * .9 + pull) * s,
      y: h * .9 + (x! - w / 2) * s + (y! - h * .9 + pull) * c }));
  };
  const raw = Array.from({ length: count }, (_, layer) => {
    const angle = count === 1 ? 0 : (layer / (count - 1) - .5) * Math.min(24, (count - 1) * 12), left = layer * spread, top = Math.abs(angle) * 1.2;
    return { left, top, angle, layer, envelope: [...bounds(angle, 0), ...bounds(angle, -40)].map(p => ({ x: p.x + left, y: p.y + top })) };
  });
  const points = raw.flatMap(p => p.envelope), minX = Math.min(0, ...points.map(p => p.x)), maxX = Math.max(0, ...points.map(p => p.x));
  const minY = Math.min(0, ...points.map(p => p.y)), maxY = Math.max(0, ...points.map(p => p.y));
  const dx = (width - (maxX - minX)) / 2 - minX, dy = Math.max(6, (height - (maxY - minY)) / 2) - minY;
  return raw.map(({ left, top, angle, layer }) => ({ left: left + dx, top: top + dy, angle, layer }));
}
export function requestedPage(currentTarget: number, delta: number, pageCount: number): number {
  return pageCount === 2 ? 1 - currentTarget : Math.max(0, Math.min(pageCount - 1, currentTarget + delta));
}
