import { constants } from 'node:os';
import { Chalk } from 'chalk';

const symbols = ['⠇', '⠋', '⠙', '⠸', '⢰', '⢠', '⣄', '⡆'];
const asciiSymbols = ['|', '/', '-', '\\'];
const nameLength = name => Array.from(name).length;

function numberRanges(numbers) {
  const sorted = [...numbers].sort((a, b) => a - b);
  const ranges = [];
  for (let index = 0; index < sorted.length; index++) {
    const first = index;
    while (sorted[index + 1] === sorted[index] + 1) index++;
    ranges.push(index === first ? String(sorted[first]) : `${sorted[first]}-${sorted[index]}`);
  }
  const lines = [];
  let line = '';
  for (const range of ranges) {
    if (line.length >= 40) {
      lines.push(line.slice(0, -2));
      line = '';
    }
    line += range + ', ';
  }
  lines.push(line.slice(0, -2));
  return lines;
}

function statusColor(colors, setting, fallback) {
  if (!setting) return colors[fallback];
  const names = /^(?:(on)_)?(?:(bright)_)?(black|red|green|yellow|blue|magenta|cyan|white)$/;
  let style = colors;
  for (const value of setting.toLowerCase().trim().split(/\s+/)) {
    const match = names.exec(value);
    if (match) {
      const [, background, bright, name] = match;
      const key = background ? 'bg' + name[0].toUpperCase() + name.slice(1) : name;
      style = style[key + (bright ? 'Bright' : '')];
    } else {
      const modifiers = { dark: 'dim', faint: 'dim', bold: 'bold', italic: 'italic',
        underline: 'underline', reverse: 'inverse', concealed: 'hidden',
        strikethrough: 'strikethrough' };
      if (!Object.hasOwn(modifiers, value)) return colors[fallback];
      style = style[modifiers[value]];
    }
  }
  return style;
}

export class Display {
  constructor(names, options, stdout = process.stdout, stderr = process.stderr) {
    this.options = options;
    this.stdout = stdout;
    this.stderr = stderr;
    const env = process.env;
    this.tty = Boolean(stdout.isTTY && (!env.HARNESS_NOTTY || env.HARNESS_NOTTY === '0'));
    this.console = options.formatter ? options.formatter === 'TAP::Formatter::Console' : this.tty;
    const color = this.console && (options.color ?? this.tty) && env.NO_COLOR === undefined
      && (!env.ANSI_COLORS_DISABLED || env.ANSI_COLORS_DISABLED === '0');
    this.colors = new Chalk({ level: color ? 1 : 0 });
    this.successColor = statusColor(this.colors, env.HARNESS_SUMMARY_COLOR_SUCCESS, 'green');
    this.failureColor = statusColor(this.colors, env.HARNESS_SUMMARY_COLOR_FAIL, 'red');
    this.muted = this.colors.white.dim;
    this.longestName = names.reduce((longest, name) => Math.max(longest, nameLength(name)), 0);
    this.utf = options.utf ?? true;
    this.spinnerFrames = this.utf ? symbols : asciiSymbols;
    this.showCount = this.tty && options.count && options.verbosity <= 0;
    this.trailerLength = this.showCount ? ' MMMM/NNNN X'.length : this.utf ? ' x'.length : ' not ok'.length;
    const computed = this.longestName + 5 + this.trailerLength;
    const columns = this.tty && (stdout.columns || (/^\d+$/.test(env.COLUMNS ?? '') && Number(env.COLUMNS)));
    const automatic = columns ? options.expand ? columns : Math.min(columns, computed) : computed;
    this.width = Math.max(28, options.width ?? automatic);
    this.jobs = new Map();
    this.frame = 0;
    this.lines = 0;
    this.started = performance.now();
    this.cpu = process.cpuUsage();
    this.completedCount = 0;
    if (this.tty && this.console && options.verbosity >= -1 && (this.showCount || options.jobs > 1 || options.expand)) {
      this.timer = setInterval(() => this.redraw(true), options.poll);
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
    this.showCursor();
    this.stderr.write(chunk);
  }

  clock() {
    return `[${new Date().toLocaleTimeString('en-GB', { hour12: false })}]`;
  }

  prefix(name, depth = 0) {
    const stamp = !depth && this.options.timer ? this.clock() + ' ' : '';
    const indent = '  '.repeat(depth);
    const headerPrefixLength = stamp.length + indent.length + 1;
    const maximum = Math.max(8, this.width - this.trailerLength - 4 - headerPrefixLength);
    if ((depth || this.tty || this.options.width !== undefined) && nameLength(name) > maximum) {
      name = Array.from(name).slice(0, maximum - 3).join('') + '...';
    }
    const headerLength = headerPrefixLength + nameLength(name);
    const dots = Math.max(3, this.width - headerLength - this.trailerLength - 1);
    return this.muted(stamp) + this.colors.white(indent + name) + this.muted(' ' + '.'.repeat(dots) + ' ');
  }

  start(name) {
    this.jobs.set(name, { count: 0, plan: '?', nested: new Map(), results: [], written: false, frame: 0,
      started: performance.now(), cpu: this.options.timer ? process.cpuUsage() : undefined });
  }

  event(name, event) {
    const job = this.jobs.get(name);
    if (!job) return;
    const { depth, type } = event;
    if (type === 'subtest') job.nested.set(depth, { name: event.name, count: 0, plan: '?' });
    const row = depth ? job.nested.get(depth) : job;
    if (row && type === 'plan') row.plan = event.count || '?';
    if (row && type === 'assertion') row.count++;
    const { verbosity, expand, normalize, directives } = this.options;
    const parallel = this.console && this.tty && this.jobs.size > 1;
    const expandSubtests = expand && verbosity >= -1 && verbosity <= 0;
    if (type === 'subtest-end') {
      job.nested.delete(depth);
      if (expandSubtests && depth <= expand) {
        const ok = !event.failed.length && !event.problems.length;
        const token = this.statusToken(ok);
        const text = this.prefix(event.name, depth) + (ok ? this.successColor(token) : this.failureColor(token));
        if (parallel) this.output(text + '\n');
        else this.result(name, job, text);
      }
    }
    if (type === 'bailout' && verbosity > -3) {
      this.output(this.failureColor(`Bailout called.  Further testing stopped:  ${event.reason}`) + '\n');
    }
    const print = !parallel && verbosity >= 0 && type !== 'bailout' && type !== 'subtest-end'
      && (verbosity > 0 || (this.options.comments && ((!depth && type === 'comment') || (depth === 1 && type === 'subtest')))
        || (!depth && this.options.failures && type === 'assertion' && !event.ok)
        || (!depth && directives && type === 'assertion' && event.directive));
    if (print) {
      let text = event.raw;
      if (normalize && !depth && type === 'assertion') {
        text = `${event.actualOk ? 'ok' : 'not ok'} ${event.number}`;
        if (event.description) text += ' ' + event.description;
        if (event.directive) text += ` # ${event.directive} ${event.reason ?? ''}`;
      }
      if (!depth && type === 'assertion') {
        if (!event.ok) text = this.colors.red(text);
        else if (event.skip) text = this.colors.white.bgBlue(text);
        else if (event.todo) text = this.colors.yellow(text);
      }
      this.result(name, job, text);
    }
    if (parallel && expandSubtests && depth && depth <= expand && type === 'assertion') {
      this.output(this.prefix(row.name, depth) + `${row.count}/${row.plan}\n`);
    }
    if (type === 'assertion' || type === 'subtest-end') this.redraw();
  }

  result(name, job, text) {
    if (!this.console) {
      job.results.push(text);
      return;
    }
    this.output((job.written ? '' : this.prefix(name) + '\n') + text + '\n');
    job.written = true;
  }

  statusToken(ok) {
    if (this.console && this.utf) return ok ? '✓' : '×';
    return ok ? 'ok' : 'not ok';
  }

  showCursor() {
    if (!this.cursorHidden) return;
    this.stdout.write('\x1b[?25h');
    this.cursorHidden = false;
  }

  redraw(advance = false) {
    if (!this.timer || !this.jobs.size) return;
    this.clear();
    let line;
    if (this.jobs.size > 1) {
      const elapsed = Math.floor((performance.now() - this.started) / 1000);
      const total = this.completedCount + [...this.jobs.values()].reduce((sum, job) => sum + job.count, 0);
      if (!total) return;
      const counts = [...this.jobs.values()].map(({ count, plan }) => `${String(count).padStart(String(plan).length)}/${plan}`);
      const ruler = `===( ${String(total).padStart(7)};${elapsed}  ${counts.join('  ')} )===`;
      const padded = ruler.length > this.width
        ? ruler.slice(0, this.width - 8) + '... )==='
        : ruler.padEnd(this.width, '=');
      if (advance) this.frame++;
      line = padded.slice(0, -1) + this.spinner(this.frame);
    } else {
      const [[name, job]] = this.jobs;
      const subtest = [...job.nested].findLast(([depth, row]) => this.options.verbosity <= 0 && depth <= this.options.expand && row.count);
      if (subtest) {
        const [depth, row] = subtest;
        line = this.prefix(row.name, depth) + `${row.count}/${row.plan} `;
      } else if (this.showCount && job.count && !job.written) {
        line = this.prefix(name) + `${job.count}/${job.plan} `;
      }
      if (!line) return;
      if (advance) job.frame++;
      line += this.spinner(job.frame);
    }
    if (!this.cursorHidden) {
      this.stdout.write('\x1b[?25l');
      this.cursorHidden = true;
    }
    this.stdout.write(line + '\n');
    this.lines = 1;
  }

  spinner(frame) {
    return this.colors.whiteBright(this.spinnerFrames[frame % this.spinnerFrames.length]);
  }

  time(milliseconds) {
    const rounded = Math.round(milliseconds);
    const digits = milliseconds && !rounded ? '<1' : String(rounded);
    return this.colors.yellow(digits) + this.colors.yellow.dim('ms');
  }

  cpuTime(cpu) {
    return this.time(cpu.user / 1000) + this.muted(' usr + ') + this.time(cpu.system / 1000)
      + this.muted(' sys = ') + this.time((cpu.user + cpu.system) / 1000) + this.muted(' CPU)');
  }

  summaryNumbers(label, numbers, color = text => text) {
    const [first, ...rest] = numberRanges(numbers);
    const lines = [label + first, ...rest.map(line => '                ' + line)];
    this.stdout.write(lines.map(line => color(line) + '\n').join(''));
  }

  end(name, verdict) {
    const job = this.jobs.get(name);
    this.jobs.delete(name);
    this.completedCount += job.count;
    if (this.options.verbosity >= -1) {
      let prefix = this.prefix(name);
      if (job.written && (!this.tty || !verdict.success)) prefix = '';
      const hasResults = !verdict.skipAll && job.results.length > 0;
      if (hasResults) {
        prefix += '\n' + job.results.join('\n') + '\n';
        if (verdict.success && this.options.expand && this.options.verbosity <= 0) prefix += this.prefix(name);
      }
      let text;
      if (verdict.skipAll) text = `skipped: ${verdict.skipAll}`;
      else if (verdict.success || verdict.bailout !== null) {
        text = this.successColor(this.statusToken(true));
        if (this.options.timer) text += this.muted(' ') + this.time(performance.now() - job.started)
          + this.muted(' (') + this.cpuTime(process.cpuUsage(job.cpu));
      } else {
        const total = verdict.plan ?? verdict.count;
        const bad = Math.max(verdict.failed.length + total - verdict.count, 0);
        const message = bad ? `Failed ${bad}/${total} subtests ` : total ? `All ${total} subtests passed ` : 'No subtests run ';
        text = hasResults || job.written ? '' : '\n';
        if (verdict.launchError) text += this.failureColor(verdict.launchError) + '\n';
        if (verdict.processFailed && verdict.code) {
          const wait = verdict.code * 256;
          text += this.failureColor(`Dubious, test returned ${verdict.code} (wstat ${wait}, 0x${wait.toString(16)})`) + '\n';
        }
        text += this.failureColor(message);
        if (verdict.skipped.length) {
          const skipped = verdict.skipped.length;
          text += `\n\t(less ${skipped} skipped subtest${skipped === 1 ? '' : 's'}: ${verdict.count - verdict.failed.length - skipped} okay)`;
        }
        if (verdict.todoPassed.length) {
          const passed = verdict.todoPassed.length;
          text += `\n\t(${passed} TODO test${passed === 1 ? '' : 's'} unexpectedly succeeded)`;
        }
      }
      this.output(prefix + text + '\n');
    }
    this.showCursor();
    this.redraw();
  }

  finish(observations, interrupted) {
    this.cleanup();
    if (this.options.verbosity <= -3) return;
    const count = observations.reduce((sum, entry) => sum + entry.verdict.count, 0);
    const failed = observations.some(({ verdict }) => !verdict.success && verdict.bailout === null);
    if (this.options.timer) this.stdout.write(this.clock() + '\n');
    if (interrupted) this.stdout.write(this.failureColor('Test run interrupted!') + '\n');
    if (!failed && count) this.stdout.write(this.successColor('All tests successful.') + '\n');
    const reports = observations.filter(({ verdict }) => verdict.bailout === null
      && (verdict.failed.length || verdict.todoPassed.length || verdict.processFailed || verdict.launchError || verdict.errors.length));
    if (reports.length) {
      this.stdout.write('\nTest Summary Report\n-------------------\n');
      for (const { name, verdict } of reports) {
        let wait = '0';
        if (verdict.signal) wait = `${constants.signals[verdict.signal] ?? 0} (Signal: ${verdict.signal.replace(/^SIG/, '')})`;
        else if (verdict.code) wait = `${verdict.code * 256} (exited ${verdict.code})`;
        const padding = ' '.repeat(Math.max(1, this.longestName - nameLength(name)));
        this.stdout.write(`${name}${padding}(Wstat: ${wait} Tests: ${verdict.count} Failed: ${verdict.failed.length})\n`);
        if (verdict.failed.length) {
          const label = verdict.failed.length === 1 ? '  Failed test:  ' : '  Failed tests:  ';
          this.summaryNumbers(label, verdict.failed, this.failureColor);
        }
        if (verdict.todoPassed.length) this.summaryNumbers('  TODO passed:   ', verdict.todoPassed);
        if (verdict.processFailed) {
          const message = verdict.signal ? `  Non-zero wait status: ${constants.signals[verdict.signal] ?? verdict.signal}`
            : `  Non-zero exit status: ${verdict.code}`;
          this.stdout.write(this.failureColor(message) + '\n');
        }
        const errors = this.options.parse ? verdict.errors : verdict.errors.slice(0, 5);
        if (errors.length) {
          const lines = [`  Parse errors: ${errors[0]}`, ...errors.slice(1).map(error => `                ${error}`)];
          this.stdout.write(lines.map(line => this.failureColor(line) + '\n').join(''));
        }
        if (errors.length < verdict.errors.length) {
          this.stdout.write(this.failureColor(`Displayed the first 5 of ${verdict.errors.length} TAP syntax errors.`) + '\n'
            + this.failureColor('Re-run zprove with the -p option to see them all.') + '\n');
        }
      }
    }
    const real = performance.now() - this.started;
    const cpu = process.cpuUsage(this.cpu);
    const { white } = this.colors;
    this.stdout.write(this.muted('Files=') + white(observations.length) + this.muted(', Tests=') + white(count)
      + this.muted(', ') + this.time(real) + this.muted(' wallclock (') + this.cpuTime(cpu) + '\n');
    const status = failed ? 'FAIL' : count ? 'PASS' : 'NOTESTS';
    this.stdout.write('Result: ' + (failed ? this.failureColor(status) : status === 'PASS' ? this.successColor(status) : status) + '\n');
  }

  cleanup() {
    clearInterval(this.timer);
    this.timer = undefined;
    this.clear();
    this.showCursor();
  }
}
