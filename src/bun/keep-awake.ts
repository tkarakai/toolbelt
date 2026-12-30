// Keeps the Mac from sleeping while the person's "Keep the Mac awake" switch is on (docs/architecture.md,
// "Keep awake"): one `caffeinate` child that macOS's own power settings honor. The display may
// still turn off, and closing the lid still sleeps the Mac.

/** How long after `caffeinate` ends by itself (or can't start) it's started again (ms). */
export const KEEP_AWAKE_RETRY_MS = 30_000;

type Child = { kill(): void; exited: Promise<unknown> };

/** `-i`: no idle sleep; `-s`: no system sleep on power; `-w`: ends with this process, even after a crash. */
export const keepAwakeCommand = (pid: number) => ["/usr/bin/caffeinate", "-i", "-s", "-w", String(pid)];

const spawnCaffeinate = (): Child => Bun.spawn(keepAwakeCommand(process.pid), { stdio: ["ignore", "ignore", "ignore"] });

export class KeepAwake {
  private on = false;
  private child: Child | null = null;
  private retry: ReturnType<typeof setTimeout> | undefined;

  constructor(
    private spawn: () => Child = spawnCaffeinate,
    private retryMs = KEEP_AWAKE_RETRY_MS,
  ) {}

  set(on: boolean) {
    if (on === this.on) return;
    this.on = on;
    if (on) return this.start();
    clearTimeout(this.retry);
    const child = this.child;
    this.child = null;
    child?.kill();
  }

  private start() {
    try {
      const child = this.spawn();
      this.child = child;
      void child.exited.then(() => {
        // Turned off, or replaced since.
        if (this.child !== child) return;
        this.child = null;
        this.again("caffeinate ended");
      });
    } catch (error) {
      this.again(error);
    }
  }

  private again(why: unknown) {
    console.error("keep awake:", why);
    this.retry = setTimeout(() => this.start(), this.retryMs);
    this.retry.unref?.();
  }
}
