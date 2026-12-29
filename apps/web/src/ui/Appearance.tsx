import type { ReactNode } from 'react';
import { DEFAULT_LOOK, LOOKS, setLook, useLook, type Look } from '../lib/look';

const NAMES: { readonly [K in keyof Look]: Readonly<Record<Look[K], string>> } = {
  mode: { dark: 'Dark', light: 'Light', system: 'Match my device' },
  accent: { blue: 'Blue', violet: 'Violet', pink: 'Pink', green: 'Green', orange: 'Orange', aqua: 'Aqua' },
  scene: { stars: 'Stars', shapes: '3D shapes', waves: 'Waves', bubbles: 'Bubbles', off: 'Off' },
  bubble: { glass: 'Glass', solid: 'Solid', soft: 'Soft', comic: 'Comic' },
  wall: { none: 'Plain', dots: 'Dots', maths: 'Maths', glow: 'Glow' },
  text: { normal: 'Normal', large: 'Large' },
};

function Choice<K extends keyof Look>({ of, legend, note }: { of: K; legend: string; note?: ReactNode }) {
  const look = useLook();
  const names = NAMES[of];
  return (
    <fieldset className={`look look--${of}`}>
      <legend>{legend}</legend>
      <div className="look__row">
        {(LOOKS[of] as readonly unknown[] as readonly Look[K][]).map((value) => (
          <label key={value} className="look__pick" data-value={value}>
            <input type="radio" name={`look-${of}`} checked={look[of] === value} onChange={() => setLook({ [of]: value })} />
            <span>{names[value]}</span>
          </label>
        ))}
      </div>
      {note && <p className="look__note">{note}</p>}
    </fieldset>
  );
}

/** Light and dark, colours, the moving background and the chat style. Every choice shows at once. */
export function Appearance() {
  const look = useLook();
  const changed = JSON.stringify(look) !== JSON.stringify(DEFAULT_LOOK);
  return (
    <section className="card" aria-labelledby="look-title">
      <h2 id="look-title">Look and feel</h2>
      <p className="look__note">Changes show straight away and are kept on this device.</p>
      <Choice of="mode" legend="Mode" />
      <Choice of="accent" legend="Colour" />
      <Choice of="scene" legend="3D background" note="If your device is set to reduce motion, the background stays still." />
      <Choice of="bubble" legend="Tutor chat style" />
      <Choice of="wall" legend="Tutor chat wallpaper" />
      <div className="look__chat" aria-hidden="true">
        <div className="thread">
          <ol className="messages">
            <li className="msg msg--user"><div className="msg__bubble">What is photosynthesis?</div></li>
            <li className="msg msg--tutor"><div className="msg__avatar"><svg viewBox="0 0 100 67"><use href="/icons.svg#m3-mark" /></svg></div><div className="msg__body"><p className="blk-text">It is how green plants use sunlight to make their own food.</p></div></li>
          </ol>
        </div>
      </div>
      <Choice of="text" legend="Text size" />
      {changed && <button type="button" className="btn btn--ghost" onClick={() => setLook(DEFAULT_LOOK)}><span className="btn__label">Go back to the original look</span></button>}
    </section>
  );
}
