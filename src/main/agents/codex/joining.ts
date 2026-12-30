/** Messages that the present turn was asked to take. It may still end without them. */
export class Joining {
  /** With those who want to know whether the turn has taken it. */
  private readonly asked = new Map<string, ((isTaken: boolean) => void)[]>();

  has(id: string): boolean {
    return this.asked.has(id);
  }

  add(id: string): void {
    this.asked.set(id, []);
  }

  /** Answers when it is known; at once for a message that no turn was asked to take. */
  isTaken(id: string): Promise<boolean> {
    const asked = this.asked.get(id);
    return asked ? new Promise((tell) => asked.push(tell)) : Promise.resolve(false);
  }

  /** It is known now. Returns whether somebody has waited for it. */
  settle(id: string, isTaken: boolean): boolean {
    const asked = this.asked.get(id) ?? [];
    this.asked.delete(id);
    for (const tell of asked) tell(isTaken);
    return asked.length > 0;
  }

  /** The turn has ended without them. Returns those that somebody wants back. */
  end(): string[] {
    return [...this.asked.keys()].filter((id) => this.settle(id, false));
  }
}
