import { useState } from 'react';
import type { Chip, TypeChip } from './filter';

export interface SavedFilter {
  name: string;
  text: string;
  chips: Chip[];
  types: TypeChip[];
}

export function SavedFilters({ filters, isActive, onApply, onSave, onDelete }: {
  filters: SavedFilter[];
  isActive: (filter: SavedFilter) => boolean;
  onApply: (filter: SavedFilter) => void;
  onSave: (name: string) => void;
  onDelete: (name: string) => void;
}) {
  const [name, setName] = useState('');
  const normalized = name.trim();
  const exists = filters.some((filter) => filter.name.toLowerCase() === normalized.toLowerCase());

  return (
    <section id="saved-filter-panel" className="saved-filter-panel" aria-label="Manage saved filters">
      <form className="row" onSubmit={(event) => {
        event.preventDefault();
        if (normalized) {
          onSave(normalized);
          setName('');
        }
      }}>
        <input aria-label="Filter name" placeholder="Name this filter" required maxLength={60} value={name}
          onChange={(event) => setName(event.target.value)} />
        <button type="submit" disabled={!normalized}>{exists ? 'Update filter' : 'Save current filter'}</button>
      </form>
      {filters.length === 0 ? <p className="saved-filter-empty dim">Save the current search and selected filters for later.</p> : (
        <ul>
          {filters.map((filter) => (
            <li key={filter.name}>
              <button aria-current={isActive(filter) || undefined} onClick={() => onApply(filter)} title={filter.name}>{filter.name}</button>
              <button aria-label={`Delete saved filter ${filter.name}`} onClick={() => onDelete(filter.name)}>Delete</button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
