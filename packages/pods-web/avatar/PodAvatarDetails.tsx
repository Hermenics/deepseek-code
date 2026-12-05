import { Match, Show, Switch, createMemo, createUniqueId, type Accessor } from "solid-js";
import { avatarParts } from "@openbot/brand/pod-avatar-parts";
import "./pod-avatar.css";

type Point = { x: number; y: number };
export type AvatarContour = Accessor<readonly Point[]>;
export type AvatarEyes = Accessor<readonly Point[]>;

// Bloub samples its contour clockwise in 64 directions, starting at the right temple.
const at = (point: Point, scale = 1) => `translate(${point.x} ${point.y}) scale(${scale})`;
const ears = {
  bear: ["M-18 11C-39-2-31-32-12-34C8-36 21-13 12 8Z", "M-20-11C-26-26-6-30-3-15C0-3-15 0-20-11Z"],
  mouse: ["M-15 14C-46 2-42-32-21-43C5-55 29-28 16-1L9 9Z", "M-24-14C-32-32-9-43 2-27C12-11-14 2-24-14Z"],
  hare: ["M-12 12C-28-12-38-62-22-69C-5-75 12-34 14 8Z", "M-13-6Q-36-60-20-59Q-12-56 2-7Z"],
  cat: ["M-19 13L-25-35Q-26-43-19-39L20-10L13 12Z", "M-15-25L-12-3L3-11Z"],
};
export function PodAvatarSilhouette(props: { seed: string; color: string; flat: boolean; contour: AvatarContour }) {
  const gradient = createUniqueId();
  const part = () => avatarParts(props.seed).silhouette;
  const ear = () => ears[part() as keyof typeof ears];
  const points = createMemo(props.contour);
  const top = () => points()[48];
  const body = () => {
    const pts = points();
    const x = Math.min(...pts.map(p => p.x)), y = Math.min(...pts.map(p => p.y));
    const w = Math.max(...pts.map(p => p.x)) - x, h = Math.max(...pts.map(p => p.y)) - y;
    return `translate(${x + w / 2} ${y + h / 2}) scale(${w / 65} ${h / 65}) translate(-50 -50)`;
  };
  return <Show when={part() !== "none" && top()}>
    <g class="pod-avatar-silhouette" fill={props.flat ? props.color : `url(#${gradient})`}>
      <Show when={!props.flat}>
        <defs><linearGradient id={gradient} x2=".32" y2="1">
          <stop stop-color="var(--pod-avatar-highlight)" />
          <stop offset=".52" stop-color={props.color} />
          <stop offset="1" stop-color="var(--pod-avatar-shadow)" />
        </linearGradient></defs>
      </Show>
      <Show when={ear()}>{(paths) => <>
        <g transform={at(points()[40])}><path d={paths()[0]} /><path d={paths()[1]} fill="var(--pod-avatar-inner)" /></g>
        <g transform={at(points()[56]) + " scale(-1 1)"}><path d={paths()[0]} /><path d={paths()[1]} fill="var(--pod-avatar-inner)" /></g>
      </>}</Show>
      <Show when={part() === "pixel"}><path transform={body()} d="M25 17H75V26H86V37H95V76H84V86H16V76H5V37H14V26H25Z" /></Show>
      <Show when={part() === "sprout"}><path transform={at(top())} d="M-5 8V-6Q-42-7-41-41Q-14-40 0-20Q13-45 40-40Q36-10 6-6V8Z" /></Show>
      <Show when={part() === "robot"}><path transform={at(top())} d="M-6 8V-22H-14V-35H14V-22H6V8Z" /></Show>
    </g>
  </Show>;
}

export function PodAvatarEyewear(props: {
  seed: string;
  eyes: AvatarEyes;
}) {
  const shieldClip = createUniqueId();
  const shield = "M-54-13Q-51-21-38-21H38Q51-21 54-13L50 9Q47 19 35 19H-35Q-47 19-50 9Z";
  const accessory = () => avatarParts(props.seed).accessory;
  const fit = createMemo(() => {
    const [left, right] = props.eyes();
    if (!left || !right || ![left.x, left.y, right.x, right.y].every(Number.isFinite)) return null;
    const dx = right.x - left.x;
    const dy = right.y - left.y;
    const x = (left.x + right.x) / 2;
    const y = (left.y + right.y) / 2;
    const angle = Math.atan2(dy, dx) * 180 / Math.PI;
    const width = Math.max(.42, Math.min(1.25, Math.hypot(dx, dy) / 65));
    return `translate(${x} ${y}) rotate(${angle}) scale(${width} ${Math.max(.76, Math.min(1.08, width))})`;
  });
  return <Show when={fit()}>
    <g class="pod-avatar-eyewear" data-eyewear={accessory()} transform={fit()!}>
      <g class="pod-glasses-adjust">
      <Switch>
        <Match when={accessory() === "glasses" || accessory() === "shades"}>
          <path class="pod-avatar-eyewear-temples" d="M-57-8l-9-3M57-8l9-3M-10-5q10-9 20 0" />
          <path class="pod-avatar-eyewear-rims" data-tinted={accessory() === "shades" ? "" : undefined}
            d="M-55-10Q-54-22-32-21Q-10-21-10-8L-12 5Q-15 22-32 22Q-50 21-54 6ZM55-10Q54-22 32-21Q10-21 10-8L12 5Q15 22 32 22Q50 21 54 6Z" />
          <path class="pod-avatar-eyewear-sheen" d="M-49-12q8-6 19-5m44 5q8-6 19-5" />
        </Match>
        <Match when={accessory() === "visor"}>
          <path class="pod-avatar-eyewear-shield"
            d={shield} />
          <defs><clipPath id={shieldClip}><path d={shield} /></clipPath></defs>
          <g clip-path={`url(#${shieldClip})`}><path class="pod-visor-scan" d="M-66-22l-9 44" /></g>
          <path class="pod-avatar-eyewear-sheen" d="M-44-12q5-4 12-4h12" />
        </Match>
      </Switch>
      </g>
    </g>
  </Show>;
}

export function PodAvatarFaceDetails(props: { seed: string; contour: AvatarContour; eyes: AvatarEyes }) {
  const parts = createMemo(() => avatarParts(props.seed));
  const marking = () => parts().marking;
  const accessory = () => parts().accessory;
  const points = createMemo(props.contour);
  const top = () => points()[48];
  const bottom = () => points()[16];
  const cheeks = createMemo(() => {
    const [left, right] = props.eyes();
    if (!left || !right) return undefined;
    const width = Math.max(.65, Math.min(1.2, Math.hypot(right.x - left.x, right.y - left.y) / 65));
    return `translate(${(left.x + right.x) / 2} ${(left.y + right.y) / 2}) rotate(${Math.atan2(right.y - left.y, right.x - left.x) * 180 / Math.PI}) scale(${width})`;
  });
  const headphones = () => {
    const l = points()[32], r = points()[0], t = top();
    return `M${l.x} ${l.y} C${l.x} ${t.y * .7},${l.x * .58} ${t.y - 7},${t.x} ${t.y - 7} S${r.x} ${t.y * .7},${r.x} ${r.y}`;
  };
  const scarf = () => {
    const l = points()[24], r = points()[8], mid = bottom().y * .84;
    return `M${l.x} ${l.y-9} Q0 ${mid+2} ${r.x} ${r.y-9} v15 Q${r.x*.9} ${r.y+10} ${r.x*.72} ${r.y+12} Q0 ${mid+20} ${l.x} ${l.y+6}Z`;
  };
  return <Show when={top()}>
    <g class="pod-avatar-face-details">
      <Show when={cheeks() && marking() !== "none" && marking() !== "stripes"}>
        <g transform={cheeks()}>
          <Switch>
            <Match when={marking() === "blush"}><path class="pod-avatar-blush" d="M-59 21a12 6 0 1 0 24 0a12 6 0 1 0-24 0M35 21a12 6 0 1 0 24 0a12 6 0 1 0-24 0" /></Match>
            <Match when={marking() === "freckles"}><path class="pod-avatar-ink" d="M-54 18h1m8 7h1m5-10h1m75 0h1m5 10h1m8-7h1" /></Match>
            <Match when={marking() === "whiskers"}><path class="pod-avatar-ink" d="M-64 16l23 6m-26 9l26-3m105-12l-23 6m26 9l-26-3" /></Match>
          </Switch>
        </g>
      </Show>
      <Show when={marking() === "stripes"}><path transform={at(top())} class="pod-avatar-ink" d="M-17 20l5 12m12-18v14m17-8l-5 12" /></Show>
      <Switch>
        <Match when={accessory() === "headphones"}>
          <g class="pod-headset"><path class="pod-avatar-frames" d={headphones()} />
          <rect class="pod-avatar-dark" transform={at(points()[32])} x="-10" y="-17" width="21" height="40" rx="8" />
          <rect class="pod-avatar-dark" transform={at(points()[0])} x="-11" y="-17" width="21" height="40" rx="8" /></g>
        </Match>
        <Match when={accessory() === "crown"}><g transform={at(top())}><path class="pod-avatar-gold pod-float-crown" d="M-33 8l-6-28 23 9 16-22 16 22 23-9-6 28Q0 16-33 8Z" /></g></Match>
        <Match when={accessory() === "bow"}><g transform={at({x: bottom().x, y: bottom().y * .77})}><path class="pod-avatar-gold pod-bow" d="M-5-3l-24-12v30L-5 4h10l24 11v-30L5-3Z" /></g></Match>
        <Match when={accessory() === "scarf"}>
          <g transform={at({x: points()[8].x * .72, y: points()[8].y + 8})}>
            <path class="pod-scarf-tail" fill="#d95165" d="M-19-4Q-13 0 0-3L3 24L-7 21L-16 26Z" />
          </g>
          <path fill="#ef6a75" d={scarf()} />
        </Match>
        <Match when={["glasses", "shades", "visor"].includes(accessory())}><PodAvatarEyewear seed={props.seed} eyes={props.eyes} /></Match>
      </Switch>
    </g>
  </Show>;
}
