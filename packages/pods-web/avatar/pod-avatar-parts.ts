export const silhouettes = {
  none: "Original",
  mouse: "Mouse ears",
  hare: "Hare ears",
  cat: "Cat ears",
  bear: "Bear ears",
  sprout: "Sprout",
  pixel: "Pixel",
  robot: "Robot",
};

export const markings = {
  none: "None",
  blush: "Rosy cheeks",
  freckles: "Freckles",
  whiskers: "Whiskers",
  stripes: "Stripes",
};

export const accessories = {
  none: "None",
  glasses: "Round glasses",
  shades: "Sunglasses",
  visor: "Visor",
  headphones: "Headphones",
  crown: "Crown",
  bow: "Bow tie",
  scarf: "Scarf",
};

export interface AvatarParts {
  silhouette: keyof typeof silhouettes;
  marking: keyof typeof markings;
  accessory: keyof typeof accessories;
}

const partsSuffix = /:pod:([a-z]+):([a-z]+):([a-z]+)$/;

export function baseAvatarSeed(seed: string): string {
  return seed.replace(partsSuffix, "");
}

export function avatarParts(seed: string): AvatarParts {
  const [, silhouette, marking, accessory] = partsSuffix.exec(seed) ?? [];
  return {
    silhouette: Object.hasOwn(silhouettes, silhouette ?? "") ? (silhouette as AvatarParts["silhouette"]) : "none",
    marking: Object.hasOwn(markings, marking ?? "") ? (marking as AvatarParts["marking"]) : "none",
    accessory: Object.hasOwn(accessories, accessory ?? "") ? (accessory as AvatarParts["accessory"]) : "none",
  };
}

export function withAvatarParts(seed: string, parts: AvatarParts): string {
  const base = baseAvatarSeed(seed);
  const { silhouette, marking, accessory } = parts;
  if (silhouette === "none" && marking === "none" && accessory === "none") return base;
  return `${base}:pod:${silhouette}:${marking}:${accessory}`;
}

export const nativeShapeLabels: Readonly<Record<string, string>> = {
  cercle: "Circle", galet: "Pebble", squircle: "Squircle", capsule: "Capsule", triangle: "Triangle",
  hexagone: "Hexagon", nuage: "Cloud", carre: "Square", losange: "Diamond", pentagone: "Pentagon",
  fantome: "Ghost", meduse: "Jellyfish", poulpe: "Octopus",
};

export const expressionLabels: Readonly<Record<string, string>> = {
  neutre: "Neutral", attentif: "Focused", surpris: "Surprised", excite: "Excited", heureux: "Happy",
  hilare: "Laughing", colere: "Angry", triste: "Sad", effraye: "Startled", mefiant: "Skeptical",
  confus: "Confused", curieux: "Curious", fier: "Proud", timide: "Shy", blase: "Unimpressed",
  somnolent: "Sleepy",
};
