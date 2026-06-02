/**
 * Tiny macro language for driving a terminal.
 *
 * Literal characters are sent as typed. `<...>` tokens are special keys or waits.
 * `<<` is a literal `<`. Examples:
 *   git status<enter>
 *   npm run dev<enter><wait:1500><ctrl-c>
 */

export type MacroStep =
  | { type: "text"; value: string }
  | { type: "key"; value: string }
  | { type: "wait"; ms: number };

const KEYS: Record<string, string> = {
  enter: "\r",
  cr: "\r",
  return: "\r",
  tab: "\t",
  esc: "\x1b",
  escape: "\x1b",
  space: " ",
  bs: "\x7f",
  backspace: "\x7f",
  up: "\x1b[A",
  down: "\x1b[B",
  right: "\x1b[C",
  left: "\x1b[D",
  home: "\x1b[H",
  end: "\x1b[F",
  pageup: "\x1b[5~",
  pagedown: "\x1b[6~",
  del: "\x1b[3~",
  delete: "\x1b[3~",
};

function tokenToStep(token: string): MacroStep | null {
  const lower = token.toLowerCase();

  // <wait:300> | <wait 300> | <wait+300>
  const wait = /^wait[\s:+]*(\d+)\s*(ms)?$/.exec(lower);
  if (wait) return { type: "wait", ms: parseInt(wait[1], 10) };

  if (lower in KEYS) return { type: "key", value: KEYS[lower] };

  // <ctrl-c>, <ctrl+d>, ...
  const ctrl = /^ctrl[-+]([a-z])$/.exec(lower);
  if (ctrl) {
    const code = ctrl[1].toUpperCase().charCodeAt(0) - 64;
    return { type: "key", value: String.fromCharCode(code) };
  }

  return null;
}

export function parseMacro(src: string): MacroStep[] {
  const steps: MacroStep[] = [];
  let literal = "";
  const flush = () => {
    if (literal) {
      steps.push({ type: "text", value: literal });
      literal = "";
    }
  };

  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (c === "<") {
      if (src[i + 1] === "<") {
        literal += "<";
        i += 2;
        continue;
      }
      const end = src.indexOf(">", i + 1);
      if (end === -1) {
        // Unterminated '<' — treat as literal.
        literal += c;
        i++;
        continue;
      }
      const token = src.slice(i + 1, end).trim();
      flush();
      const step = tokenToStep(token);
      if (step) steps.push(step);
      else console.warn(`Terminal Buttons: unknown macro token <${token}>`);
      i = end + 1;
      continue;
    }
    literal += c;
    i++;
  }
  flush();
  return steps;
}

const delay = (ms: number) => new Promise<void>((r) => window.setTimeout(r, ms));

/** Play a parsed macro, writing text/keys and honoring waits sequentially. */
export async function runMacro(
  write: (s: string) => void,
  steps: MacroStep[]
): Promise<void> {
  for (const step of steps) {
    if (step.type === "wait") await delay(step.ms);
    else write(step.value);
  }
}
