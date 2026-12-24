/** Makes sure that two URLs leading to the same page produce one PDF. */
export class Claims {
  private readonly owners = new Map<string, number>();

  /** Returns false if another page already has this URL. */
  claim(url: string, pageId: number): boolean {
    const owner = this.owners.get(url);
    if (owner !== undefined && owner !== pageId) return false;
    this.owners.set(url, pageId);
    return true;
  }

  has(url: string): boolean {
    return this.owners.has(url);
  }

  release(url: string, pageId: number): void {
    if (this.owners.get(url) === pageId) this.owners.delete(url);
  }
}
