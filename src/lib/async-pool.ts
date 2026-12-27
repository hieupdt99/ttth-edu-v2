/**
 * Chạy danh sách tác vụ bất đồng bộ với giới hạn song song (bounded concurrency pool).
 * Dùng chung con trỏ index để ngay khi 1 worker xong sẽ nhận lô tiếp theo.
 */
export async function runWithConcurrency<T>(
  items: T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<void>,
): Promise<void> {
  if (items.length === 0) return;
  const limit = Math.max(1, Math.min(Math.floor(concurrency) || 1, items.length));
  let cursor = 0;

  async function runWorker(): Promise<void> {
    while (true) {
      const idx = cursor;
      cursor += 1;
      if (idx >= items.length) return;
      await worker(items[idx], idx);
    }
  }

  await Promise.all(Array.from({ length: limit }, () => runWorker()));
}
