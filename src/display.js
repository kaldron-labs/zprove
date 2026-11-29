import chalk, { Chalk } from 'chalk';

const symbols = ['⠇', '⠋', '⠙', '⠸', '⢰', '⢠', '⣄', '⡆'];

export class Display {
  constructor(names, options, stdout = process.stdout, stderr = process.stderr) {
    this.options = options;
    this.stdout = stdout;
    this.stderr = stderr;
    this.tty = Boolean(stdout.isTTY && !process.env.HARNESS_NOTTY);
    this.colors = options.color === undefined
      ? this.tty ? chalk : new Chalk({ level: 0 })
      : new Chalk({ level: options.color ? chalk.level || 1 : 0 });
    this.longestName = names.reduce((longest, name) => Math.max(longest, Array.from(name).length), 0);
    this.jobs = new Map();
    this.frame = 0;
    this.lines = 0;
    this.started = performance.now();
    this.cpu = process.cpuUsage();
    this.utf = options.utf ?? (this.tty || /UTF-?8/i.test(process.env.LC_ALL || process.env.LC_CTYPE || process.env.LANG || 'UTF-8'));
    if (this.tty && options.count && options.verbosity >= 0) {
      this.timer = setInterval(() => {
        this.frame++;
        this.redraw();
      }, options.poll);
      this.timer.unref();
    }
  }

  clear() {
    if (this.lines) this.stdout.write(`\x1b[${this.lines}A\x1b[J`);
    this.lines = 0;
  }

  output(line) {
    this.clear();
    this.stdout.write(line);
  }

  diagnostic(chunk) {
    this.clear();
    this.stderr.write(chunk);
  }

  clock() {
    return `[${new Date().toLocaleTimeString('en-GB', { hour12: false })}]`;
  }

  prefix(name) {
    const timer = this.options.timer ? this.clock() + ' ' : '';
    const trailer = this.tty && this.options.count && this.options.verbosity <= 0 ? 12 : this.utf ? 2 : 7;
    const computed = Math.max(28, this.longestName + 5 + trailer);
    const width = Math.max(28, this.options.width ?? (this.tty ? this.stdout.columns || computed : computed));
    const visible = Array.from(name);
    const maximum = Math.max(8, width - trailer - timer.length - 5);
    const label = (this.tty || this.options.width !== undefined) && visible.length > maximum
      ? visible.slice(0, maximum - 3).join('') + '...'
      : name;
    const padding = Math.max(3, width - timer.length - Array.from(label).length - trailer - 2);
    return timer + this.colors.white(label) + this.colors.white.dim(' ' + '.'.repeat(padding) + ' ');
  }

  start(name) {
    const { verbosity } = this.options;
    this.jobs.set(name, { count: 0, plan: '?', nested: new Map(), sections: [], prefix: false, written: false });
    if (verbosity >= 0 && this.options.jobs === 1 && !this.tty && verbosity <= 0) {
      this.output(this.prefix(name));
      this.jobs.get(name).prefix = true;
    }
    this.redraw();
  }

  event(name, event) {
    const job = this.jobs.get(name);
    if (!job) return;
    const { depth, type } = event;
    if (type === 'subtest') job.nested.set(depth, { name: event.name, count: 0, plan: '?' });
    const row = depth ? job.nested.get(depth) : job;
    if (row && type === 'plan') row.plan = event.count;
    if (row && type === 'assertion') row.count++;
    if (type === 'subtest-end') {
      job.nested.delete(depth);
      if (depth <= this.options.expand && this.options.verbosity <= 0) {
        job.sections.push({
          name: '  '.repeat(depth) + event.name,
          ok: !event.failed.length && !event.problems.length
        });
      }
    }
    const { verbosity, expand, normalize, directives } = this.options;
    if (type === 'bailout' && verbosity > -3) {
      this.output(`\nBailout called.  Further testing stopped:  ${event.reason}\n`);
    }
    const print = verbosity >= 0 && !(type === 'plan' && event.reason !== undefined) && type !== 'bailout' && type !== 'subtest-end' && (depth <= (expand || 0))
      && (verbosity > 0 || (this.options.parse && type === 'unknown')
        || (this.options.comments && type === 'comment')
        || (this.options.failures && type === 'assertion' && !event.ok)
        || (directives && type === 'assertion' && event.directive));
    if (print) {
      if (!job.written) {
        this.output(job.prefix ? '\n' : this.prefix(name) + '\n');
        job.written = true;
      }
      let text = event.raw;
      if (normalize && type === 'assertion') {
        text = `${'  '.repeat(depth)}${event.actualOk ? 'ok' : 'not ok'} ${event.number}`;
        if (event.description) text += ' ' + event.description;
        if (event.directive) text += ` # ${event.directive} ${event.reason ?? ''}`;
      }
      const output = type === 'assertion' && !event.ok ? this.colors.red(text) : text;
      this.output(output + '\n');
    }
    this.redraw();
  }

  redraw() {
    if (!this.timer || !this.jobs.size) return;
    this.clear();
    const spinner = this.utf ? symbols[this.frame % symbols.length] : '|/-\\'[this.frame % 4];
    const rows = [];
    for (const [name, job] of this.jobs) {
      rows.push(this.prefix(name) + `${this.colors.cyan(spinner)} ${job.count}/${job.plan}`);
      for (const [depth, row] of job.nested) {
        if (depth <= (this.options.expand || 0)) {
          rows.push('  '.repeat(depth) + `${row.name} ${spinner} ${row.count}/${row.plan}`);
        }
      }
    }
    this.stdout.write(rows.join('\n') + '\n');
    this.lines = rows.length;
  }

  end(name, verdict, started) {
    const job = this.jobs.get(name);
    this.jobs.delete(name);
    if (this.options.verbosity >= 0 || job.written) {
      if (job.sections.length) {
        this.output((job.prefix || job.written ? '' : this.prefix(name)) + '\n');
        for (const section of job.sections) {
          const status = this.tty && this.utf ? section.ok ? '✓' : '×' : section.ok ? 'ok' : 'not ok';
          this.output(this.prefix(section.name) + (section.ok ? this.colors.green(status) : this.colors.red(status)) + '\n');
        }
        job.prefix = false;
        job.written = false;
      }
      const prefix = job.written || job.prefix ? '' : this.prefix(name);
      let text;
      if (verdict.skipAll) text = this.colors.cyan(`skipped: ${verdict.skipAll}`);
      else if (verdict.success || verdict.bailout !== null) {
        const timing = this.options.timer ? ` <${Math.round(Date.now() - started * 1000)}ms (0ms usr + 0ms sys = 0ms CPU)` : '';
        text = this.colors.green(this.tty && this.utf ? '✓' : 'ok') + timing;
      } else if (verdict.launchError) text = '\n' + this.colors.red(verdict.launchError);
      else if (verdict.plan === null && !verdict.count) text = '\nNo subtests run ';
      else {
        const bad = Math.max(verdict.failed.length, (verdict.plan ?? 0) - verdict.count, 0);
        const message = bad ? `Failed ${bad}/${verdict.plan ?? verdict.count} subtests ` : 'Dubious test result';
        text = (job.written ? '' : '\n') + this.colors.red(message);
      }
      this.output(prefix + text + '\n');
    }
    this.redraw();
  }

  finish(observations, interrupted) {
    this.cleanup();
    if (this.options.verbosity <= -3) return;
    const count = observations.reduce((sum, entry) => sum + entry.verdict.count, 0);
    const failed = observations.some(({ verdict }) => !verdict.success && verdict.bailout === null);
    if (this.options.timer) this.stdout.write(this.clock() + '\n');
    if (interrupted) this.stdout.write(this.colors.red('Test run interrupted!') + '\n');
    if (!failed && count) this.stdout.write(this.colors.green('All tests successful.') + '\n');
    const reports = observations.filter(({ verdict }) => (!verdict.success && verdict.bailout === null) || verdict.todoPassed.length);
    if (reports.length) {
      this.stdout.write('\nTest Summary Report\n-------------------\n');
      const width = observations.reduce((longest, { name }) => Math.max(longest, Array.from(name).length), 0);
      for (const { name, verdict } of reports) {
        const wait = verdict.signal ? verdict.signal : (verdict.code ?? 0) * 256;
        this.stdout.write(`${name.padEnd(width)}(Wstat: ${wait} Tests: ${verdict.count} Failed: ${verdict.failed.length})\n`);
        if (verdict.failed.length) this.stdout.write(this.colors.red(`  Failed test${verdict.failed.length > 1 ? 's' : ''}:  ${verdict.failed.join(', ')}`) + '\n');
        if (verdict.todoPassed.length) this.stdout.write(`  TODO passed:   ${verdict.todoPassed.join(', ')}\n`);
        if (verdict.processFailed) this.stdout.write(verdict.signal ? `  Signal: ${verdict.signal}\n` : `  Non-zero exit status: ${verdict.code}\n`);
        if (verdict.errors.length) this.stdout.write(`  Parse errors: ${verdict.errors.join('\n                ')}\n`);
      }
    }
    const real = Math.round(performance.now() - this.started);
    const cpu = process.cpuUsage(this.cpu);
    const user = Math.round(cpu.user / 1000);
    const sys = Math.round(cpu.system / 1000);
    this.stdout.write(`Files=${observations.length}, Tests=${count}, ${real}ms wallclock (${user}ms usr + ${sys}ms sys = ${user + sys}ms CPU)\n`);
    const status = failed ? 'FAIL' : count ? 'PASS' : 'NOTESTS';
    this.stdout.write('Result: ' + (failed ? this.colors.red(status) : this.colors.green(status)) + '\n');
  }

  cleanup() {
    clearInterval(this.timer);
    this.timer = undefined;
    this.clear();
  }
}
