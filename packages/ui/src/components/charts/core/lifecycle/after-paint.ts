// React's passive-effect moment, for the ports (docs/plans/bklit-charts-ports.md, "Lifecycle"): React runs a commit's `useEffect`s from a
// scheduler task (a MessageChannel message) posted after the commit, so they run once the frame has painted. A port reaches the same
// moment with an animation frame, then a MessageChannel task posted from it. React keeps its own effects and never calls this.

/** Runs `callback` after the next paint: in a MessageChannel task posted from the next animation frame. Returns the cancel function. */
export function afterPaint(callback: () => void): () => void {
  let channel: MessageChannel | undefined;
  const frame = requestAnimationFrame(() => {
    channel = new MessageChannel();
    channel.port1.onmessage = (): void => {
      channel?.port1.close();
      callback();
    };
    channel.port2.postMessage(null);
  });
  return (): void => {
    cancelAnimationFrame(frame);
    // A closed port drops the message already posted to it.
    channel?.port1.close();
  };
}
