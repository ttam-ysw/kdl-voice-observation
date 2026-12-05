export interface StudentCard {
  id: string; name: string; number: string | number; tone: string; caption?: string;
  selected?: boolean; disabled?: boolean; actionOnly?: boolean; testId?: string; actionTestId?: string;
}
export type CardDock = 'fan' | 'detail' | 'staged' | 'pending' | 'floating' | 'parked';
export type FaceSide = 0 | 1;
export interface FanPose { left: number; top: number; angle: number; layer: number }
export const cardMotion = Object.freeze({ deal: 560, dealStagger: 70, flip: 600, flipStagger: 85,
  detailOpen: 850 / 1.15, detailClose: 480 / 1.15, pull: 32,
  glide: 'cubic-bezier(.4,0,.18,1)', land: 'cubic-bezier(.16,1,.3,1)', relocate: 'cubic-bezier(.22,.75,.2,1)' });
