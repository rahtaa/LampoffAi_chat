// "Kişi kodu": devices that belong to the same person share one code (like WhatsApp's
// linked devices). A call started on one of them never rings on the others, and an
// incoming call rings on all of them until one answers.
const KEY = 'lampoff_person_v1';
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function randomCode(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  return Array.from(bytes, (b) => ALPHABET[b % ALPHABET.length]).join('');
}

export function myPersonId(): string {
  try {
    let id = localStorage.getItem(KEY) || '';
    if (!/^[A-Z2-9]{8}$/.test(id)) {
      id = randomCode();
      localStorage.setItem(KEY, id);
    }
    return id;
  } catch {
    return '';
  }
}

export function formatPersonCode(id: string): string {
  return id ? `${id.slice(0, 4)}-${id.slice(4)}` : '';
}

/** Takes the code shown on another device of mine. Returns false if it is not a valid code. */
export function linkToPerson(code: string): boolean {
  const id = code.toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!/^[A-Z2-9]{8}$/.test(id)) return false;
  localStorage.setItem(KEY, id);
  return true;
}

/** Leaves the group: this device gets a code of its own again. */
export function unlinkPerson(): string {
  const id = randomCode();
  localStorage.setItem(KEY, id);
  return id;
}
