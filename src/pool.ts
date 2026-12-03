// Muhammet Furkan Yılmaz - 2024502108
type Waiter<T> = (resource: T) => void;

export class Pool<T> {
  private readonly available: T[];
  private readonly inUse = new Set<T>();
  private readonly waiters: Waiter<T>[] = [];

  constructor(resources: T[]) {
    if (resources.length === 0) {
      throw new Error("Pool requires at least one resource");
    }
    this.available = [...resources];
  }

  async acquire(): Promise<T> {
    const resource = this.available.pop();
    if (resource !== undefined) {
      this.inUse.add(resource);
      return resource;
    }
    return await new Promise<T>((resolve) => this.waiters.push(resolve));
  }

  release(resource: T): void {
    if (!this.inUse.has(resource)) {
      throw new Error("Cannot release a resource that is not acquired");
    }

    const nextWaiter = this.waiters.shift();
    if (nextWaiter) {
      nextWaiter(resource);
      return;
    }

    this.inUse.delete(resource);
    this.available.push(resource);
  }

  async use<R>(fn: (resource: T) => R | Promise<R>): Promise<R> {
    const resource = await this.acquire();
    try {
      return await fn(resource);
    } finally {
      this.release(resource);
    }
  }
}
