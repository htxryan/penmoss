// @vitest-environment happy-dom
import { beforeAll, describe, expect, it } from 'vitest';
import { isWebRtc, seal } from '../src/seal';

// PEN-296 T5: a frame's page gets no WebRTC, and no frames of its own to find it in.

/** appendChild as it was before the seal: a way in the seal doesn't wrap. */
let raw: (this: Node, node: Node) => Node;

beforeAll(() => {
  raw = Object.getOwnPropertyDescriptor(Node.prototype, 'appendChild')!.value as typeof raw;
  const globals = window as unknown as Record<string, unknown>;
  for (const name of ['RTCPeerConnection', 'webkitRTCPeerConnection', 'RTCDataChannel']) {
    Object.defineProperty(globals, name, { value: class {}, configurable: true, writable: true });
  }
  seal(window);
});

describe('a sealed frame', () => {
  it('has no WebRTC', () => {
    const globals = window as unknown as Record<string, unknown>;
    expect(globals['RTCPeerConnection']).toBeUndefined();
    expect(globals['webkitRTCPeerConnection']).toBeUndefined();
    expect(globals['RTCDataChannel']).toBeUndefined();
    expect(Object.getOwnPropertyNames(window).filter(isWebRtc)).toEqual([]);
    expect(isWebRtc('RTCIceCandidate')).toBe(true);
    expect(isWebRtc('RTCx')).toBe(false);
    expect(isWebRtc('fetch')).toBe(false);
  });

  it('takes out a frame put in by a method, before the caller can reach its window', () => {
    const frame = document.createElement('iframe');
    document.body.appendChild(frame);
    expect(frame.isConnected).toBe(false);
    expect(frame.contentWindow).toBeNull();
    const other = document.createElement('iframe');
    document.body.append(document.createElement('div'), other);
    expect(other.isConnected).toBe(false);
    expect(document.querySelector('div')).not.toBeNull();
  });

  it('takes out frames written as HTML, and leaves the rest', () => {
    document.body.innerHTML = '<p>Kept</p><iframe srcdoc="<script>1</script>"></iframe>';
    expect(document.querySelectorAll('iframe')).toHaveLength(0);
    expect(document.querySelector('p')?.textContent).toBe('Kept');
    document.body.insertAdjacentHTML('beforeend', '<object data="x"></object><embed src="y">');
    expect(document.querySelectorAll('object,embed')).toHaveLength(0);
    const holder = document.createElement('section');
    document.body.appendChild(holder);
    holder.outerHTML = '<iframe></iframe>';
    expect(document.querySelectorAll('iframe')).toHaveLength(0);
  });

  it('keeps a frame that loads a URL (a page frame’s runner), and drops it once made blank', () => {
    const frame = document.createElement('iframe');
    frame.src = 'https://penmoss-frame.invalid/frame?n=x';
    document.body.appendChild(frame);
    expect(frame.isConnected).toBe(true);
    // The Mac's runner, on its own scheme.
    const mac = document.createElement('iframe');
    mac.src = 'penmoss-frame://runner/frame?n=m';
    document.body.appendChild(mac);
    expect(mac.isConnected).toBe(true);
    frame.setAttribute('srcdoc', '<p>mine</p>');
    expect(frame.isConnected).toBe(false);
    const blank = document.createElement('iframe');
    blank.src = 'https://penmoss-frame.invalid/frame?n=y';
    document.body.appendChild(blank);
    blank.src = 'about:blank';
    expect(blank.isConnected).toBe(false);
    for (const src of [
      'blob:https://x/1',
      'data:text/html,hi',
      'javascript:1',
      'about:blank',
      '',
    ]) {
      const other = document.createElement('iframe');
      other.setAttribute('src', src);
      document.body.appendChild(other);
      expect(`${src}: ${String(other.isConnected)}`).toBe(`${src}: false`);
    }
  });

  it('takes out a frame the methods missed, once seen', async () => {
    const frame = document.createElement('iframe');
    // A way in that isn't wrapped: the observer catches it.
    raw.call(document.body, frame);
    expect(frame.isConnected).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(frame.isConnected).toBe(false);
  });
});

describe('Android’s refusal, in every frame of its web views', () => {
  it('takes WebRTC out of a window as the seal does', async () => {
    const { readFileSync } = await import('node:fs');
    const kotlin = readFileSync(
      `${process.cwd()}/../../apps/android/app/src/main/java/app/penmoss/editor/EditorWebView.kt`,
      'utf8',
    );
    const constant = /const val NO_WEBRTC =([\s\S]*?)\n\n/.exec(kotlin)?.[1] ?? '';
    const script = [...constant.matchAll(/"((?:[^"\\]|\\.)*)"/g)]
      .map((m) => JSON.parse(`"${m[1]}"`) as string)
      .join('');
    expect(script).toContain('RTC');
    const globals = window as unknown as Record<string, unknown>;
    Object.defineProperty(globals, 'RTCIceCandidate', { value: class {}, configurable: true });
    // The script as the WebView runs it, at document start.
    window.eval(script);
    expect(globals['RTCIceCandidate']).toBeUndefined();
  });
});
