import { guardUnsaved, say } from './dom';
import { errorText, sendJson } from './store';

type Values = Record<string, unknown>;
type Entry = Record<string, string>;

const form = document.querySelector<HTMLFormElement>('#settings-form');

if (form) {
  const status = document.querySelector('#settings-status');
  const submit = form.querySelector<HTMLButtonElement>('[type=submit]')!;
  const initial = JSON.parse(form.querySelector('[data-initial-values]')!.textContent!) as Values;
  const inputs = [...form.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('[name]')];
  const groups = [...form.querySelectorAll<HTMLElement>('[data-entries]')];
  const lines = (value: string) => value.split('\n').map((line) => line.trim()).filter(Boolean);
  const entryFields = (entry: Element) => [...entry.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('[data-field]')];

  const collect = () => {
    const values: Values = { ...initial };
    const links: Record<string, string | undefined> = {};
    for (const input of inputs) {
      const text = input.value.trim();
      if ('link' in input.dataset) links[input.name] = text || undefined;
      else values[input.name] = 'lines' in input.dataset ? lines(input.value) : text || (input.type === 'url' ? undefined : '');
    }
    if (form.dataset.settingsKey === 'about') values.socialLinks = links;
    for (const group of groups) {
      values[group.dataset.entries!] = [...group.querySelectorAll('.entry')]
        .map((entry) => Object.fromEntries(entryFields(entry).map((field) => [field.dataset.field!, field.value.trim()])))
        .filter((entry) => Object.values(entry).some(Boolean));
    }
    return values;
  };

  for (const input of inputs) {
    const value = 'link' in input.dataset ? (initial.socialLinks as Entry | undefined)?.[input.name] : initial[input.name];
    input.value = Array.isArray(value) ? value.join('\n') : String(value ?? '');
  }
  for (const group of groups) {
    const list = group.querySelector<HTMLElement>('[data-entry-list]')!;
    const add = (values: Entry = {}) => {
      const entry = group.querySelector('template')!.content.firstElementChild!.cloneNode(true) as HTMLElement;
      for (const field of entryFields(entry)) field.value = values[field.dataset.field!] ?? '';
      entry.querySelector('[data-entry-remove]')!.addEventListener('click', () => entry.remove());
      entry.querySelector<HTMLButtonElement>('[data-entry-up]')!.addEventListener('click', (event) => {
        entry.previousElementSibling?.before(entry);
        (event.currentTarget as HTMLElement).focus();
      });
      list.append(entry);
      return entry;
    };
    for (const values of (initial[group.dataset.entries!] as Entry[] | undefined) ?? []) add(values);
    group.querySelector('[data-entry-add]')!.addEventListener('click', () => entryFields(add())[0].focus());
  }

  let clean = JSON.stringify(collect());
  guardUnsaved(() => JSON.stringify(collect()) !== clean);
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (submit.disabled) return;
    submit.disabled = true;
    say(status, 'Saving…');
    const value = collect();
    try {
      const result = await sendJson<{ warning?: string }>('/api/admin/settings/', 'PUT', { key: form.dataset.settingsKey, value });
      clean = JSON.stringify(value);
      say(status, result.warning ?? 'Saved. The live site updates in a minute or two.', Boolean(result.warning));
    } catch (error) {
      say(status, errorText(error, 'Could not save.'), true);
    } finally {
      submit.disabled = false;
    }
  });
}
