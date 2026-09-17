/**
 * How many times the harness may send the model back to fix its own build.
 *
 * The post-turn check used to reach the renderer only, deliberately: the three
 * end-of-turn mechanisms removed on 2026-08-17 each sent the model back to work
 * and bought a second summary. The user reversed that on 2026-09-17 — a chip
 * waiting to be clicked is a broken build the agent walked away from.
 *
 * What made the old mechanisms bad has not changed, so the budget is the whole
 * design and it lives in its own file with its own test. One attempt per user
 * turn: if the fix turn fails the check too, the harness stops and the chip is
 * there for the person to decide. A failure the model cannot fix would
 * otherwise be a loop that spends money until someone notices.
 *
 * The subtle part is the refund. An auto-sent message must not reset the
 * budget — it is the attempt, not a new piece of work — or the floor moves up
 * every time it is reached and there is no floor at all.
 */
export class AutoFixBudget {
  private used = false;

  /**
   * True once, after a real user turn; false until the next one.
   *
   * `where` is the other half of the question. The check runs AFTER the turn
   * settles and a typecheck takes seconds, which is long enough for the person
   * to open another chat — and the message goes wherever the app is pointing
   * when it is sent, not where the build broke. So a conversation that moved on
   * gets nothing: the chip still carries its own chatId and the renderer can
   * show it against the right transcript when the user comes back.
   *
   * The attempt is NOT spent in that case. Nothing was sent, so there is
   * nothing to have used up.
   */
  claim(where?: { checkedChatId: string | null; currentChatId: string | null }): boolean {
    if (where && where.checkedChatId !== where.currentChatId) return false;
    if (this.used) return false;
    this.used = true;
    return true;
  }

  /** A message was dispatched. Only a human's message restores the attempt. */
  noteDispatch(origin: 'user' | 'auto'): void {
    if (origin === 'user') this.used = false;
  }

  /** Test seam — whether an attempt is currently available. */
  get available(): boolean {
    return !this.used;
  }
}
