const CUBES = [0, 1, 2, 3, 4, 5, 6, 7];

/** Something works: a light runs round eight cubes, see `snake.css`. The words for it are up to the place. */
export function Snake() {
  return (
    <span className="snake" aria-hidden="true">
      {CUBES.map((cube) => (
        <span key={cube} className="snake__cube" />
      ))}
    </span>
  );
}
