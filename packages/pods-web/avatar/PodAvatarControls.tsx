import { For, createMemo } from "solid-js";
import { Button } from "@openbot/ui";
import type { AvatarColor } from "@openbot/contracts/ipc";
import { accessories, avatarParts, markings, silhouettes, withAvatarParts } from "@openbot/brand/pod-avatar-parts";
import { AgentAvatar } from "./AgentAvatar";

const plain = { silhouette: "none", marking: "none", accessory: "none" } as const;

const options = [
  { key: "silhouette", label: "Silhouette details", values: silhouettes },
  { key: "marking", label: "Markings", values: markings },
  { key: "accessory", label: "Accessory", values: accessories },
] as const;

export function PodAvatarControls(props: {
  seed: string;
  color: string;
  onSeedChange: (seed: string) => void;
}) {
  const parts = createMemo(() => avatarParts(props.seed));
  return <>
    <For each={options}>
      {({ key, label, values }) => <>
        <div class="avatar-editor-divider" />
        <div class="avatar-editor-heading"><span>{label}</span></div>
        <fieldset class="avatar-face-grid avatar-eyes-grid" aria-label={label}>
          <For each={Object.entries(values)}>
            {([id, name]) => {
              const seed = () => withAvatarParts(props.seed, { ...parts(), [key]: id });
              const selected = () => parts()[key] === id;
              return <Button type="button" variant="ghost" title={name} aria-label={name}
                aria-pressed={selected() ? "true" : "false"} class={["avatar-face-choice", { "avatar-choice-selected": selected() }]}
                onClick={() => props.onSeedChange(seed())}>
                <AgentAvatar seed={withAvatarParts(props.seed, { ...plain, [key]: id })}
                  color={props.color as AvatarColor} still transition="cut" motion="idle" />
              </Button>;
            }}
          </For>
        </fieldset>
      </>}
    </For>
  </>;
}
