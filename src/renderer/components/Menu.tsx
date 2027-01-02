import { type KeyboardEvent, type ReactNode, type Ref, useEffect, useId, useRef, useState } from "react";
import { Icon, type IconName } from "../icons/Icon";
import { Chevron } from "./Chevron";

interface Props {
  /** Read by screen readers and shown as a hint. */
  label: string;
  icon: ReactNode;
  className?: string;
  /** The class of the list. */
  look?: string;
  /** The list, for a place that opens it as well, see `showPopover`. */
  listRef?: Ref<HTMLDivElement>;
  /** Rendered only while the menu is open. */
  children: ReactNode;
}

/** A button with a drop-down. The browser closes it on Esc and on a click outside. */
export function Menu({ label, icon, className = "icon-button", look, listRef, children }: Props) {
  const id = useId();
  return (
    <>
      <button type="button" className={className} aria-label={label} title={label} popoverTarget={id}>
        {icon}
      </button>
      <MenuList id={id} ref={listRef} className={look}>
        {children}
      </MenuList>
    </>
  );
}

interface ListProps {
  id?: string;
  /** For a menu that has no button of its own, see `showPopover`. */
  ref?: Ref<HTMLDivElement>;
  className?: string;
  children: ReactNode;
}

export function MenuList({ id, ref, className = "menu", children }: ListProps) {
  const [open, setOpen] = useState(false);
  const onToggle = (event: { newState: string; target: EventTarget; currentTarget: EventTarget }) => {
    // Not that of a menu inside of this one.
    if (event.target === event.currentTarget) setOpen(event.newState === "open");
  };
  return (
    <div className={className} id={id} ref={ref} popover="auto" onToggle={onToggle}>
      {open && children}
    </div>
  );
}

/** Things that belong together. A line parts them from the group before. */
export function MenuGroup({ title, children }: { title?: string; children: ReactNode }) {
  return (
    <fieldset className="menu__group" aria-label={title}>
      {title && <p className="menu__title">{title}</p>}
      {children}
    </fieldset>
  );
}

/** What stands before the words, in a column of its own. Screen readers have the words. */
function ItemIcon({ icon }: { icon: IconName | ReactNode }) {
  return (
    <span className="menu__icon" aria-hidden="true">
      {typeof icon === "string" ? <Icon name={icon as IconName} /> : icon}
    </span>
  );
}

/** The menu with everything it stands in. */
export function closeMenu(item: HTMLElement): void {
  const outer = item.parentElement?.closest<HTMLElement>("[popover]");
  if (!outer) return;
  closeMenu(outer);
  outer.hidePopover();
}

interface ItemProps {
  icon: IconName | ReactNode;
  /** The one of several that holds now. */
  chosen?: boolean;
  /** Its name where the words alone say too little. */
  label?: string;
  /** Muted, at the end of the row. */
  note?: string;
  /** Why it cannot be chosen now. */
  reason?: string;
  onSelect(): void;
  children: ReactNode;
}

export function MenuItem({ icon, chosen, label, note, reason, onSelect, children }: ItemProps) {
  return (
    <button
      type="button"
      className="menu__item menu__action"
      aria-current={chosen || undefined}
      aria-label={label}
      aria-description={reason ?? note}
      title={reason}
      disabled={reason !== undefined}
      onClick={(event) => {
        closeMenu(event.currentTarget);
        onSelect();
      }}
    >
      <ItemIcon icon={icon} />
      <span className="menu__text">{children}</span>
      {note && <span className="menu__note">{note}</span>}
      {chosen !== undefined && <span className="menu__mark">{chosen && <Icon name="check" />}</span>}
    </button>
  );
}

/** The pointer may cross other items on its way into the menu at the side: so long it stays, and theirs do not open. */
const CROSS_MS = 300;

interface SubMenuProps {
  icon: IconName | ReactNode;
  text: string;
  label?: string;
  note?: string;
  /** What a click does by itself; without it, it only opens the menu. */
  onSelect?(): void;
  children: ReactNode;
}

/** Takes the focus into the menu it stands in, as soon as its items are there. */
function FocusFirst() {
  const mark = useRef<HTMLSpanElement>(null);
  useEffect(() => mark.current?.parentElement?.querySelector("button")?.focus(), []);
  return <span ref={mark} hidden />;
}

/** An item with more of them beside it: they open when the pointer comes, with the right arrow key or with a click. */
export function SubMenu({ icon, text, label, note, onSelect, children }: SubMenuProps) {
  const item = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const timer = useRef<number>(undefined);
  /** With the keyboard: the focus goes along. */
  const [entered, setEntered] = useState(false);
  const stay = () => window.clearTimeout(timer.current);
  const open = () => {
    stay();
    if (item.current && !list.current?.matches(":popover-open")) list.current?.showPopover({ source: item.current });
  };
  const leave = () => {
    stay();
    timer.current = window.setTimeout(() => list.current?.hidePopover(), CROSS_MS);
  };
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const enter = () => {
    open();
    setEntered(true);
  };
  const point = () => {
    stay();
    setEntered(false);
    const other = item.current?.closest("[popover]")?.querySelector(".menu--side:popover-open");
    if (other && other !== list.current) timer.current = window.setTimeout(open, CROSS_MS);
    else open();
  };
  const onClick = ({ detail }: { detail: number }) => {
    if (onSelect && item.current) {
      closeMenu(item.current);
      onSelect();
    } else if (detail === 0) enter();
    else open();
  };
  const onKeyDown = (event: KeyboardEvent) => {
    const isInside = event.target !== item.current;
    // The browser would close it on Esc as well, but the focus would be lost.
    if (!(isInside ? ["ArrowLeft", "Escape"] : ["ArrowRight"]).includes(event.key)) return;
    event.preventDefault();
    if (!isInside) return enter();
    list.current?.hidePopover();
    item.current?.focus();
  };
  return (
    <fieldset className="menu__more" onPointerEnter={point} onPointerLeave={leave} onKeyDown={onKeyDown}>
      <button
        type="button"
        ref={item}
        className="menu__item menu__action"
        aria-haspopup="true"
        aria-label={label}
        aria-description={note}
        onClick={onClick}
      >
        <ItemIcon icon={icon} />
        <span className="menu__text">{text}</span>
        {note && <span className="menu__note">{note}</span>}
        <Chevron />
      </button>
      <MenuList ref={list} className="menu menu--side">
        {children}
        {entered && <FocusFirst />}
      </MenuList>
    </fieldset>
  );
}
