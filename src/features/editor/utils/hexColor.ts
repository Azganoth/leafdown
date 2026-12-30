import { Decoration } from "@milkdown/kit/prose/view";

const HEX_COLOR = /(?<![\w#])#(?:[\da-f]{8}|[\da-f]{6}|[\da-f]{4}|[\da-f]{3})(?!\w)/giu;

export const hexColorDecorations = (text: string, start: number) =>
  Array.from(text.matchAll(HEX_COLOR), (match) => {
    const hex = match[0];
    const from = start + match.index;
    return Decoration.inline(from, from + hex.length, {
      class: "leafdown-hex",
      "data-hex": hex,
      style: `--leafdown-hex: ${hex}`,
    });
  });

const round = (value: number) => Number(value.toFixed(2));

const formatHsl = (red: number, green: number, blue: number, suffix: string) => {
  const max = Math.max(red, green, blue);
  const min = Math.min(red, green, blue);
  const delta = max - min;
  const lightness = (max + min) / (2 * 255);
  const saturation = delta === 0 ? 0 : delta / (255 - Math.abs(max + min - 255));
  let hue = 0;
  if (delta !== 0) {
    if (max === red) hue = (green - blue) / delta;
    else if (max === green) hue = 2 + (blue - red) / delta;
    else hue = 4 + (red - green) / delta;
    hue = (hue * 60 + 360) % 360;
  }
  return `hsl(${round(hue)} ${round(saturation * 100)}% ${round(lightness * 100)}%${suffix})`;
};

export const describeHexColor = (hex: string) => {
  const digits = hex.slice(1);
  const expanded =
    digits.length <= 4
      ? digits
          .split("")
          .map((digit) => digit.repeat(2))
          .join("")
      : digits;
  const [red, green, blue, alpha = 255] = expanded
    .match(/../gu)!
    .map((part) => Number.parseInt(part, 16));
  const opacity = Math.round((alpha * 100) / 255);
  const suffix = alpha === 255 ? "" : ` / ${Number((alpha / 255).toFixed(3))}`;
  return {
    opacity,
    hsl: formatHsl(red, green, blue, suffix),
    rgb: `rgb(${red} ${green} ${blue}${suffix})`,
  };
};
