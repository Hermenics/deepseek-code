import { createEffect, createSignal, onSettled, Show } from "solid-js";
import { EXPRESSION_BY_ID, type BotExpression, type ExpressionId } from "@norbert_bodziony/bloub";
import { avatarParts, type AvatarParts } from "@openbot/brand/pod-avatar-parts";
import type { AgentProfile } from "../../data";
import { useAmbientMotion } from "../../ambient-motion";
import { documentFocused } from "../../document-focus";
import { documentStillFaces } from "../../document-rendering";
import { PodComputer } from "../../../../../pods-web/PodComputer";
import { AgentAvatar } from "./AgentAvatar";

const startled: BotExpression = { ...EXPRESSION_BY_ID.get("effraye")!, gaze: { yaw: 0, pitch: 34, roll: -4 } };
const accessoryGestures = {
  none: "hop", crown: "toss", glasses: "adjust", shades: "peek",
  visor: "scan", headphones: "listen", bow: "straighten", scarf: "flutter",
} as const satisfies Record<AvatarParts["accessory"], string>;

type Gesture = typeof accessoryGestures[AvatarParts["accessory"]] | "land" | "rest";
// CSS keyframes and expression changes share the same clock, including repeated beats.
const durationMs: Record<Exclude<Gesture, "rest">, number> = {
  hop: 4900, toss: 3900, land: 1600, adjust: 5200, peek: 5700,
  scan: 6000, listen: 6400, straighten: 5100, flutter: 6000,
};
const expressions: Partial<Record<Gesture, ExpressionId | BotExpression>> = {
  toss: startled, land: "heureux", adjust: "curieux", peek: "fier", scan: "attentif",
  listen: "heureux", straighten: "fier", flutter: "surpris",
};

export function PodChatAvatar(props: {
  agent: AgentProfile;
  status: string;
  settingsLabel: string;
  onOpen: () => void;
}) {
  const ambient = useAmbientMotion();
  const media = window.matchMedia("(prefers-reduced-motion: reduce)");
  const [reduced, setReduced] = createSignal(media.matches);
  const [gesture, setGesture] = createSignal<Gesture>("rest");
  onSettled(() => {
    const sync = () => setReduced(media.matches);
    media.addEventListener("change", sync);
    return () => media.removeEventListener("change", sync);
  });
  const moving = () => props.status === "Thinking" && !props.agent.avatarUrl && !reduced()
    && !documentStillFaces() && ambient() && documentFocused();
  createEffect(
    () => moving() ? [props.agent.id, avatarParts(props.agent.avatarSeed).accessory].join("/") : "",
    (key) => {
      setGesture("rest");
      if (!key) return;
      let timer: number;
      const accessory = avatarParts(props.agent.avatarSeed).accessory;
      const special = accessoryGestures[accessory];
      let next = special;
      const perform = () => {
        if (next === "toss") {
          setGesture("toss");
          timer = window.setTimeout(() => {
            setGesture("land");
            timer = window.setTimeout(rest, durationMs.land);
          }, durationMs.toss);
        } else {
          setGesture(next);
          timer = window.setTimeout(rest, durationMs[next]);
        }
        next = next === "hop" ? special : "hop";
      };
      const rest = () => {
        setGesture("rest");
        timer = window.setTimeout(perform, 8200 + Math.random() * 3800);
      };
      timer = window.setTimeout(perform, 2000);
      return () => window.clearTimeout(timer);
    },
  );
  const gestureDuration = () => {
    const phase = gesture();
    return phase === "rest" ? undefined : durationMs[phase] + "ms";
  };
  return <div class="pod-float-anchor">
    <button type="button" class="pod-chat-float no-drag" aria-label={props.settingsLabel}
      title={props.agent.name} onClick={props.onOpen} data-gesture={gesture()}
      style={{ "--pod-gesture-duration": gestureDuration() }}>
      <span class="pod-float-body">
        <AgentAvatar agent={props.agent} expression={expressions[gesture()]} motion={moving() ? "always" : "idle"} />
      </span>
      <span class="pod-float-caption">
        <span class="pod-float-name" dir="auto">{props.agent.name}</span>
        <Show when={props.status}><span class="pod-float-status">{props.status}</span></Show>
      </span>
    </button>
    <PodComputer agent={props.agent} />
  </div>;
}
