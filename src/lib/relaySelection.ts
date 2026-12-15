export type RelayProbe = { ok: boolean; message: string; pingMs?: number };
export type RelayChoice = RelayProbe & { url: string; tried: string[] };

/** Cache health per relay; never hold navigation hostage to the slowest probe. */
export class RelaySelector {
  private results = new Map<string, RelayProbe & { at: number }>();
  private pending = new Map<string, Promise<RelayProbe>>();
  constructor(private probe: (url: string) => Promise<RelayProbe>, private ttl = 600000) {}
  clear() { this.results.clear(); }
  async choose(urls: string[], excluded: string[] = []): Promise<RelayChoice> {
    const candidates = [...new Set(urls)].filter(url => !excluded.includes(url));
    const ranked = () => candidates.map(url => ({ url, ...this.results.get(url) }))
      .filter(r => r.ok && Date.now() - r.at < this.ttl)
      .sort((a, b) => (a.pingMs ?? Infinity) - (b.pingMs ?? Infinity));
    const cached = ranked()[0];
    if (cached) return { ...cached, tried: candidates };
    if (!candidates.length) return { ok: false, url: '', message: 'No more relays available', tried: [] };
    const jobs = candidates.map(url => {
      let job = this.pending.get(url);
      if (!job) {
        job = this.probe(url).catch(e => ({ ok: false, message: String(e) })).then(result => {
          this.results.set(url, { ...result, at: Date.now() });
          this.pending.delete(url);
          return result;
        });
        this.pending.set(url, job);
      }
      return job.then(result => {
        if (!result.ok) throw new Error(result.message);
        return { ...result, url, tried: candidates };
      });
    });
    // The first healthy connection starts navigation. Remaining probes improve
    // the ranking for subsequent searches without delaying the current page.
    return new Promise(resolve => {
      let failures = 0;
      jobs.forEach(job => job.then(resolve, () => {
        if (++failures === jobs.length) resolve({ ok: false, url: candidates[0], message: 'No relay reachable', tried: candidates });
      }));
    });
  }
}