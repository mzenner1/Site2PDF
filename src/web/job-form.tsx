import { useId, useRef, useState, type SubmitEvent } from "react";
import { jobSettingsSchema, type JobSettings } from "../shared/settings.js";
import { api } from "./api.js";
import { messageOf } from "./hooks.js";
import { Notice } from "./parts.js";

const DEFAULTS = jobSettingsSchema.parse({});

function readText(form: FormData, name: string): string {
  const value = form.get(name);
  return typeof value === "string" ? value.trim() : "";
}

function readSettings(form: FormData): Partial<JobSettings> {
  const text = (name: string) => readText(form, name);
  const pathPrefix = text("pathPrefix");
  return {
    maxPages: Number(text("maxPages")),
    maxDepth: Number(text("maxDepth")),
    concurrency: Number(text("concurrency")),
    delayMs: Math.round(Number(text("delaySeconds")) * 1000),
    includeSubdomains: form.has("includeSubdomains"),
    ...(pathPrefix && { pathPrefix: pathPrefix.startsWith("/") ? pathPrefix : `/${pathPrefix}` }),
    excludePatterns: text("excludePatterns").split("\n").map((line) => line.trim()).filter(Boolean),
    paperSize: text("paperSize") as JobSettings["paperSize"],
    orientation: text("orientation") as JobSettings["orientation"],
    mediaType: text("mediaType") as JobSettings["mediaType"],
    cleanOverlays: form.has("cleanOverlays"),
    respectRobots: form.has("respectRobots"),
  };
}

export function JobForm() {
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const advanced = useRef<HTMLDetailsElement>(null);

  const submit = async (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setBusy(true);
    setError(undefined);
    try {
      const job = await api.createJob(readText(form, "url"), readSettings(form));
      window.location.hash = `/jobs/${job.id}`;
    } catch (problem) {
      setError(messageOf(problem));
      setBusy(false);
    }
  };

  return (
    <form className="job-form" onSubmit={(event) => void submit(event)}>
      <Field label="Website address" className="wide">
        {(id) => (
          <input id={id} name="url" type="text" inputMode="url" autoComplete="url" autoCapitalize="none" spellCheck={false} placeholder="example.com" maxLength={2000} required />
        )}
      </Field>
      <NumberField label="Most pages to visit" name="maxPages" min={1} max={5000} value={DEFAULTS.maxPages} />
      <SelectField label="Paper size" name="paperSize" value={DEFAULTS.paperSize} options={{ Letter: "Letter", A4: "A4" }} />

      {/* A browser cannot point at a mistake in a closed section, so open it first. */}
      <details ref={advanced} className="wide" onInvalidCapture={() => advanced.current && (advanced.current.open = true)}>
        <summary>Advanced</summary>
        <fieldset>
          <legend>Which pages</legend>
          <Field label="Only pages under this path" hint="For example /docs">
            {(id, hintId) => <input id={id} aria-describedby={hintId} name="pathPrefix" type="text" autoCapitalize="none" spellCheck={false} />}
          </Field>
          <NumberField label="Most links away from the start page" name="maxDepth" min={0} max={50} value={DEFAULTS.maxDepth} />
          <Field label="Leave out pages matching" hint="One per line. * matches anything, as in /blog/*" className="wide">
            {(id, hintId) => <textarea id={id} aria-describedby={hintId} name="excludePatterns" rows={3} spellCheck={false} />}
          </Field>
          <CheckField label="Include subdomains" name="includeSubdomains" checked={DEFAULTS.includeSubdomains} />
        </fieldset>
        <fieldset>
          <legend>How the PDFs look</legend>
          <SelectField label="Orientation" name="orientation" value={DEFAULTS.orientation} options={{ portrait: "Portrait", landscape: "Landscape" }} />
          <SelectField label="Page style" name="mediaType" value={DEFAULTS.mediaType} options={{ screen: "As on screen", print: "The site's print version" }} />
          <CheckField label="Hide cookie banners and chat widgets, and keep headers from repeating" name="cleanOverlays" checked={DEFAULTS.cleanOverlays} />
        </fieldset>
        <fieldset>
          <legend>Speed and permission</legend>
          <NumberField label="Pages at the same time" name="concurrency" min={1} max={8} value={DEFAULTS.concurrency} />
          <NumberField label="Seconds between page visits" name="delaySeconds" min={0} max={10} step={0.1} value={DEFAULTS.delayMs / 1000} />
          <CheckField
            label="Respect the site's robots.txt"
            hint="Turn this off only for sites you own or have permission to crawl."
            name="respectRobots"
            checked={DEFAULTS.respectRobots}
          />
        </fieldset>
      </details>

      {error && <Notice kind="error">{error}</Notice>}
      <button type="submit" className="primary" disabled={busy}>
        {busy ? "Starting…" : "Start"}
      </button>
    </form>
  );
}

interface FieldProps {
  label: string;
  hint?: string;
  className?: string;
  children: (id: string, hintId: string | undefined) => React.ReactNode;
}

function Field({ label, hint, className = "", children }: FieldProps) {
  const id = useId();
  const hintId = hint ? `${id}-hint` : undefined;
  return (
    <div className={`field ${className}`}>
      <label htmlFor={id}>{label}</label>
      {children(id, hintId)}
      {hint && (
        <p id={hintId} className="hint">
          {hint}
        </p>
      )}
    </div>
  );
}

function NumberField({ label, value, ...input }: { label: string; name: string; min: number; max: number; step?: number; value: number }) {
  return <Field label={label}>{(id) => <input id={id} type="number" defaultValue={value} required {...input} />}</Field>;
}

function SelectField({ label, name, value, options }: { label: string; name: string; value: string; options: Record<string, string> }) {
  return (
    <Field label={label}>
      {(id) => (
        <select id={id} name={name} defaultValue={value}>
          {Object.entries(options).map(([key, text]) => (
            <option key={key} value={key}>
              {text}
            </option>
          ))}
        </select>
      )}
    </Field>
  );
}

function CheckField({ label, hint, name, checked }: { label: string; hint?: string; name: string; checked: boolean }) {
  return (
    <Field label={label} className="check wide" {...(hint && { hint })}>
      {(id, hintId) => <input id={id} aria-describedby={hintId} name={name} type="checkbox" defaultChecked={checked} />}
    </Field>
  );
}
