import { zoomDirection } from "@shared/keys";
import { resized, SECTIONS, type Section } from "@shared/sections";
import { changeSettings, settingsNow } from "./state";

/** A mouse wheel gives about 100 per notch, a touchpad many small steps. */
const WHEEL_STEP = 50;

function sectionOf(element: Element | null | undefined): Section {
  const name = element?.closest<HTMLElement>("[data-section]")?.dataset.section;
  return SECTIONS.find((section) => section === name) ?? "interface";
}

/** The section under the mouse pointer or, if that is outside of the window, the one that has the focus. */
function sectionInUse(): Section {
  const under = [...document.querySelectorAll(":hover")].at(-1);
  return sectionOf(under ?? document.activeElement);
}

/** Ctrl+wheel and Ctrl with plus, minus and zero change the size of one section and leave the others as they are. */
export function connectZoom(): () => void {
  let wheel = 0;
  let turned: Section | undefined;

  const change = (section: Section, direction: 1 | -1 | 0) =>
    changeSettings(resized(settingsNow(), section, direction));
  const onKey = (event: KeyboardEvent) => {
    const direction = zoomDirection(event);
    if (direction === null) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    change(sectionInUse(), direction);
  };
  const onWheel = (event: WheelEvent) => {
    if (!event.ctrlKey) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    const section = sectionOf(event.target as Element);
    if (section !== turned) wheel = 0;
    turned = section;
    wheel += event.deltaY;
    if (Math.abs(wheel) < WHEEL_STEP) return;
    change(section, wheel < 0 ? 1 : -1);
    wheel = 0;
  };
  window.addEventListener("keydown", onKey, { capture: true });
  window.addEventListener("wheel", onWheel, { capture: true, passive: false });
  return () => {
    window.removeEventListener("keydown", onKey, { capture: true });
    window.removeEventListener("wheel", onWheel, { capture: true });
  };
}
