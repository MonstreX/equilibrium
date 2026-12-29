/** Shows whether the line it stands in is open: it points down then, see `chevron` in the styles. */
export function Chevron() {
  return (
    <svg className="chevron" viewBox="0 0 10 10" aria-hidden="true">
      <path d="M3 1.5 7 5 3 8.5" fill="none" stroke="currentColor" strokeWidth="1.6" />
    </svg>
  );
}
