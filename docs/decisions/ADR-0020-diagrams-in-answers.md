# ADR-0020: Diagrams in answers are drawn by Mermaid in the closed frame

- Date: 2027-01-02
- Status: accepted (wanted by the user on 2027-01-01)

## Context
Agents like to answer with a diagram as code of the kind `mermaid`. The chat showed only the code. A library is needed that reads it, and the code is written by an agent, so it is not trusted.

## Decision
- The library is **`mermaid`** (13, MIT). Its own built file with all kinds of diagrams is used as it is, 2.7 MB.
- It runs only inside of the closed frame of ADR-0019, which needs no weaker rules for it. The window never runs it: it reads the file as text and sends it into the frame together with the code. So a gap in
  the library reaches no further than a page of an agent does. `securityLevel` is `strict` and labels are drawn without HTML besides.
- The file is a part of its own in the built window and is read when the first diagram comes into sight. The start of the app reads nothing more (ADR-0018).
- A diagram is drawn when the answer is complete, runs only in sight, and has the colours of the theme. What cannot be drawn is shown as the code it is, with one line that says why: a mistake or an unknown kind,
  more than 50,000 signs, or no drawing within 10 seconds.
- **The height.** The window does not listen to the page in a frame, and a diagram has a height of its own. The page calls out by an event, the preload script of the frame measures and tells one number, the app checks it and passes it
  on together with the address of the frame it came from. So the window learns a number between 0 and 100,000 and nothing else, for at most 200 times of each frame; the place is never higher than 2000.

## What was measured
In the built app on Windows, in the closed frame: 16 kinds of diagrams were drawn in 18 to 49 ms each, half a second with the frame and the reading of the library. Russian words and frames around a part are right. A diagram with scripts and pictures in its labels showed them as
text, and nothing of them ran. `tests/app/diagrams.e2e.ts` repeats this.

## Alternatives
- `beautiful-mermaid` (335 KB, no browser needed): five kinds only, a frame around a part was lost and its name cut, and a diagram with a mistake was drawn without a word.
- To draw in the window and to clean the result: every gap of the library and of the cleaning would be one of the app.
- To draw in the core: the library needs a browser to measure texts.
- To let the page tell its height by a message: the window would have to listen to pages.

## Consequences
- The package grows by 2.7 MB. New kinds of diagrams come with new versions of the library.
- A diagram begins anew when it comes into sight again. Its place keeps its height, so nothing moves.
- Links in a diagram lead nowhere: the frame refuses every navigation.
