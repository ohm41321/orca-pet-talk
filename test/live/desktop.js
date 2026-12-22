// Eyes and hands for live.js: a picture of the screen, a click and some keys, with what each system brings along.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';

/** @param {string} script */
const powershell = (script) => execFileSync('powershell', ['-NoProfile', '-Command', script]);

/** Saves `<file>.bmp`, which is easy to read, and a `.png` to look at. @param {string} file @returns {string} the bmp */
export function screenshot(file) {
  if (process.platform === 'darwin') {
    execFileSync('screencapture', ['-x', '-t', 'bmp', `${file}.bmp`]);
    execFileSync('sips', ['-s', 'format', 'png', `${file}.bmp`, '--out', `${file}.png`], { stdio: 'ignore' });
  } else if (process.platform === 'win32') {
    powershell(`Add-Type -AssemblyName System.Windows.Forms, System.Drawing
      $area = [System.Windows.Forms.SystemInformation]::VirtualScreen
      $shot = New-Object System.Drawing.Bitmap $area.Width, $area.Height, ([System.Drawing.Imaging.PixelFormat]::Format24bppRgb)
      [System.Drawing.Graphics]::FromImage($shot).CopyFromScreen($area.Location, [System.Drawing.Point]::Empty, $area.Size)
      $shot.Save('${file}.bmp', [System.Drawing.Imaging.ImageFormat]::Bmp)
      $shot.Save('${file}.png', [System.Drawing.Imaging.ImageFormat]::Png)`);
  } else {
    execFileSync('import', ['-window', 'root', '-depth', '8', '-type', 'TrueColor', `bmp3:${file}.bmp`]);
    execFileSync('convert', [`${file}.bmp`, `${file}.png`]);
  }
  return `${file}.bmp`;
}

/** @param {string} file an uncompressed 24 or 32 bit bmp */
export function picture(file) {
  const data = fs.readFileSync(file);
  const start = data.readUInt32LE(10);
  const width = data.readInt32LE(18);
  const height = data.readInt32LE(22);
  const bytes = data.readUInt16LE(28) / 8;
  const stride = Math.ceil((width * bytes) / 4) * 4;
  /** @param {number} x @param {number} y */
  const pixel = (x, y) => {
    const row = height > 0 ? height - 1 - y : y;
    const at = start + row * stride + x * bytes;
    return [data[at + 2], data[at + 1], data[at]];
  };
  return {
    width,
    /** How much of an area has this colour, 0 to 1. @param {{ x: number, y: number, width: number, height: number }} area @param {number[]} colour */
    share(area, colour) {
      let hits = 0;
      let all = 0;
      for (let y = Math.round(area.y); y < area.y + area.height; y += 2) {
        for (let x = Math.round(area.x); x < area.x + area.width; x += 2) {
          all++;
          if (
            x >= 0 &&
            y >= 0 &&
            x < width &&
            y < Math.abs(height) &&
            pixel(x, y).every((value, i) => Math.abs(value - colour[i]) < 10)
          )
            hits++;
        }
      }
      return hits / all;
    },
  };
}

/** Moves the mouse to a point, presses or lets go of its left button, or waits that many milliseconds.
 * @param {({ x: number, y: number }|'down'|'up'|number)[]} steps */
export function hand(...steps) {
  if (process.platform === 'linux') {
    const words = steps.flatMap((step) => {
      if (typeof step === 'number') return ['sleep', String(step / 1000)];
      if (typeof step === 'string') return [`mouse${step}`, '1'];
      return ['mousemove', String(Math.round(step.x)), String(Math.round(step.y))];
    });
    return void execFileSync('xdotool', words);
  }
  const lines = steps.map((step) => {
    if (typeof step === 'number') return `Start-Sleep -Milliseconds ${step}`;
    if (typeof step === 'string') return `[Pet.Mouse]::mouse_event(${step === 'down' ? 2 : 4}, 0, 0, 0, [System.UIntPtr]::Zero)`;
    return `[Pet.Mouse]::SetCursorPos(${Math.round(step.x)}, ${Math.round(step.y)}) | Out-Null`;
  });
  powershell(`Add-Type -Namespace Pet -Name Mouse -MemberDefinition '[DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y); [DllImport("user32.dll")] public static extern void mouse_event(uint flags, uint x, uint y, uint data, System.UIntPtr extra);'
    ${lines.join('\n    ')}`);
}

/** @param {{ x: number, y: number }} at */
export function click(at) {
  hand(at, 300, 'down', 'up');
}

/** Plain letters and Enter. @param {string} text */
export function type(text) {
  if (process.platform === 'linux')
    return void execFileSync('xdotool', text === '\n' ? ['key', 'Return'] : ['type', '--delay', '40', text]);
  powershell(
    `Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.SendKeys]::SendWait('${text === '\n' ? '{ENTER}' : text}')`,
  );
}
