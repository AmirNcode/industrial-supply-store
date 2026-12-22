"use client";

import { useState } from "react";
import { getDict, type Locale } from "@/lib/i18n";
import { DEFAULT_TILES, MAX_TILES, illustratedIds, moveTile, savedSelection, type HomeSelection } from "@/lib/homeTiles";
import { saveTiles } from "./actions";

export function TileEditor({ root, initial, version, families, locale, demo }: {
  root: number;
  initial: HomeSelection;
  version: string | null;
  families: { id: number; name: string }[];
  locale: Locale;
  demo: boolean;
}) {
  const t = getDict(locale);
  const [{ count, pins }, setSelection] = useState(initial);
  const [seen, setSeen] = useState(version);
  const [status, setStatus] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const [draft, setDraft] = useState<number[] | null>(null);
  const [drag, setDrag] = useState<number | null>(null);
  const [target, setTarget] = useState<number | null>(null);
  const ids = families.map(f => f.id);
  const preview = draft ?? illustratedIds(ids, { count, pins });
  const incomplete = preview.length < Math.min(count, families.length);
  const locked = demo || status === "saving";

  function reorder(from: number, to: number) {
    if (!locked && from !== to && to >= 0 && to < preview.length) edit({ count, pins: moveTile(preview, from, to) });
  }

  function edit(next: HomeSelection, fill = false) {
    setDraft(fill ? null : next.pins);
    setStatus("idle");
    setSelection(next);
  }

  async function save() {
    setStatus("saving");
    try {
      const saved = await saveTiles(root, savedSelection({ count, pins }), seen);
      if (saved !== null) setSeen(saved);
      setStatus(saved !== null ? "saved" : "error");
    } catch {
      setStatus("error");
    }
  }

  return (
    <fieldset disabled={locked} className="min-w-0 pb-5">
      <label className="flex items-center gap-3">
        {t.tileLimit}
        <select className="border p-2" value={count} onChange={event => {
          edit({ count: Number(event.target.value), pins: draft ?? pins }, true);
        }}>
          {Array.from({ length: MAX_TILES }, (_, i) => <option key={i} value={i+1}>{i+1}</option>)}
        </select>
      </label>
      <div className="my-3 bg-[var(--color-panel-alt)] p-3">
        <strong>{t.tilePreview}</strong>
        <ol className="mt-2 divide-y divide-[var(--color-rule-light)]" aria-live="polite">
          {preview.map((id, index) => {
            const name = families.find(f => f.id === id)?.name;
            return (
              <li key={id}
                className={`flex min-h-11 items-center gap-2 ${target === index ? "bg-[var(--color-navy-tint)]" : ""}`}
                onDragOver={event => {
                  if (drag === null || locked) return;
                  event.preventDefault();
                  setTarget(index);
                }}
                onDrop={event => {
                  event.preventDefault();
                  if (drag !== null) reorder(drag, index);
                  setTarget(null);
                  setDrag(null);
                }}>
                <span draggable={!locked} title={t.tileDrag} aria-hidden="true"
                  className="hidden cursor-grab px-2 py-1 text-xl sm:block"
                  onDragStart={event => {
                    event.dataTransfer.setData("text/plain", String(index));
                    event.dataTransfer.effectAllowed = "move";
                    setDrag(index);
                  }}
                  onDragEnd={() => { setDrag(null); setTarget(null); }}>⠿</span>
                <span className="min-w-0 flex-1">{index + 1}. <bdi>{name}</bdi></span>
                {/* aria-disabled, not disabled: a button that disables itself as its
                    row reaches the end drops the keyboard back to the page top. */}
                {[-1, 1].map(step => (
                  <button type="button" key={step}
                    className="h-10 w-10 shrink-0 text-lg font-bold text-[var(--color-navy)] aria-disabled:opacity-25"
                    aria-label={`${step < 0 ? t.tileUp : t.tileDown} ${name}`}
                    aria-disabled={index + step < 0 || index + step >= preview.length}
                    onClick={() => reorder(index, index + step)}>
                    {step < 0 ? "↑" : "↓"}
                  </button>
                ))}
              </li>
            );
          })}
        </ol>
        {incomplete && <p role="status" className="mt-2 font-semibold">{t.tileIncomplete}</p>}
      </div>
      <div className="grid sm:grid-cols-2">
        {families.map(({ id, name }) => (
          <label key={id} className="flex min-h-10 items-center gap-2">
            <input type="checkbox" checked={preview.includes(id)}
              disabled={!preview.includes(id) && preview.length >= count}
              onChange={event => edit({ count, pins: event.target.checked
                ? [...preview, id] : preview.filter(pin => pin !== id) })} />
            <bdi>{name}</bdi>
          </label>
        ))}
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-4">
        <button type="button" className="bg-[var(--color-navy)] px-4 py-2 font-bold text-white disabled:opacity-50" disabled={incomplete} onClick={save}>
          {t.tileSave}
        </button>
        <button type="button" className="underline" onClick={() => edit({ count: DEFAULT_TILES, pins: [] }, true)}>
          {t.tileAutomatic}
        </button>
        <span role="status">{status === "saved" ? t.tileSaved : status === "saving" ? "…" : ""}</span>
        {status === "error" && <span role="alert">{t.tileError}</span>}
      </div>
    </fieldset>
  );
}
