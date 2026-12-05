import { assistantClips, type AssistantMotion } from './assistant-player.ts';

const urls = import.meta.glob<string>('../assets/kdl-assistant/*/*.png', { eager: true, query: '?url', import: 'default' });
export function assistantFrameUrl(motion: AssistantMotion, index: number): string {
  const url = urls[`../assets/kdl-assistant/${motion}/${String(index).padStart(2, '0')}.png`];
  if (!url) throw new Error(`Missing assistant frame: ${motion}/${index}`);
  return url;
}

let loading: Promise<void> | undefined;
/** Cached per page; never attach frame playback to rendering or network activity. */
export function preloadAssistantFrames(): Promise<void> {
  loading ??= Promise.all(Object.entries(assistantClips).flatMap(([motion, clip]) => clip.durations.map((_, index) =>
    new Promise<void>((resolve, reject) => {
      const image = new Image();
      image.onload = () => { void image.decode().then(resolve, reject); };
      image.onerror = () => reject(new Error('Assistant frame unavailable'));
      image.src = assistantFrameUrl(motion as AssistantMotion, index);
    }),
  ))).then(() => undefined);
  return loading;
}
