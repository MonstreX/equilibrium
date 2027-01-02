import { t } from "@shared/texts";
import { type ReactNode, type SyntheticEvent, useEffect, useLayoutEffect, useRef } from "react";
import { closeError, useView } from "../state";
import { IconButton } from "./IconButton";

/** The errors, the newest at the end. An open dialog shows them itself: everything outside of it cannot be pressed. */
function Toasts() {
  const errors = useView((view) => view.errors);
  const list = useRef<HTMLDivElement>(null);
  const newest = errors.at(-1);
  // A dialog may have been scrolled away from the place of its messages.
  useEffect(() => {
    if (newest) list.current?.lastElementChild?.scrollIntoView({ block: "nearest" });
  }, [newest]);
  return (
    <div className="toasts" role="alert" ref={list}>
      {errors.map((error) => (
        <div key={error} className="toast">
          <span className="toast__text">{error}</span>
          <IconButton icon="close" label={t().words.closeMessage} onClick={() => closeError(error)} />
        </div>
      ))}
    </div>
  );
}

/**
 * Says that something is done, and goes away by itself. The element stays: screen readers follow its text. A dialog shows
 * its own at the same place, for it covers that of the window.
 */
function Notice() {
  const notice = useView((view) => view.notice);
  return (
    <p className={`notice${notice ? " notice--shown" : ""}`} role="status">
      {notice}
    </p>
  );
}

interface ModalProps {
  title: string;
  onClose(): void;
  /**
   * The window of the settings is larger and has no shade: the theme is seen behind it. One with a list is larger, too,
   * and that with a conversation is the largest. A picture takes what it needs.
   */
  look?: "settings" | "list" | "viewer" | "picture" | "marks" | "pull";
  children: ReactNode;
}

/** The native dialog keeps the focus inside, closes with Esc and gives the focus back. */
export function Modal({ title, onClose, look, children }: ModalProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const isTold = useView(({ errors }) => errors.length > 0);
  // The dialog gives the focus back only if it closes while it is still on the page.
  useLayoutEffect(() => {
    const element = dialog.current;
    element?.showModal();
    element?.querySelector<HTMLElement>("[data-first-focus]")?.focus();
    return () => element?.close();
  }, []);
  const cancel = (event: SyntheticEvent) => {
    // React tells it also of a dialog that one of this dialog has opened.
    if (event.target !== event.currentTarget) return;
    event.preventDefault();
    onClose();
  };
  return (
    <dialog
      className={`modal${look ? ` modal--${look}` : ""}${isTold ? " modal--told" : ""}`}
      data-section="interface"
      ref={dialog}
      aria-label={title}
      onCancel={cancel}
    >
      <h2 className="modal__title">{title}</h2>
      {children}
      {/* Behind the content, so a dialog does not begin with the focus on it. */}
      <IconButton icon="close" className="modal__close" label={t().words.close} onClick={onClose} />
      <Toasts />
      <Notice />
    </dialog>
  );
}

/** Questions and errors that any part of the interface may show. */
export function Dialogs() {
  const question = useView((view) => view.question);
  return (
    <>
      {question && (
        <Modal title={question.title} onClose={() => question.answer(false)}>
          <pre className="modal__text">{question.text}</pre>
          <div className="modal__buttons">
            <button type="button" className="button" onClick={() => question.answer(false)}>
              {t().words.cancel}
            </button>
            {question.more && (
              <button type="button" className="button" onClick={() => question.answer("more")}>
                {question.more}
              </button>
            )}
            <button
              type="button"
              className="button button--main"
              data-first-focus
              onClick={() => question.answer(true)}
            >
              {question.action}
            </button>
          </div>
        </Modal>
      )}
      <Toasts />
      <Notice />
    </>
  );
}
