/**
 * Lets everything else that waits have its turn: the screen, and what the user presses. A message does
 * this also while the page is hidden, where the phone holds timers back for a second each.
 */
export function pause(): Promise<void> {
  return new Promise((resolve) => {
    const channel = new MessageChannel()
    // Node and the web view both have this, but their types differ.
    const port = channel.port1 as unknown as { onmessage: () => void; close(): void }
    port.onmessage = () => {
      port.close()
      resolve()
    }
    channel.port2.postMessage(0)
  })
}
