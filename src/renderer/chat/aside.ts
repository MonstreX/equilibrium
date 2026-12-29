import { bridge, send } from "../state";
import { type Exchange, useChats } from "./store";

const isOpen = ({ answer, problem }: Exchange) => answer === undefined && problem === undefined;

function change(tabId: string, update: (talk: Exchange[]) => Exchange[]): void {
  useChats.setState((view) => {
    const talk = view.asides[tabId];
    // The user has closed the panel meanwhile.
    return talk ? { asides: { ...view.asides, [tabId]: update(talk) } } : view;
  });
}

/** Opens the panel, with a question or only to tell how to ask. `false`: the question before has no answer yet. */
export function askAside(tabId: string, question: string): boolean {
  const talk = useChats.getState().asides[tabId] ?? [];
  if (question && talk.some(isOpen)) return false;
  const id = crypto.randomUUID();
  const asked = question ? [...talk, { id, question }] : talk;
  useChats.setState(({ asides }) => ({ asides: { ...asides, [tabId]: asked } }));
  if (!question) return true;
  const history = talk.flatMap(({ question, answer }) => (answer === undefined ? [] : [{ question, answer }]));
  const settle = (patch: Partial<Exchange>) =>
    change(tabId, (talk) => talk.map((one) => (one.id === id ? { ...one, ...patch } : one)));
  bridge.invoke("chatAside", tabId, { question, history }).then(
    ({ text, unfinished }) => settle({ answer: text, unfinished }),
    (error: Error) => settle({ problem: error.message }),
  );
  return true;
}

export function closeAside(tabId: string): void {
  const { [tabId]: talk, ...asides } = useChats.getState().asides;
  if (!talk) return;
  if (talk.some(isOpen)) send("chatAsideStop", tabId);
  useChats.setState({ asides });
}
