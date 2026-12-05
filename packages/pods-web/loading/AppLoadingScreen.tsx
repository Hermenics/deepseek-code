import { createEffect, onSettled, Show } from "solid-js";
import { documentStillFaces } from "../../document-rendering";
import "./whale-loading.css";

export interface AppLoadingScreenProps {
  ready?: boolean;
  onExited?: () => void;
  onMountViews?: () => void;
  scene?: "pile" | "thinking" | "quiet";
  title?: string;
  label?: string;
  detail?: string;
  exit?: "playToEnd" | "holdThenFade" | "fade";
  immediate?: boolean;
  seed?: number;
}

export function AppLoadingScreen(props: AppLoadingScreenProps) {
  let host!: HTMLDivElement;
  createEffect(() => props.ready, (ready) => {
    if (!ready) return;
    props.onMountViews?.();
    const timer = window.setTimeout(() => props.onExited?.(), 240);
    return () => window.clearTimeout(timer);
  });
  createEffect(() => props.scene !== "quiet" && !documentStillFaces(), (enabled) => {
    if (!enabled) return;
    let disposed = false;
    let stop: (() => void) | undefined;
    onSettled(() => {
      void import("./whale-scene.js").then(({ swim }) => {
        if (!disposed && host?.isConnected) stop = swim(host);
      }).catch(() => { /* The illustrated loading screen remains available without WebGL. */ });
    });
    return () => { disposed = true; stop?.(); };
  });
  return <main class="pod-ocean-loading" data-leaving={props.ready ? "" : undefined}
    role="status" aria-live="polite" aria-busy={!props.ready}>
    <div class="pod-ocean-stage" ref={(el) => { host = el; }} aria-hidden="true" />
    <div class="pod-ocean-status">
      <span>{props.title ?? props.label ?? "Loading DeepSeek Pods"}</span>
      <Show when={props.detail}><small>{props.detail}</small></Show>
    </div>
  </main>;
}
