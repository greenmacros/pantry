// Barcode scanning with the camera. Uses the browser's BarcodeDetector where it exists (Android Chrome),
// otherwise a WebAssembly build of ZXing (iPhone Safari). Both are loaded only when the scanner opens.
import type { Store } from '../data/store';
import { add, fitAboveKeyboard, h, isSubmitKey, sheet } from './dom';
import { assignBarcode, newProduct, openProduct } from './product';
import { pickProducts } from './picker';

const FORMATS = ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128', 'code_39', 'itf', 'qr_code'] as const;

interface Detector { detect(src: CanvasImageSource): Promise<{ rawValue: string }[]> }

async function makeDetector(): Promise<Detector> {
  const native = (globalThis as unknown as { BarcodeDetector?: { new (o: object): Detector; getSupportedFormats(): Promise<string[]> } }).BarcodeDetector;
  if (native) {
    const supported = await native.getSupportedFormats().catch(() => [] as string[]);
    if (supported.includes('ean_13')) return new native({ formats: FORMATS.filter((f) => supported.includes(f)) });
  }
  const [{ BarcodeDetector, prepareZXingModule }, wasm] = await Promise.all([
    import('barcode-detector/ponyfill'),
    import('zxing-wasm/reader/zxing_reader.wasm?url'),
  ]);
  // serve the .wasm from this site instead of a CDN: works offline once cached, and nothing leaves the device
  prepareZXingModule({ overrides: { locateFile: (path: string, prefix: string) => (path.endsWith('.wasm') ? wasm.default : prefix + path) } });
  return new BarcodeDetector({ formats: [...FORMATS] });
}

/** Opens the camera overlay; calls onCode once with the first barcode read (or one typed by hand). */
export function scan(onCode: (code: string) => void) {
  let stream: MediaStream | null = null;
  let stopped = false;
  const video = h('video', { playsinline: true, muted: true, autoplay: true });
  const msg = h('p', { class: 'scan-msg' }, 'カメラを起動しています…');
  const manual = h('input', { type: 'text', inputmode: 'numeric', placeholder: 'バーコードの数字を入力', 'aria-label': 'バーコードの数字' });
  const close = () => {
    stopped = true;
    stream?.getTracks().forEach((t) => t.stop());
    overlay.remove();
    stopFitting();
    document.removeEventListener('keydown', onKey);
  };
  const done = (code: string) => {
    if (stopped) return;
    navigator.vibrate?.(40);
    close();
    onCode(code);
  };
  const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') close(); };
  manual.addEventListener('keydown', (e) => { if (isSubmitKey(e) && manual.value.trim()) done(manual.value.trim()); });
  const overlay = h('div', { class: 'scanner', role: 'dialog', 'aria-label': 'バーコード読み取り' },
    h('div', { class: 'scan-view' }, video, h('div', { class: 'scan-frame' })),
    msg,
    h('div', { class: 'bar scan-bar' }, manual,
      h('button', { onClick: () => { if (manual.value.trim()) done(manual.value.trim()); } }, 'OK'),
      h('button', { onClick: close }, '閉じる')));
  const stopFitting = fitAboveKeyboard(overlay);
  document.body.append(overlay);
  document.addEventListener('keydown', onKey);

  void (async () => {
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error('no camera');
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment', width: { ideal: 1280 } }, audio: false });
      if (stopped) { stream.getTracks().forEach((t) => t.stop()); return; }
      video.srcObject = stream;
      await video.play().catch(() => {});
      const detector = await makeDetector();
      msg.textContent = 'バーコードを枠に合わせてください';
      const tick = async () => {
        if (stopped) return;
        try {
          if (video.readyState >= 2) {
            const found = await detector.detect(video);
            if (found[0]?.rawValue) { done(found[0].rawValue); return; }
          }
        } catch { /* a frame that fails to decode: try the next one */ }
        setTimeout(() => { void tick(); }, 150);
      };
      void tick();
    } catch {
      msg.textContent = 'カメラが使えません。数字を入力してください。';
      manual.focus();
    }
  })();
}

/** Scan from the product list: a known product opens, an unknown code starts a new product with it. */
export function scanToFind(store: Store) {
  scan((code) => {
    const p = store.findByBarcode(code);
    if (p) {
      if (p.archived) store.saveProduct({ ...p, archived: false });
      openProduct(store, p.id);
    } else {
      unknownBarcode(store, code);
    }
  });
}

/** A code nobody has yet: a new product, or one registered earlier by name only. */
function unknownBarcode(store: Store, code: string) {
  const sh = sheet('登録されていないバーコード');
  const withoutCode = store.activeProducts().filter((p) => !p.barcode).length;
  add(sh.body,
    h('p', { class: 'barcode-val big' }, code),
    h('div', { class: 'stack' },
      h('button', { class: 'primary big-btn', disabled: !withoutCode, onClick: () => {
        sh.close();
        pickProducts(store, {
          title: 'どの商品のバーコード？', multiple: false,
          disabled: (p) => (p.barcode ? 'バーコード登録済み' : null),
          onPick: ([p]) => { if (assignBarcode(store, p, code)) openProduct(store, p.id); },
        });
      } }, '登録済みの商品に付ける'),
      h('button', { class: 'big-btn', onClick: () => { sh.close(); newProduct(store, { barcode: code }); } }, '新しい商品として登録')),
    withoutCode ? h('p', { class: 'muted center' }, `バーコード未登録の商品 ${withoutCode}件`) : null);
}
