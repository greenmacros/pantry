// @vitest-environment jsdom
// The on-screen keyboard covers the bottom of the page; jsdom has no layout, so the sizes are faked here.
import { beforeEach, describe, expect, it } from 'vitest';
import { isSubmitKey, sheet, toast } from '../src/ui/dom';
import { scan } from '../src/ui/scanner';

const vv = Object.assign(new EventTarget(), { height: 800, offsetTop: 0, scale: 1 });
Object.defineProperty(window, 'visualViewport', { value: vv });
Object.defineProperty(HTMLElement.prototype, 'clientHeight', { get: () => 800 });
HTMLElement.prototype.scrollIntoView = () => {};
const keyboard = (px: number, offsetTop = 0) => { vv.height = 800 - px; vv.offsetTop = offsetTop; vv.dispatchEvent(new Event('resize')); };
const el = (s: string) => document.querySelector<HTMLElement>(s)!;

beforeEach(() => { document.body.innerHTML = ''; keyboard(0); });

describe('on-screen keyboard', () => {
  it('sheets and the scanner stay above it, and go back when it closes', () => {
    sheet('x');
    scan(() => {});
    for (const s of ['.overlay', '.scanner']) {
      keyboard(300);
      expect(el(s).style.paddingBottom).toBe('300px');
      keyboard(300, 50); // iOS also scrolls the page a little
      expect([el(s).style.paddingTop, el(s).style.paddingBottom]).toEqual(['50px', '250px']);
      keyboard(0);
      expect(el(s).style.paddingBottom).toBe('0px');
    }
  });

  it('messages shown while typing are above it', async () => {
    keyboard(300);
    toast('x');
    await Promise.resolve();
    expect(el('.toast').style.bottom).toBe('312px');
    keyboard(0);
    expect(el('.toast').style.bottom).toBe('');
  });

  it('Enter that confirms a Japanese conversion does not submit', () => {
    expect(isSubmitKey(new KeyboardEvent('keydown', { key: 'Enter' }))).toBe(true);
    expect(isSubmitKey(new KeyboardEvent('keydown', { key: 'Enter', isComposing: true }))).toBe(false);
    expect(isSubmitKey(new KeyboardEvent('keydown', { key: 'Enter', keyCode: 229 }))).toBe(false);
  });
});
