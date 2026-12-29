import { type ChangeEvent, useRef } from "react";

interface Props {
  id?: string;
  text: string;
  /** What the file is for. */
  label: string;
  accept: string;
  onFile(file: File): void;
}

/** Lets the user choose a file. The field of the browser stays hidden: its words are in the language of Windows. */
export function FileButton({ id, text, label, accept, onFile }: Props) {
  const input = useRef<HTMLInputElement>(null);
  const take = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (file) onFile(file);
    // The same file can be chosen again after it has been changed.
    event.target.value = "";
  };
  return (
    <>
      <button id={id} type="button" className="button" onClick={() => input.current?.click()}>
        {text}
      </button>
      <input ref={input} type="file" accept={accept} hidden aria-label={label} onChange={take} />
    </>
  );
}
