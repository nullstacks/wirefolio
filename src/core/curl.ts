import type { CapturedRequest } from './types';
import type { CodegenOptions, Shell } from './codegen';
import { replayHeaders } from './codegen';
import { bodyBytes, hasBodyContent } from './body';
import { bytesToBase64 } from './util';

/** POSIX single-quote escaping: ' → '\'' . Non-ASCII is emitted literally (UTF-8). */
export function bashQuote(s: string): string {
  return `'${s.replace(/'/g, `'\\''`)}'`;
}

/** Quote one argument the way the Windows C runtime (and so curl.exe) parses it. */
function crtEscape(s: string): string {
  return s.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\+)$/, '$1$1');
}

/**
 * PowerShell double-quoted string. `"` is written as \`" after CRT-escaping so that Windows
 * PowerShell 5.1 (which does not re-quote native arguments) hands curl.exe the right bytes.
 * PowerShell 7.3+ users who set $PSNativeCommandArgumentPassing = 'Standard' should prefer the
 * bash variant in WSL/Git-Bash for bodies that contain quotes.
 */
export function psQuote(s: string): string {
  return `"${crtEscape(s).replace(/[`"$]/g, (m) => '`' + m)}"`;
}

/** cmd.exe double-quoted string for curl.exe (`%` is left alone: only expanded for set variables). */
export function cmdQuote(s: string): string {
  return `"${crtEscape(s)}"`;
}

const CONT: Record<Shell, string> = { bash: ' \\', powershell: ' `', cmd: ' ^' };
const COMMENT: Record<Shell, string> = { bash: '#', powershell: '#', cmd: 'REM' };

export function toCurl(req: CapturedRequest, opts: CodegenOptions = {}): string {
  const shell: Shell = opts.shell ?? 'bash';
  const q = shell === 'bash' ? bashQuote : shell === 'powershell' ? psQuote : cmdQuote;
  const bin = shell === 'bash' ? 'curl' : 'curl.exe'; // `curl` is an Invoke-WebRequest alias in PowerShell

  const pre: string[] = [];
  const first = `${bin} --request ${req.method} ${q(req.url)}`;
  const rest: string[] = [];

  for (const [name, value] of replayHeaders(req, opts.includeAllHeaders)) {
    rest.push(`--header ${q(`${name}: ${value}`)}`);
  }

  let stdinPrefix: string | undefined;
  const body = req.requestBody;
  if (hasBodyContent(body)) {
    const note = body!.truncated
      ? `${COMMENT[shell]} NOTE: the body was truncated at capture time (${body!.byteLength} bytes originally).`
      : undefined;
    if (note) pre.push(note);
    const bytes = bodyBytes(body)!;
    if (!body!.isBinary && body!.text !== undefined) {
      const text = body!.text;
      if (shell === 'cmd' && /[\r\n]/.test(text)) {
        pre.push(
          `REM The body contains line breaks, which cmd.exe cannot carry in an argument.`,
          `REM Save it to body.txt first (exact text below), then this command sends it unchanged.`,
        );
        for (const line of text.split(/\r?\n/)) pre.push(`REM   ${line}`);
        rest.push('--data-binary @body.txt');
      } else {
        rest.push(`--data-raw ${q(text)}`); // --data-raw: a body starting with '@' is not a file
      }
    } else {
      const b64 = bytesToBase64(bytes);
      if (shell === 'bash') {
        stdinPrefix = `printf '%s' ${bashQuote(b64)} | base64 -d | \\`;
        rest.push('--data-binary @-');
      } else if (shell === 'powershell') {
        pre.push(
          `# binary body: write it to body.bin first`,
          `[IO.File]::WriteAllBytes("body.bin", [Convert]::FromBase64String("${b64}"))`,
        );
        rest.push('--data-binary "@body.bin"');
      } else {
        pre.push(
          `REM binary body: decode it to body.bin first`,
          `echo ${b64}> body.b64 && certutil -f -decode body.b64 body.bin`,
        );
        rest.push('--data-binary @body.bin');
      }
    }
  }

  const cont = CONT[shell];
  const lines = [first, ...rest.map((r) => `  ${r}`)];
  const cmd = lines.map((l, i) => (i < lines.length - 1 ? l + cont : l)).join('\n');
  return [...pre, ...(stdinPrefix ? [stdinPrefix] : []), cmd].join('\n');
}
