export const help = `Usage: zprove [OPTION]... [EMITTER]... [:: ARGUMENT...]
Run executables and scripts that emit TAP, or replay saved TAP files.
By default, discover .t files in t/. Use - to read test names from stdin.
Arguments after :: are passed to each emitter.

Test selection and execution:
  -a, --archive DEST       Save raw TAP and metadata to a directory or tarball
  -D, --dry                Print the selected tests and exit
  -e, --exec COMMAND       Set the interpreter and optional arguments
      --ext EXT            Discover this file extension (repeatable)
      --ignore-exit        Use the TAP verdict regardless of exit status
  -j, --jobs N             Run up to N emitters concurrently (default: 1)
  -l, --logdir DIR         Capture stderr in DIR/<program>.log with eight numbered backups
                           Default: forward diagnostics to zprove's stderr
  -m, --merge              Merge emitter stderr into the TAP stream
  -r, --recurse            Search directories recursively (default root: .)
      --reverse            Reverse the test order
      --rules RULE         Schedule matching tests with seq=GLOB or par=GLOB
  -s, --shuffle            Shuffle the test order
      --state SELECTORS    Choose history actions such as failed,save
      --statefile FILE     Use this run history file
      --tapversion N       Set the default TAP version (12, 13, or 14)
      --trap               Show partial results on Ctrl-C and save if requested

Display:
  -c, --color              Enable color (disable with --nocolor)
      --count, --nocount   Enable or disable live assertion counts
      --directives         Show assertions with TAP directives
      --expand N           Expand N levels of subtests
  -f, --failures           Show failing assertions
      --formatter NAME     Select TAP::Formatter::Console or TAP::Formatter::File
      --normalize          Normalize displayed TAP assertions
  -o, --comments           Show TAP comments
  -p, --parse              Show all TAP parse errors
      --poll MS            Refresh live counts every MS milliseconds
  -q, --quiet              Suppress TAP details
  -Q, --QUIET              Show the summary only
      --timer              Show elapsed times
      --utf, --noutf       Use Unicode or ASCII indicators
  -v, --verbose            Show TAP output
      --width N            Set the progress display width
  -x                       Expand one level of subtests

Configuration and information:
      --norc               Skip the default options files
      --rc FILE            Load options from FILE
  -h, --help, -?           Display this help and exit
  -V, --version            Output version information and exit

The no-prefixed options also accept a hyphen, as in --no-color.
See docs/zprove.md for the full option reference.
`;
