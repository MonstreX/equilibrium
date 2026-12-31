import type { Texts } from "./index";
import { about } from "./ru/about";
import { core } from "./ru/core";
import { servers } from "./ru/servers";
import { settings } from "./ru/settings";
import { setup } from "./ru/setup";
import { window } from "./ru/window";
import { work } from "./ru/work";

export const ru: Texts = { ...about, ...core, ...servers, ...settings, ...setup, ...window, ...work };
