/** Postgres's SQLSTATE for a transaction it aborted to break a deadlock. */
export const DEADLOCK_DETECTED = "40P01";

/** Whether `error` is Postgres aborting the transaction to break a deadlock. */
export function isDeadlock(error: unknown): boolean {
  return (error as { code?: unknown } | null)?.code === DEADLOCK_DETECTED;
}

/**
 * Runs `transaction` again once when Postgres aborted it to break a deadlock: the aborted one
 * can't go on, so `transaction` must open a new one each time and be safe to run twice. A second
 * deadlock, or any other error, is thrown.
 */
export async function retryOnceOnDeadlock<T>(transaction: () => Promise<T>): Promise<T> {
  try {
    return await transaction();
  } catch (error) {
    if (!isDeadlock(error)) throw error;
    return transaction();
  }
}
