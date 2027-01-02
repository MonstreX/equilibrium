import { Loader } from "./Loader";

interface Props {
  /** What is going on. */
  text: string;
  /** Why it takes so long; it comes only after some seconds. */
  more?: string;
}

/** In the middle of a place that has nothing to show yet. What is there at once is not announced, see `loading.css`. */
export function Loading({ text, more }: Props) {
  return (
    <div className="loading" role="status">
      <span className="loading__sign">
        <Loader />
      </span>
      <span>{text}</span>
      {more && <span className="loading__more">{more}</span>}
    </div>
  );
}
