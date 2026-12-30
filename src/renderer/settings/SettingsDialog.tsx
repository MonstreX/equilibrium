import { DEFAULT_SETTINGS } from "@shared/defaults";
import { isSettingsKey } from "@shared/keys";
import { t } from "@shared/texts";
import type { Settings } from "@shared/types";
import { Fragment, useEffect, useId, useRef, useState } from "react";
import { Modal } from "../components/Dialogs";
import { IconButton } from "../components/IconButton";
import { bridge, changeSettings, useSettings, useView } from "../state";
import type { Item } from "./controls";
import { findSettings, PAGES, type PageId } from "./pages";
import { hintOf, nameOf } from "./words";

const show = (settingsPage: PageId | null) => useView.setState({ settingsPage });

/** Ctrl+comma opens the settings, unless a question is waiting for its answer. */
function useSettingsKey(): void {
  useEffect(() => {
    const open = () => {
      if (!document.querySelector("dialog[open]")) show("general");
    };
    const onKey = (event: KeyboardEvent) => {
      if (!isSettingsKey(event)) return;
      event.preventDefault();
      event.stopPropagation();
      open();
    };
    window.addEventListener("keydown", onKey, { capture: true });
    // A page of the browser has the keys for itself.
    const forget = bridge.on("settingsKey", open);
    return () => {
      window.removeEventListener("keydown", onKey, { capture: true });
      forget();
    };
  }, []);
}

export function SettingsDialog() {
  const page = useView((view) => view.app && view.settingsPage);
  useSettingsKey();
  return page ? <SettingsWindow page={page} /> : null;
}

function SettingsWindow({ page }: { page: PageId }) {
  const [query, setQuery] = useState("");
  const searches = query.trim() !== "";
  const shown = searches ? findSettings(query) : PAGES.filter(({ id }) => id === page);
  const open = (id: PageId) => {
    setQuery("");
    show(id);
  };
  return (
    <Modal title={t().settings.title} onClose={() => show(null)} look="settings">
      <div className="settings">
        <div className="settings__side">
          <input
            className="field"
            type="search"
            aria-label={t().settings.search}
            placeholder={t().settings.search}
            data-first-focus
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
          <nav className="settings__pages" aria-label={t().settings.title}>
            {PAGES.map(({ id }) => (
              <button
                key={id}
                type="button"
                className="settings__page"
                aria-current={!searches && id === page ? "page" : undefined}
                onClick={() => open(id)}
              >
                {t().settings.pages[id]}
              </button>
            ))}
          </nav>
        </div>
        {/* Another page begins at its start. */}
        <div className="settings__list" key={searches ? "found" : page}>
          {shown.map(({ id, items }) => (
            <section key={id} className="settings__group" aria-label={t().settings.pages[id]}>
              <h3 className="settings__title">{t().settings.pages[id]}</h3>
              {items.map((item, place) => (
                <Fragment key={item.id}>
                  {item.group && item.group !== items[place - 1]?.group && (
                    <h4 className="settings__part">{t().settings.groups[item.group]}</h4>
                  )}
                  <Setting item={item} page={id} onOpen={searches ? () => open(id) : undefined} />
                </Fragment>
              ))}
            </section>
          ))}
          <p className="remark" role="status">
            {shown.length === 0 && t().settings.nothing}
          </p>
        </div>
      </div>
    </Modal>
  );
}

const isChanged = (settings: Settings) => (name: keyof Settings) =>
  JSON.stringify(settings[name]) !== JSON.stringify(DEFAULT_SETTINGS[name]);

interface SettingProps {
  item: Item;
  page: PageId;
  /** Leads to the page; only among the results of a search. */
  onOpen?(): void;
}

function Setting({ item: { id, names, hasParts, draw, wide, asks }, page, onOpen }: SettingProps) {
  const settings = useSettings();
  const field = useId();
  // Fields keep what is being typed; after a reset they begin anew.
  const [resets, setResets] = useState(0);
  const control = useRef<HTMLDivElement>(null);
  // The button that had the focus goes away with the reset.
  useEffect(() => {
    if (resets > 0) control.current?.querySelector<HTMLElement>("input, select, button")?.focus();
  }, [resets]);
  const [label, hint] = [nameOf(id), hintOf(id)];
  const changed = !hasParts && names.some(isChanged(settings));
  const reset = () => {
    changeSettings(Object.fromEntries(names.map((name) => [name, DEFAULT_SETTINGS[name]])));
    setResets((count) => count + 1);
  };
  return (
    <div className={`setting${wide ? " setting--wide" : ""}${changed ? " setting--changed" : ""}`}>
      <div className="setting__words">
        {/* The title of its page already names a setting that is the whole page. */}
        {wide ? id !== page && <p>{label}</p> : <label htmlFor={field}>{label}</label>}
        {hint && <p className="setting__hint">{hint}</p>}
      </div>
      {changed && (
        <IconButton
          icon="undo"
          label={t().settings.resetOne(label)}
          title={t().settings.reset}
          className="setting__reset"
          onClick={reset}
        />
      )}
      <div className="setting__control" ref={control}>
        {asks && onOpen ? (
          <button type="button" className="button" onClick={onOpen}>
            {t().settings.openPage(t().settings.pages[page])}
          </button>
        ) : (
          <Fragment key={resets}>{draw(field)}</Fragment>
        )}
      </div>
    </div>
  );
}
