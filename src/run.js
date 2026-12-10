import { TapParser } from './tap-parser.js';
import { openSource, sourceFor } from './process.js';
import { runSchedule } from './scheduler.js';

export async function run(schedule, options, display, archive, sources) {
  const observations = [];
  const cancellation = new AbortController();
  const { signal } = cancellation;
  const active = new Set();
  let interruption = null;
  let fatal;
  function stop(reason) {
    if (signal.aborted) return;
    interruption = reason;
    cancellation.abort();
    for (const source of active) source.abandon();
  }
  const interrupt = () => stop({ type: 'interrupt' });
  process.on('SIGINT', interrupt);

  async function execute(name) {
    let source;
    let spool;
    const started = Date.now() / 1000;
    display.start(name);
    const parser = new TapParser({
      ...options,
      onEvent(event) { display.event(name, event); }
    });
    try {
      spool = archive?.open(name);
      try {
        source = await openSource(sources?.get(name) ?? sourceFor(name, options), name, options, signal);
      } catch (error) {
        if (signal.aborted) return;
        const verdict = parser.finish({ launchError: error.message });
        observations.push({ name, started, ended: Date.now() / 1000, verdict });
        display.end(name, verdict);
        return;
      }
      if (signal.aborted) {
        source.abandon();
        return;
      }
      active.add(source);
      source.stderr?.on('data', chunk => display.diagnostic(chunk));
      for await (const chunk of source.stdout) {
        if (signal.aborted) return;
        spool?.write(chunk);
        parser.write(chunk);
        if (parser.bailout !== null) break;
      }
      if (signal.aborted) return;
      const status = parser.bailout === null ? await source.status : {};
      if (signal.aborted) return;
      const verdict = parser.finish(status);
      spool?.close();
      spool = undefined;
      const ended = verdict.bailout === null ? Date.now() / 1000 : null;
      observations.push({ name, started, ended, verdict });
      display.end(name, verdict);
      if (verdict.bailout !== null) stop({ type: 'bailout', reason: verdict.bailout });
    } catch (error) {
      if (!signal.aborted) {
        fatal = error;
        stop({ type: 'error' });
      }
    } finally {
      active.delete(source);
      if (spool) {
        try { spool.close(); } catch (error) { if (!signal.aborted) fatal ??= error; }
      }
    }
  }

  try {
    await runSchedule(schedule, options.jobs, execute, signal);
    if (fatal) throw fatal;
    return { observations, interruption };
  } finally {
    process.off('SIGINT', interrupt);
  }
}
