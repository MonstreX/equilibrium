import type { Texts } from "./index";
import { about } from "./ru/about";
import { core } from "./ru/core";
import { settings } from "./ru/settings";
import { window } from "./ru/window";
import { work } from "./ru/work";

export const ru: Texts = { ...about, ...core, ...settings, ...window, ...work };
