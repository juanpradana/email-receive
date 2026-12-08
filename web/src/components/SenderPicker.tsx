import { joinAddress, splitAddress } from "../lib/sender.js";

interface SenderPickerProps {
  /** Domains the account may send from; any local part is allowed. */
  domains: string[];
  /** Current full address, e.g. `nyak@farzani.shop`. */
  value: string;
  onChange: (next: string) => void;
  /** Compact variant used inside the reply card. */
  compact?: boolean;
  disabled?: boolean;
  idPrefix?: string;
}

/**
 * Sender identity picker: a free-text local part plus a domain dropdown, so the
 * user can send as `anything@farzani.shop` or `anything@farzani.my.id` instead
 * of being locked to one configured address.
 */
export function SenderPicker({ domains, value, onChange, compact, disabled, idPrefix = "sender" }: SenderPickerProps) {
  const { local, domain } = splitAddress(value);
  // Keep an unknown domain selectable so an existing address is never silently
  // rewritten to a different domain.
  const options = domain && !domains.includes(domain) ? [domain, ...domains] : domains;

  function emit(nextLocal: string, nextDomain: string) {
    onChange(joinAddress(nextLocal, nextDomain));
  }

  return (
    <div className={`sender-picker${compact ? " sender-picker--compact" : ""}`}>
      <input
        id={`${idPrefix}-local`}
        className="field-input sender-picker-local"
        type="text"
        value={local}
        placeholder="nama"
        autoComplete="off"
        spellCheck={false}
        disabled={disabled}
        aria-label="Nama alamat pengirim"
        onChange={(event) => emit(event.target.value, domain || options[0] || "")}
      />
      <span className="sender-picker-at" aria-hidden="true">
        @
      </span>
      {options.length > 0 ? (
        <select
          id={`${idPrefix}-domain`}
          className="field-input sender-picker-domain"
          value={domain || options[0]}
          disabled={disabled}
          aria-label="Domain alamat pengirim"
          onChange={(event) => emit(local, event.target.value)}
        >
          {options.map((option) => (
            <option key={option} value={option}>
              {option}
            </option>
          ))}
        </select>
      ) : (
        <input
          id={`${idPrefix}-domain`}
          className="field-input sender-picker-domain"
          type="text"
          value={domain}
          placeholder="domain.com"
          disabled={disabled}
          aria-label="Domain alamat pengirim"
          onChange={(event) => emit(local, event.target.value)}
        />
      )}
    </div>
  );
}
