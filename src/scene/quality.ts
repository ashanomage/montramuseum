// One place that decides how much the device can take. Phones get the same museum with fewer extra passes.
const coarse = typeof matchMedia !== "undefined" && matchMedia("(pointer: coarse)").matches;
const small = typeof innerWidth !== "undefined" && Math.min(innerWidth, innerHeight) < 700;
const cores = typeof navigator !== "undefined" ? navigator.hardwareConcurrency || 4 : 4;
const params = typeof location !== "undefined" ? new URLSearchParams(location.search) : new URLSearchParams();
const forced = params.get("q");

export const isTouch = coarse;
export const reducedMotion = typeof matchMedia !== "undefined" && matchMedia("(prefers-reduced-motion: reduce)").matches;

const low = forced ? forced === "low" : (coarse && small) || cores <= 4;
// phones and tablets (iOS reloads or kills the tab when the page uses too much GPU memory)
const mobile = coarse || (typeof navigator !== "undefined" && /iPhone|iPad|iPod|Android/i.test(navigator.userAgent));

export const quality = {
  low,
  mobile,
  dpr: (mobile ? [1, 1.5] : [1, 2]) as [number, number],
  /** lightmaps ship at 4096; decode them smaller where memory is tight (7 maps: 4096 = ~600 MB, 1024 = ~40 MB) */
  lightmapSize: mobile ? 1536 : 4096,
  /** info walls: canvas scale and how close they must be to get a live texture */
  wallScale: mobile ? 0.75 : 1,
  wallNear: mobile ? 22 : 30,
  wallFar: mobile ? 28 : 42,
  ringSize: mobile ? 1024 : 2048,
  aniso: mobile ? 4 : 8,
  reflections: forced === "high" ? true : !mobile,
  reflRes: mobile ? 0.35 : 0.5,
  bloom: true,
  beams: !mobile || !low,
  embers: !mobile || !low,
};
